// backend/src/modules/tracker/tracker.service.js
// Content tracker: a list of pages per website and their Search Console
// clicks, impressions, CTR and position week by week (Monday–Sunday, like
// the hand-filled "Tracker" sheet it replaces).
//
// Weekly numbers come straight from the Search Console API (one request per
// week, all pages), and are stored for every page, so a page added later
// shows its history at once. Finished weeks are kept; weeks that ended in the
// last ~10 days are re-fetched (at most every 12 hours) while Google's data
// settles.

import ExcelJS from 'exceljs';
import prisma from '../../config/database.js';
import logger from '../../utils/logger.js';
import { BadRequestError, NotFoundError } from '../../middleware/errorHandler.js';
import GoogleClientFactory from '../integrations/google/googleClient.factory.js';
import { parseCsv } from '../integrations/clarity/clarityCsv.service.js';

const MAX_WEEKS = 70; // Search Console keeps about 16 months
const SETTLE_DAYS = 10; // weeks newer than this are re-fetched
const REFRESH_MS = 12 * 60 * 60 * 1000;
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s, n) => {
  const d = new Date(`${s}T00:00:00`);
  d.setDate(d.getDate() + n);
  return ymd(d);
};
const round = (v, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

/** Matching key for a URL: host without www + path without trailing slash, no query. */
export function urlKey(u) {
  try {
    const x = new URL(String(u).trim());
    const path = decodeURIComponent(x.pathname).replace(/\/+$/, '') || '/';
    return `${x.hostname.replace(/^www\./i, '').toLowerCase()}${path.toLowerCase()}`;
  } catch {
    return String(u || '').trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  }
}

/** The last `count` complete Monday–Sunday weeks, newest first (like the original sheet). */
export function lastWeeks(count) {
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const lastSat = new Date(y); // the most recent Sunday up to yesterday
  lastSat.setDate(y.getDate() - (y.getDay() % 7));
  const out = [];
  for (let i = 0; i < count; i++) {
    const end = new Date(lastSat);
    end.setDate(lastSat.getDate() - 7 * i);
    const start = new Date(end);
    start.setDate(end.getDate() - 6);
    out.push({ start: ymd(start), end: ymd(end) });
  }
  return out.map((w) => ({ ...w, label: weekLabel(w.start, w.end) }));
}
const weekLabel = (s, e) => `${M[+s.slice(5, 7) - 1]} ${pad(+s.slice(8))} - ${M[+e.slice(5, 7) - 1]} ${pad(+e.slice(8))}`;

/** Search Console connection for a website, or null. */
async function gscConnection(websiteId) {
  const conn = await prisma.integrationConnection.findFirst({
    where: { websiteId, integrationType: 'GSC', selectedProperty: { not: null } },
    include: { googleAccount: true },
  });
  if (!conn?.googleAccount || conn.googleAccount.status !== 'CONNECTED') return null;
  return conn;
}

const toIsoDate = (v) => {
  if (!v) return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return ymd(new Date(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()));
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/); // dd/mm/yyyy (India)
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : ymd(d);
};

export class TrackerService {
  async website(workspaceId, websiteId) {
    const w = await prisma.website.findFirst({ where: { id: websiteId, workspaceId }, select: { id: true, name: true, domain: true } });
    if (!w) throw new NotFoundError('Website not found in this workspace.');
    return w;
  }

  // ─── Weekly data ─────────────────────────────────────────────────────────

  /** One week of page data from Search Console (all pages). */
  async fetchWeekRows(conn, week) {
    const auth = await GoogleClientFactory.getAuthenticatedClient(conn.googleAccount);
    const url = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(conn.selectedProperty)}/searchAnalytics/query`;
    const rows = [];
    for (let startRow = 0; startRow < 100000; startRow += 25000) {
      const res = await auth.request({
        url,
        method: 'POST',
        data: { startDate: week.start, endDate: week.end, dimensions: ['page'], rowLimit: 25000, startRow, dataState: 'all' },
        timeout: 30000,
      });
      const batch = res.data?.rows || [];
      rows.push(...batch);
      if (batch.length < 25000) break;
    }
    return rows;
  }

  /** Store one week (replacing it). Called one week at a time to avoid write conflicts. */
  async saveWeek(websiteId, week, rows) {
    await prisma.$transaction([
      prisma.trackedPageWeek.deleteMany({ where: { websiteId, weekStart: week.start } }),
      prisma.trackedPageWeek.createMany({
        data: rows.map((r) => ({
          websiteId,
          weekStart: week.start,
          url: String(r.keys[0]).slice(0, 2048),
          clicks: Math.round(r.clicks),
          impressions: Math.round(r.impressions),
          position: round(r.position, 2),
        })),
      }),
      prisma.trackedWeekFetch.upsert({
        where: { websiteId_weekStart: { websiteId, weekStart: week.start } },
        update: { fetchedAt: new Date() },
        create: { websiteId, weekStart: week.start },
      }),
    ]);
  }

  /** Fetch weeks that are missing, or recent and older than 12 hours. */
  async ensureWeeks(websiteId, weeks, { force = false } = {}) {
    const conn = await gscConnection(websiteId);
    if (!conn) return { connected: false, fetched: 0 };
    const fetched = await prisma.trackedWeekFetch.findMany({ where: { websiteId, weekStart: { in: weeks.map((w) => w.start) } } });
    const byWeek = new Map(fetched.map((f) => [f.weekStart, f.fetchedAt]));
    const settleFrom = addDays(ymd(new Date()), -SETTLE_DAYS);
    const todo = weeks.filter((w) => {
      const at = byWeek.get(w.start);
      if (!at || force) return true;
      return w.end >= settleFrom && Date.now() - new Date(at).getTime() > REFRESH_MS;
    });
    let done = 0;
    // Download a few weeks at a time (Search Console rate limits), save them one by one
    for (let i = 0; i < todo.length; i += 4) {
      const chunk = todo.slice(i, i + 4);
      const results = await Promise.allSettled(chunk.map((w) => this.fetchWeekRows(conn, w)));
      for (let j = 0; j < results.length; j++) {
        const r = results[j];
        if (r.status !== 'fulfilled') {
          logger.warn(`Tracker: Search Console week ${chunk[j].start} failed for ${websiteId}: ${r.reason?.message}`);
          continue;
        }
        try {
          await this.saveWeek(websiteId, chunk[j], r.value);
          done += 1;
        } catch (err) {
          logger.warn(`Tracker: saving week ${chunk[j].start} failed for ${websiteId}: ${err.message}`);
        }
      }
    }
    return { connected: true, fetched: done, wanted: todo.length };
  }

  /** Called after a Search Console sync: refresh the last two weeks if the tracker is in use for this website. */
  async refreshRecent(websiteId) {
    const used = (await prisma.trackedWeekFetch.count({ where: { websiteId } })) || (await prisma.trackedPage.count({ where: { websiteId } }));
    if (!used) return;
    await this.ensureWeeks(websiteId, lastWeeks(2), { force: true });
  }

  // ─── Read ────────────────────────────────────────────────────────────────

/**
   * Pages with their weekly numbers.
   *   show 'all'     every page Search Console reported in these weeks, plus any
   *                  tracked page (tracked ones carry their type, dates and doc)
   *   show 'tracked' only the pages you added or imported
   * No import needed: Search Console already knows the website's pages.
   */
  async list(workspaceId, websiteId, { weeks: weekCount = 12, refresh = false, show = 'all', limit = 1000, onlyUrls = null } = {}) {
    const website = await this.website(workspaceId, websiteId);
    const weeks = lastWeeks(Math.min(MAX_WEEKS, Math.max(1, Number(weekCount) || 12)));
    // A page-limited member sees only their pages (matched like Search Console URLs)
    const onlyKeys = Array.isArray(onlyUrls) ? new Set(onlyUrls.map(urlKey)) : null;
    const tracked = (await prisma.trackedPage.findMany({ where: { websiteId }, orderBy: [{ publishedOn: 'desc' }, { createdAt: 'desc' }] })).filter(
      (p) => !onlyKeys || onlyKeys.has(urlKey(p.url))
    );
    const sync = await this.ensureWeeks(websiteId, weeks, { force: refresh });

    const rows = await prisma.trackedPageWeek.findMany({
      where: { websiteId, weekStart: { in: weeks.map((w) => w.start) } },
      select: { weekStart: true, url: true, clicks: true, impressions: true, position: true },
    });
    // Sum Search Console URLs that are the same page (with/without slash, www)
    const byKey = new Map();
    const urlFor = new Map(); // key → the address Search Console shows most
    for (const r of rows) {
      const key = urlKey(r.url);
      const k = `${key}|${r.weekStart}`;
      const e = byKey.get(k) || { clicks: 0, impressions: 0, posW: 0 };
      e.clicks += r.clicks;
      e.impressions += r.impressions;
      e.posW += (r.position || 0) * r.impressions;
      byKey.set(k, e);
      const u = urlFor.get(key);
      if (!u || r.impressions > u.impressions) urlFor.set(key, { url: r.url, impressions: r.impressions });
    }
    const fetchedWeeks = new Set(
      (await prisma.trackedWeekFetch.findMany({ where: { websiteId, weekStart: { in: weeks.map((w) => w.start) } }, select: { weekStart: true } })).map((f) => f.weekStart)
    );
    const lastFetch = await prisma.trackedWeekFetch.aggregate({ where: { websiteId }, _max: { fetchedAt: true } });

    // Pages to show: tracked ones, plus (for "all") every page Search Console reported
    const trackedByKey = new Map(tracked.map((p) => [urlKey(p.url), p]));
    const keys = new Set(trackedByKey.keys());
    if (show !== 'tracked') for (const key of urlFor.keys()) keys.add(key);
    if (onlyKeys) {
      for (const key of [...keys]) if (!onlyKeys.has(key)) keys.delete(key);
      // Their pages are always listed, even before Search Console has data for them
      for (const u of onlyUrls) if (!keys.has(urlKey(u))) { keys.add(urlKey(u)); if (!urlFor.has(urlKey(u))) urlFor.set(urlKey(u), { url: u, impressions: 0 }); }
    }

    let out = [...keys].map((key) => {
      const p = trackedByKey.get(key);
      const data = {};
      let tc = 0;
      let ti = 0;
      let tpw = 0;
      for (const w of weeks) {
        if (!fetchedWeeks.has(w.start)) continue;
        const e = byKey.get(`${key}|${w.start}`) || { clicks: 0, impressions: 0, posW: 0 };
        data[w.start] = {
          clicks: e.clicks,
          impressions: e.impressions,
          ctr: e.impressions ? round((e.clicks / e.impressions) * 100, 2) : 0,
          position: e.impressions ? round(e.posW / e.impressions, 2) : null,
        };
        tc += e.clicks;
        ti += e.impressions;
        tpw += e.posW;
      }
      return {
        ...(p || { id: null, url: urlFor.get(key)?.url, docLink: null, pageType: null, publishedOn: null, updatedOn: null, notes: null }),
        key,
        tracked: !!p,
        data,
        totals: { clicks: tc, impressions: ti, ctr: ti ? round((tc / ti) * 100, 2) : 0, position: ti ? round(tpw / ti, 2) : null },
      };
    });
    // Busiest first; tracked pages always included
    out.sort((x, y) => y.totals.clicks - x.totals.clicks || y.totals.impressions - x.totals.impressions);
    const totalPages = out.length;
    const cap = Math.max(50, Math.min(5000, Number(limit) || 1000));
    if (out.length > cap) out = [...out.filter((p) => p.tracked), ...out.filter((p) => !p.tracked).slice(0, cap)];

    return {
      website,
      gscConnected: sync.connected,
      show: show === 'tracked' ? 'tracked' : 'all',
      weeks,
      fetchedWeeks: [...fetchedWeeks],
      lastFetchedAt: lastFetch._max.fetchedAt,
      trackedCount: tracked.length,
      totalPages,
      pageTypes: [...new Set(tracked.map((p) => p.pageType).filter(Boolean))].sort(),
      pageLimited: Boolean(onlyKeys),
      pages: out,
    };
  }

  // ─── Edit ────────────────────────────────────────────────────────────────

  clean(data) {
    const url = String(data.url || '').trim();
    if (!/^https?:\/\/\S+$/i.test(url)) throw new BadRequestError('Enter the full page address, starting with https://');
    return {
      url,
      docLink: data.docLink ? String(data.docLink).trim().slice(0, 4000) : null,
      pageType: data.pageType ? String(data.pageType).trim().slice(0, 60) : null,
      publishedOn: toIsoDate(data.publishedOn),
      updatedOn: toIsoDate(data.updatedOn),
      notes: data.notes ? String(data.notes).slice(0, 4000) : null,
    };
  }

  async create(workspaceId, websiteId, data) {
    const website = await this.website(workspaceId, websiteId);
    const d = this.clean(data);
    this.checkDomain(website, d.url);
    const exists = await prisma.trackedPage.findFirst({ where: { websiteId, url: d.url } });
    if (exists) throw new BadRequestError('This page is already tracked.');
    return prisma.trackedPage.create({ data: { ...d, websiteId, workspaceId } });
  }

  async update(workspaceId, websiteId, id, data) {
    const website = await this.website(workspaceId, websiteId);
    const page = await prisma.trackedPage.findFirst({ where: { id, websiteId } });
    if (!page) throw new NotFoundError('Tracked page not found.');
    const d = this.clean({ ...page, ...data });
    this.checkDomain(website, d.url);
    return prisma.trackedPage.update({ where: { id }, data: d });
  }

  async remove(workspaceId, websiteId, id) {
    await this.website(workspaceId, websiteId);
    const r = await prisma.trackedPage.deleteMany({ where: { id, websiteId } });
    if (!r.count) throw new NotFoundError('Tracked page not found.');
    return { deleted: true };
  }

  checkDomain(website, url) {
    const host = urlKey(url).split('/')[0];
    const domain = String(website.domain).replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].toLowerCase();
    if (host !== domain && !host.endsWith(`.${domain}`)) {
      throw new BadRequestError(`${url} is not on ${website.domain}. Add pages of this website only.`);
    }
  }

  // ─── Import (the old sheet as .xlsx or .csv) ─────────────────────────────

  /** Rows from the file: [{ url, docLink, pageType, publishedOn, updatedOn }]. */
  async readFile(file) {
    const name = String(file?.name || '');
    const norm = (h) => String(h || '').toLowerCase().replace(/[^a-z]/g, '');
    const pick = (headers) => {
      const find = (...names) => headers.findIndex((h) => names.includes(norm(h)));
      return {
        url: find('url', 'urls', 'page', 'pageurl', 'link'),
        doc: find('doclink', 'doclinks', 'doc', 'document', 'brief'),
        type: find('pagetype', 'type'),
        published: find('publishedon', 'published', 'publishdate', 'datepublished'),
        updated: find('updatedon', 'updated', 'lastupdated'),
      };
    };
    const out = [];
    if (/\.xlsx$/i.test(name) || file?.base64) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(Buffer.from(String(file.base64 || ''), 'base64'));
      // The first sheet whose header row has a URL column
      for (const ws of wb.worksheets) {
        const headers = (ws.getRow(1).values || []).slice(1).map((v) => (v && typeof v === 'object' ? v.text || v.richText?.map((t) => t.text).join('') : v));
        const c = pick(headers);
        if (c.url < 0) continue;
        ws.eachRow((row, i) => {
          if (i === 1) return;
          const cell = (idx) => (idx < 0 ? null : row.getCell(idx + 1));
          const text = (cl) => {
            if (!cl || cl.value === null || cl.value === undefined) return null;
            const v = cl.value;
            if (v instanceof Date) return v;
            if (typeof v === 'object') return v.hyperlink || v.text || v.richText?.map((t) => t.text).join('') || v.result || null;
            return v;
          };
          const url = text(cell(c.url));
          if (!url || !/^https?:\/\//i.test(String(url).trim())) return;
          out.push({ url: String(url).trim(), docLink: text(cell(c.doc)), pageType: text(cell(c.type)), publishedOn: text(cell(c.published)), updatedOn: text(cell(c.updated)) });
        });
        if (out.length) return { sheet: ws.name, rows: out };
      }
      throw new BadRequestError('No sheet with a "URL" column was found in this file.');
    }
    const rows = parseCsv(String(file?.content || ''));
    const c = pick(rows[0] || []);
    if (c.url < 0) throw new BadRequestError('The file needs a "URL" column.');
    for (const r of rows.slice(1)) {
      const url = r[c.url];
      if (url && /^https?:\/\//i.test(url.trim())) out.push({ url: url.trim(), docLink: r[c.doc], pageType: r[c.type], publishedOn: r[c.published], updatedOn: r[c.updated] });
    }
    return { sheet: null, rows: out };
  }

  /** Preview or import: adds new pages, updates details of ones already tracked. */
  async import(workspaceId, websiteId, file, { dryRun = false } = {}) {
    const website = await this.website(workspaceId, websiteId);
    const { sheet, rows } = await this.readFile(file);
    const existing = new Map((await prisma.trackedPage.findMany({ where: { websiteId }, select: { id: true, url: true } })).map((p) => [urlKey(p.url), p]));
    const seen = new Set();
    const result = { sheet, found: rows.length, added: 0, updated: 0, skipped: [], duplicates: 0 };
    for (const raw of rows) {
      let d;
      try {
        d = this.clean(raw);
        this.checkDomain(website, d.url);
      } catch (err) {
        result.skipped.push({ url: raw.url, reason: err.message });
        continue;
      }
      const key = urlKey(d.url);
      if (seen.has(key)) {
        result.duplicates += 1;
        continue;
      }
      seen.add(key);
      const ex = existing.get(key);
      if (ex) {
        result.updated += 1;
        if (!dryRun) await prisma.trackedPage.update({ where: { id: ex.id }, data: { docLink: d.docLink, pageType: d.pageType, publishedOn: d.publishedOn, updatedOn: d.updatedOn } });
      } else {
        result.added += 1;
        if (!dryRun) await prisma.trackedPage.create({ data: { ...d, websiteId, workspaceId } });
      }
    }
    // Full count, a few examples, and which other website the sheet is for
    result.skippedCount = result.skipped.length;
    const hosts = {};
    for (const x of result.skipped) {
      const h = urlKey(x.url).split('/')[0];
      if (h) hosts[h] = (hosts[h] || 0) + 1;
    }
    result.otherDomain = Object.entries(hosts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    result.skipped = result.skipped.slice(0, 20);
    // Start downloading the recent weeks now, so the tracker opens quickly
    if (!dryRun && (result.added || result.updated)) {
      this.ensureWeeks(websiteId, lastWeeks(12)).catch((err) => logger.warn(`Tracker: background fetch after import failed: ${err.message}`));
    }
    return result;
  }

  // ─── Excel in the old sheet's layout ─────────────────────────────────────

  /** @param {string[]} [keys] only these pages (urlKey values), in the order given */
  async exportXlsx(workspaceId, websiteId, { weeks = 12, show = 'all', keys, onlyUrls = null } = {}) {
    const d = await this.list(workspaceId, websiteId, { weeks, show, limit: 5000, onlyUrls });
    if (Array.isArray(keys) && keys.length) {
      const byKey = new Map(d.pages.map((p) => [p.key, p]));
      d.pages = keys.map((k) => byKey.get(k)).filter(Boolean);
      if (!d.pages.length) throw new BadRequestError('None of the selected pages were found.');
    }
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Tracker', { views: [{ state: 'frozen', xSplit: 1, ySplit: 2 }] });
    // Detail columns only when at least one page has that detail (like the app's table)
    const details = [
      ['Doc Links', 'docLink', 10],
      ['Page Type', 'pageType', 12],
      ['Published On', 'publishedOn', 13],
      ['Updated on', 'updatedOn', 13],
    ].filter(([, key]) => d.pages.some((p) => p[key]));
    const first = 2 + details.length + 1; // URL, details, spacer, then weeks
    const r1 = ['URLs', ...details.map(([h]) => h), ''];
    const r2 = ['', ...details.map(() => ''), ''];
    for (const w of d.weeks) {
      r1.push(w.label, w.label, w.label, w.label, '');
      r2.push('Clicks', 'Impressions', 'CTR (%)', 'Position', '');
    }
    ws.addRow(r1);
    ws.addRow(r2);
    // Merge each week's 4 header cells, like the original sheet
    d.weeks.forEach((w, i) => {
      const c = first + i * 5;
      ws.mergeCells(1, c, 1, c + 3);
    });
    const cellFor = (p, key) => {
      if (!p[key]) return '';
      if (key === 'docLink') return { text: 'Doc', hyperlink: p.docLink };
      if (key === 'publishedOn' || key === 'updatedOn') return new Date(`${p[key]}T00:00:00Z`);
      return p[key];
    };
    for (const p of d.pages) {
      const row = [p.url, ...details.map(([, key]) => cellFor(p, key)), ''];
      for (const w of d.weeks) {
        const x = p.data[w.start];
        row.push(x ? x.clicks : '', x ? x.impressions : '', x ? x.ctr / 100 : '', x && x.position !== null ? x.position : '', '');
      }
      ws.addRow(row);
    }
    // Styling
    [1, 2].forEach((r) => {
      ws.getRow(r).font = { bold: true };
      ws.getRow(r).alignment = { horizontal: 'center', vertical: 'middle' };
    });
    ws.getRow(1).eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E7FF' } };
    });
    ws.getColumn(1).width = 60;
    details.forEach(([, key, width], i) => {
      const col = ws.getColumn(2 + i);
      col.width = width;
      if (key === 'publishedOn' || key === 'updatedOn') col.numFmt = 'dd-mmm-yyyy';
    });
    ws.getColumn(first - 1).width = 3;
    d.weeks.forEach((w, i) => {
      const c = first + i * 5;
      ws.getColumn(c + 2).numFmt = '0.00%';
      ws.getColumn(c + 3).numFmt = '0.00';
      [0, 1, 2, 3].forEach((k) => (ws.getColumn(c + k).width = 11));
      ws.getColumn(c + 4).width = 3;
    });
    const buffer = await wb.xlsx.writeBuffer();
    return { buffer, filename: `${d.website.domain}-content-tracker-${d.weeks[0]?.end || ymd(new Date())}.xlsx` };
  }
}

export const trackerService = new TrackerService();
export default trackerService;
