// backend/src/modules/integrations/gsc/gscAiImport.service.js
// Search Console "Generative AI features" report (AI Overviews / AI Mode).
//
// Every Search Console sync fetches this from Google's API (scope GENERATIVE_AI,
// see gscData.service.js). It can also be uploaded by hand, for websites that are
// not connected or for days older than the API's 16 months, through the report's
// own EXPORT → Download CSV file. That download is a .zip with one
// CSV per tab (Dates, Pages, Countries, Devices, Filters). We read the daily
// file and store one row per day in gsc_ai_daily_metrics. Uploading again
// replaces the days it covers, so overlapping exports never double count.

import zlib from 'node:zlib';
import prisma from '../../../config/database.js';
import { BadRequestError, NotFoundError } from '../../../middleware/errorHandler.js';
import { parseCsv } from '../clarity/clarityCsv.service.js';
import logger from '../../../utils/logger.js';

const MAX_FILES = 20;
const MAX_BYTES = 8 * 1024 * 1024;
const M = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

// ─── ZIP (Google's export download) ────────────────────────────────────────

/** Minimal ZIP reader (stored + deflate), enough for Search Console exports. */
export function unzip(buffer) {
  const eocdSig = 0x06054b50;
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === eocdSig) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new BadRequestError('This .zip file could not be read. Unzip it and upload the CSV files instead.');
  const count = buffer.readUInt16LE(eocd + 10);
  let p = buffer.readUInt32LE(eocd + 16);
  const files = [];
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(p) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(p + 10);
    const compSize = buffer.readUInt32LE(p + 20);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const localOffset = buffer.readUInt32LE(p + 42);
    const name = buffer.slice(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const lNameLen = buffer.readUInt16LE(localOffset + 26);
    const lExtraLen = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lNameLen + lExtraLen;
    const data = buffer.slice(start, start + compSize);
    let content;
    if (method === 0) content = data;
    else if (method === 8) content = zlib.inflateRawSync(data);
    else continue;
    if (content.length > MAX_BYTES) continue;
    files.push({ name: name.split('/').pop(), text: content.toString('utf8') });
  }
  return files;
}

/** Uploaded files → [{ name, text }]. Zips arrive base64-encoded. */
function readUploads(files) {
  if (!Array.isArray(files) || !files.length) throw new BadRequestError('Choose the Search Console export (.zip) or its CSV files.');
  if (files.length > MAX_FILES) throw new BadRequestError(`Upload at most ${MAX_FILES} files at a time.`);
  const out = [];
  for (const f of files) {
    const name = String(f?.name || 'file');
    if (f?.base64) {
      const buf = Buffer.from(String(f.base64), 'base64');
      if (buf.length > MAX_BYTES) throw new BadRequestError(`${name} is too large.`);
      if (/\.zip$/i.test(name) || buf.readUInt32LE(0) === 0x04034b50) out.push(...unzip(buf));
      else out.push({ name, text: buf.toString('utf8') });
    } else if (typeof f?.content === 'string') {
      if (f.content.length > MAX_BYTES) throw new BadRequestError(`${name} is too large.`);
      out.push({ name, text: f.content });
    }
  }
  return out.filter((f) => /\.(csv|tsv|txt)$/i.test(f.name) || !/\.[a-z0-9]+$/i.test(f.name));
}

// ─── Parsing ───────────────────────────────────────────────────────────────

const norm = (h) => String(h || '').toLowerCase().replace(/[^a-z]/g, '');

/** "2026-12-01", "12/1/2026", "1 Dec 2026", "Dec 1, 2026" → "2026-12-01" (null if not a date). */
export function toIsoDate(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); // Search Console's US format: M/D/YY(YY)
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${pad(m[1])}-${pad(m[2])}`;
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*,?\s+(\d{4})$/);
  if (m && M[m[2].toLowerCase()]) return `${m[3]}-${pad(M[m[2].toLowerCase()])}-${pad(m[1])}`;
  m = s.match(/^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m && M[m[1].toLowerCase()]) return `${m[3]}-${pad(M[m[1].toLowerCase()])}-${pad(m[2])}`;
  return null;
}

/** "1,234" / "1.2K" / "5.8K" → number. Exports normally have plain numbers. */
function toNumber(v) {
  const s = String(v ?? '').trim().replace(/,/g, '');
  const m = s.match(/^(-?[\d.]+)\s*([kKmM])?$/);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] ? (m[2].toLowerCase() === 'k' ? 1000 : 1000000) : 1);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** Find the per-day table in the uploaded files. */
function findDaily(files) {
  const skipped = [];
  for (const f of files) {
    const rows = parseCsv(f.text).filter((r) => r.some((c) => c !== ''));
    const headerIdx = rows.findIndex((r) => r.some((c) => ['date', 'day', 'days'].includes(norm(c))));
    if (headerIdx < 0) {
      skipped.push(f.name);
      continue;
    }
    const header = rows[headerIdx].map(norm);
    const col = (names) => header.findIndex((h) => names.includes(h));
    const di = col(['date', 'day', 'days']);
    const ci = col(['clicks', 'aiclicks', 'totalclicks']);
    const ii = col(['impressions', 'aiimpressions', 'totalimpressions']);
    if (ci < 0 || ii < 0) {
      skipped.push(f.name);
      continue;
    }
    const days = new Map();
    let bad = 0;
    for (const r of rows.slice(headerIdx + 1)) {
      const date = toIsoDate(r[di]);
      const clicks = toNumber(r[ci]);
      const impressions = toNumber(r[ii]);
      if (!date || clicks === null || impressions === null) {
        bad += 1;
        continue;
      }
      const d = days.get(date) || { date, clicks: 0, impressions: 0 };
      d.clicks += clicks;
      d.impressions += impressions;
      days.set(date, d);
    }
    if (days.size) {
      return { file: f.name, days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)), badRows: bad, skipped: [...skipped, ...files.filter((x) => x !== f && !skipped.includes(x.name)).map((x) => x.name)] };
    }
    skipped.push(f.name);
  }
  return { file: null, days: [], badRows: 0, skipped };
}

const bareHost = (h) => String(h || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/:?#]/)[0];

/**
 * Which websites the export's page addresses belong to (from the Pages file),
 * busiest first, e.g. [{ host: 'missivedigital.com', rows: 40 }].
 */
function hostsInExport(files) {
  const counts = new Map();
  for (const f of files) {
    for (const row of parseCsv(f.text)) {
      for (const cell of row) {
        const m = String(cell).match(/^https?:\/\/([^/\s]+)/i);
        if (m) counts.set(bareHost(m[1]), (counts.get(bareHost(m[1])) || 0) + 1);
      }
    }
  }
  return [...counts.entries()].map(([host, rows]) => ({ host, rows })).sort((a, b) => b.rows - a.rows);
}

/** Does a page host belong to this website (same domain or a subdomain of it)? */
const hostMatches = (host, domain) => {
  const d = bareHost(domain);
  return host === d || host.endsWith(`.${d}`);
};

/** Lines of the export's Filters file, to show which report/filters it came from. */
function readFilters(files) {
  const f = files.find((x) => /filter/i.test(x.name));
  if (!f) return [];
  return parseCsv(f.text)
    .filter((r) => r.some((c) => c))
    .slice(1, 12)
    .map((r) => r.filter(Boolean).join(': '));
}

// ─── Service ───────────────────────────────────────────────────────────────

export class GscAiImportService {
  async website(workspaceId, websiteId) {
    const w = await prisma.website.findFirst({ where: { id: websiteId, workspaceId }, select: { id: true, name: true, domain: true } });
    if (!w) throw new NotFoundError('Website not found in this workspace.');
    return w;
  }

  /** Read the upload and show what would be saved, without saving. */
  async preview(workspaceId, websiteId, files) {
    const website = await this.website(workspaceId, websiteId);
    const texts = readUploads(files);
    const { file, days, badRows, skipped } = findDaily(texts);
    if (!days.length) {
      throw new BadRequestError(
        'No daily data found. Upload the .zip from Search Console → Performance → Generative AI features → EXPORT → Download CSV (it contains a Dates file with Date, Clicks and Impressions).'
      );
    }
    const from = days[0].date;
    const to = days[days.length - 1].date;
    const clicks = days.reduce((a, d) => a + d.clicks, 0);
    const impressions = days.reduce((a, d) => a + d.impressions, 0);

    // Same days in the normal Search Console data, to spot the wrong report
    const regular = await prisma.gSCDailyMetric.aggregate({
      where: { websiteId, date: { in: days.map((d) => d.date) } },
      _sum: { clicks: true, impressions: true },
      _count: true,
    });
    const regClicks = regular._sum.clicks || 0;
    const regImpr = regular._sum.impressions || 0;
    const looksLikeRegular = regular._count >= days.length * 0.5 && regImpr > 0 && impressions >= regImpr * 0.9 && clicks >= regClicks * 0.9;
    const existing = await prisma.gSCAiDailyMetric.count({ where: { websiteId, date: { in: days.map((d) => d.date) } } });

    // Is this export from this website? (its Pages file lists full page addresses)
    const hosts = hostsInExport(texts);
    const wrongWebsite = hosts.length > 0 && !hosts.some((h) => hostMatches(h.host, website.domain)) ? { exportFor: hosts[0].host, uploadingTo: bareHost(website.domain) } : null;

    const months = new Map();
    for (const d of days) {
      const ym = d.date.slice(0, 7);
      const m = months.get(ym) || { month: ym, days: 0, clicks: 0, impressions: 0 };
      m.days += 1;
      m.clicks += d.clicks;
      m.impressions += d.impressions;
      months.set(ym, m);
    }

    return {
      website,
      file,
      skipped,
      badRows,
      filters: readFilters(texts),
      from,
      to,
      days: days.length,
      clicks,
      impressions,
      ctr: impressions ? Math.round((clicks / impressions) * 10000) / 100 : null,
      regular: regular._count ? { clicks: regClicks, impressions: regImpr, daysCompared: regular._count } : null,
      aiShareOfClicks: regClicks ? Math.round((clicks / regClicks) * 1000) / 10 : null,
      looksLikeRegular,
      wrongWebsite,
      siteChecked: hosts.length > 0,
      replacesDays: existing,
      months: [...months.values()],
    };
  }

  /** Save the days in the upload (replacing those days if already saved). */
  async import(workspaceId, websiteId, files, user) {
    const preview = await this.preview(workspaceId, websiteId, files);
    if (preview.wrongWebsite) {
      throw new BadRequestError(
        `This export is for ${preview.wrongWebsite.exportFor}, not ${preview.wrongWebsite.uploadingTo}. Choose ${preview.wrongWebsite.exportFor} as the website and upload it there.`
      );
    }
    const { days } = findDaily(readUploads(files));
    await prisma.$transaction([
      prisma.gSCAiDailyMetric.deleteMany({ where: { websiteId, date: { in: days.map((d) => d.date) } } }),
      prisma.gSCAiDailyMetric.createMany({ data: days.map((d) => ({ websiteId, date: d.date, clicks: d.clicks, impressions: d.impressions })) }),
    ]);
    await prisma.auditLog
      .create({
        data: {
          workspaceId,
          userId: user?.id || null,
          action: 'gsc_ai.imported',
          entityType: 'Website',
          entityId: websiteId,
          metadata: { from: preview.from, to: preview.to, days: preview.days, clicks: preview.clicks, impressions: preview.impressions },
        },
      })
      .catch((err) => logger.warn(`GSC AI import audit log failed: ${err.message}`));
    return { ...preview, saved: days.length };
  }

  /** Save days fetched from Google. Only new or changed days are written. */
  async saveDays(websiteId, days) {
    if (!days.length) return 0;
    const stored = await prisma.gSCAiDailyMetric.findMany({ where: { websiteId }, select: { date: true, clicks: true, impressions: true } });
    const old = new Map(stored.map((d) => [d.date, d]));
    const changed = days.filter((d) => old.get(d.date)?.clicks !== d.clicks || old.get(d.date)?.impressions !== d.impressions);
    if (!changed.length) return 0;
    await prisma.$transaction([
      prisma.gSCAiDailyMetric.deleteMany({ where: { websiteId, date: { in: changed.map((d) => d.date) } } }),
      prisma.gSCAiDailyMetric.createMany({ data: changed.map((d) => ({ websiteId, ...d })) }),
    ]);
    return changed.length;
  }

  /** What's stored and when it was last fetched or uploaded. */
  async status(workspaceId, websiteId) {
    await this.website(workspaceId, websiteId);
    const agg = await prisma.gSCAiDailyMetric.aggregate({
      where: { websiteId },
      _min: { date: true },
      _max: { date: true, updatedAt: true },
      _count: true,
      _sum: { clicks: true, impressions: true },
    });
    const lastUploadAt = agg._max.updatedAt;
    const daysSince = lastUploadAt ? Math.floor((Date.now() - new Date(lastUploadAt).getTime()) / 86400000) : null;
    return {
      hasData: agg._count > 0,
      from: agg._min.date,
      to: agg._max.date,
      days: agg._count,
      clicks: agg._sum.clicks || 0,
      impressions: agg._sum.impressions || 0,
      lastUploadAt,
      daysSinceUpload: daysSince,
      // Search Console data lands with a ~2 day delay; remind after a month
      due: !agg._count || daysSince >= 30,
    };
  }

  /** Remove all uploaded AI data for a website. */
  async clear(workspaceId, websiteId) {
    await this.website(workspaceId, websiteId);
    const r = await prisma.gSCAiDailyMetric.deleteMany({ where: { websiteId } });
    return { deleted: r.count };
  }
}

export const gscAiImportService = new GscAiImportService();
export default gscAiImportService;
