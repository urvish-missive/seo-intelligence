// backend/src/modules/notifications/notification.service.js
// Per-client email: daily / weekly / monthly overview reports and alerts
// (country surges, traffic spikes or drops, ranking / CTR drops, sync failures).
// One email per client. A scheduler checks every hour what is due.

import { randomUUID } from 'node:crypto';
import prisma from '../../config/database.js';
import logger from '../../utils/logger.js';
import { emailService, escapeHtml } from '../email/email.service.js';
import { NotFoundError, AppError } from '../../middleware/errorHandler.js';
import { aiSummary, ruleSummary, changeOf, n, pct, pos, secs, shortPage } from './emailSummary.js';
import { problemPages, trackingData } from './emailTracking.js';

export const ALERT_TYPES = ['country', 'traffic', 'ranking', 'sync'];
const SEND_HOUR = 9; // reports go out from 09:00 in the client's time zone

// ── Thresholds (kept modest so alerts mean something) ────────────────────────
const T = {
  baselineDays: 14,
  trafficMinAvg: 20, // ignore tiny sites
  trafficUp: 0.6, // +60 %
  trafficDown: 0.4, // -40 %
  countryMinSessions: 15,
  countryNewAvg: 2, // "new" country: under 2 sessions a day before
  countrySurge: 4, // 4x its usual level
  positionWorse: 3, // average position worse by 3+
  positionMinImpr: 100,
  ctrDrop: 0.4, // CTR down 40 %+
  ctrMinImpr: 200,
  maxDataAgeDays: 5, // don't alert on old data
};

// ── Dates (data dates are 'YYYY-MM-DD' strings) ─────────────────────────────
const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s) => new Date(`${s}T00:00:00Z`);
const addDays = (s, n) => {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
};

function localNow(timezone) {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' })
        .formatToParts(new Date())
        .map((p) => [p.type, p.value])
    );
    return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour), weekday: parts.weekday };
  } catch {
    const d = new Date();
    return { date: fmt(d), hour: d.getUTCHours(), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()] };
  }
}

/** Current and previous date ranges for a report period, relative to "today" (client time). */
export function periodRanges(period, today) {
  const y = addDays(today, -1);
  if (period === 'daily') return { label: 'Daily', cur: [y, y], prev: [addDays(y, -1), addDays(y, -1)], key: y };
  if (period === 'weekly') {
    const dow = (parse(today).getUTCDay() + 6) % 7; // Monday = 0
    const end = addDays(today, -dow - 1); // last Sunday
    const start = addDays(end, -6);
    return { label: 'Weekly', cur: [start, end], prev: [addDays(start, -7), addDays(end, -7)], key: start };
  }
  // monthly: previous calendar month
  const t = parse(today);
  const start = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1));
  const end = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0));
  const pStart = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 2, 1));
  const pEnd = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 0));
  return { label: 'Monthly', cur: [fmt(start), fmt(end)], prev: [fmt(pStart), fmt(pEnd)], key: fmt(start).slice(0, 7) };
}

// ── Settings ────────────────────────────────────────────────────────────────
const parseList = (raw, fallback = []) => {
  try {
    const v = JSON.parse(raw || 'null');
    return Array.isArray(v) ? v : fallback;
  } catch {
    return fallback;
  }
};

function present(row, client) {
  return {
    clientId: client.id,
    clientName: client.name,
    timezone: client.timezone || 'UTC',
    recipients: parseList(row?.recipients),
    dailyReport: Boolean(row?.dailyReport),
    weeklyReport: Boolean(row?.weeklyReport),
    monthlyReport: Boolean(row?.monthlyReport),
    alertsEnabled: Boolean(row?.alertsEnabled),
    alertTypes: row ? parseList(row.alertTypes, ALERT_TYPES) : ALERT_TYPES,
    lastSent: { daily: row?.lastDailyFor || null, weekly: row?.lastWeeklyFor || null, monthly: row?.lastMonthlyFor || null },
  };
}

async function loadClient(workspaceId, clientId) {
  const client = await prisma.client.findFirst({ where: { id: clientId, workspaceId }, select: { id: true, name: true, timezone: true, workspaceId: true } });
  if (!client) throw new NotFoundError('Client');
  return client;
}

// ── Data for one website and range ─────────────────────────────────────────
async function websiteNumbers(websiteId, [from, to]) {
  const range = { websiteId, date: { gte: from, lte: to } };
  const [ga, gsc] = await Promise.all([
    prisma.gA4DailyMetric.aggregate({ where: range, _sum: { sessions: true, totalUsers: true, conversions: true, organicSessions: true }, _count: true }),
    prisma.gSCDailyMetric.findMany({ where: range, select: { clicks: true, impressions: true, avgPosition: true } }),
  ]);
  const clicks = gsc.reduce((a, r) => a + r.clicks, 0);
  const impressions = gsc.reduce((a, r) => a + r.impressions, 0);
  const position = impressions ? gsc.reduce((a, r) => a + r.avgPosition * r.impressions, 0) / impressions : null;
  return {
    hasGa: ga._count > 0,
    hasGsc: gsc.length > 0,
    sessions: ga._sum.sessions || 0,
    users: ga._sum.totalUsers || 0,
    organicSessions: ga._sum.organicSessions || 0,
    conversions: ga._sum.conversions || 0,
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : null,
    position,
  };
}

async function topCountries(websiteId, [from, to]) {
  const rows = await prisma.gA4CountryMetric.groupBy({
    by: ['country'],
    where: { websiteId, date: { gte: from, lte: to } },
    _sum: { sessions: true },
    orderBy: { _sum: { sessions: 'desc' } },
    take: 5,
  });
  return rows.map((r) => ({ country: r.country, sessions: r._sum.sessions || 0 }));
}

async function topPages(websiteId, [from, to]) {
  const rows = await prisma.gSCPageMetric.groupBy({
    by: ['page'],
    where: { websiteId, date: { gte: from, lte: to } },
    _sum: { clicks: true, impressions: true },
    orderBy: { _sum: { clicks: 'desc' } },
    take: 5,
  });
  return rows.map((r) => ({ page: r.page, clicks: r._sum.clicks || 0, impressions: r._sum.impressions || 0 }));
}

/**
 * Whether both periods are fully synced. Google data arrives late, and a half-synced
 * week next to a full one looks like a big drop that never happened.
 */
async function comparable(websiteId, cur, prev) {
  const q = { where: { websiteId }, _min: { date: true }, _max: { date: true } };
  const [ga, gsc] = await Promise.all([prisma.gA4DailyMetric.aggregate(q), prisma.gSCDailyMetric.aggregate(q)]);
  const covers = (r) => Boolean(r._min.date) && r._min.date <= prev[0] && r._max.date >= cur[1];
  return { ga: covers(ga), gsc: covers(gsc), gaFrom: ga._min.date, gaTo: ga._max.date, gscFrom: gsc._min.date, gscTo: gsc._max.date };
}

/** "google" + "cpc" → "Google paid ads", in words a client understands. */
export function sourceName(source, medium) {
  const from = source === 'google' ? 'Google' : source === 'bing' ? 'Bing' : source;
  if (source === '(direct)') return 'direct visits';
  if (/^(cpc|ppc|paid.*)$/i.test(medium)) return `${from} paid ads`;
  if (medium === 'organic') return `${from} organic search`;
  if (medium === 'referral') return `links on ${from}`;
  return source === '(not set)' || medium === '(not set)' ? 'unknown sources' : `${from} (${medium})`;
}

/** Biggest rises and falls between two periods: Map name → value for each. */
export function biggestMoves(cur, prev, minChange, take = 2) {
  const all = [...new Set([...cur.keys(), ...prev.keys()])]
    .map((name) => ({ name, cur: cur.get(name) || 0, prev: prev.get(name) || 0 }))
    .filter((x) => Math.abs(x.cur - x.prev) >= minChange)
    .sort((a, b) => b.cur - b.prev - (a.cur - a.prev));
  return [...all.filter((x) => x.cur > x.prev).slice(0, take), ...all.filter((x) => x.cur < x.prev).slice(-take).reverse()];
}

/**
 * Whether a detailed breakdown covers about the same share of the total in both periods.
 * Older months can hold no page data, or only the main searches; comparing those with a
 * full month would show rises that never happened.
 */
export function sameCoverage(curMap, prevMap, curTotal, prevTotal) {
  const share = (map, total) => (total ? [...map.values()].reduce((t, v) => t + v, 0) / total : 0);
  const a = share(curMap, curTotal);
  const b = share(prevMap, prevTotal);
  return a > 0 && b > 0 && Math.min(a, b) / Math.max(a, b) >= 0.75;
}

/** Which pages, searches and traffic sources moved most (for the summary). */
async function topMovers(websiteId, cur, prev, now, before) {
  const dates = ([from, to]) => ({ gte: from, lte: to });
  const add = (map, key, v) => map.set(key, (map.get(key) || 0) + (v || 0));
  const load = async (range) => {
    const where = { websiteId, date: dates(range) };
    const [pages, queries, sources] = await Promise.all([
      prisma.gSCPageMetric.groupBy({ by: ['page'], where: { ...where, clicks: { gt: 0 } }, _sum: { clicks: true } }),
      prisma.gSCQueryMetric.groupBy({ by: ['query'], where: { ...where, clicks: { gt: 0 } }, _sum: { clicks: true } }),
      prisma.gA4TrafficSourceMetric.groupBy({ by: ['source', 'medium'], where, _sum: { sessions: true } }),
    ]);
    const out = { pages: new Map(), queries: new Map(), sources: new Map() };
    for (const r of pages) add(out.pages, shortPage(r.page), r._sum.clicks);
    for (const r of queries) add(out.queries, r.query, r._sum.clicks);
    for (const r of sources) add(out.sources, sourceName(r.source, r.medium), r._sum.sessions);
    return out;
  };
  const [a, b] = await Promise.all([load(cur), load(prev)]);
  // Ignore tiny moves: at least "min", and 3 % of everything in the previous period
  const moves = (kind, metric, min) =>
    sameCoverage(a[kind], b[kind], now[metric], before[metric]) ? biggestMoves(a[kind], b[kind], Math.max(min, before[metric] * 0.03)) : [];
  return {
    pages: moves('pages', 'clicks', 4),
    queries: moves('queries', 'clicks', 3),
    sources: moves('sources', 'sessions', 10),
  };
}

/** Searches where the site already shows often, just below the top results. */
async function searchOpportunities(websiteId, [from, to]) {
  const rows = await prisma.$queryRaw`
    SELECT query AS term, SUM(clicks) AS sumClicks, SUM(impressions) AS sumImpr, SUM(avgPosition * impressions) / SUM(impressions) AS wPos
    FROM gsc_query_metrics
    WHERE websiteId = ${websiteId} AND date BETWEEN ${from} AND ${to} AND impressions > 0
    GROUP BY query
    HAVING sumImpr >= 50 AND wPos BETWEEN 4 AND 20
    ORDER BY sumImpr DESC
    LIMIT 3`;
  return rows.map((r) => ({ query: r.term, clicks: Number(r.sumClicks), impressions: Number(r.sumImpr), position: Number(r.wPos) }));
}

/** Extra detail for the summary; the email is still sent if it can't be read. */
async function summaryDetail(websiteId, cur, prev, now, before) {
  try {
    const [movers, opportunities] = await Promise.all([topMovers(websiteId, cur, prev, now, before), searchOpportunities(websiteId, cur)]);
    return { movers, opportunities };
  } catch (err) {
    logger.warn(`[Notifications] summary detail for website ${websiteId} unavailable: ${err.message}`);
    return {};
  }
}

// ── Email building ──────────────────────────────────────────────────────────
// Email clients don't run scripts and many strip SVG, so charts are drawn with
// table cells (works in Gmail, Outlook and Apple Mail). Layout is full width.
const td = 'padding:8px 12px;border-bottom:1px solid #f1f5f9;font-size:13px;';
const th = 'padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#64748b;text-align:left;';
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const BLUE = '#2563eb';
const GREEN = '#059669';
const RED = '#dc2626';

function chip(cur, prev, lowerIsBetter = false) {
  const ch = changeOf(cur, prev);
  if (ch === null) return '<span style="color:#94a3b8;font-size:12px;">no comparison</span>';
  if (Math.abs(ch) < 0.005) return '<span style="color:#64748b;font-size:12px;font-weight:600;">no change</span>';
  const good = lowerIsBetter ? ch < 0 : ch > 0;
  const bg = good ? '#ecfdf5' : '#fef2f2';
  const fg = good ? GREEN : RED;
  return `<span style="display:inline-block;background:${bg};color:${fg};font-size:12px;font-weight:700;padding:2px 8px;border-radius:999px;">${ch > 0 ? '▲' : '▼'} ${Math.abs(ch * 100).toFixed(1)}%</span>`;
}

/**
 * Full-width page wrapper. Columns are inline blocks with a minimum width, so they wrap
 * on narrow screens even in mail apps that ignore <style>; the media query below then
 * tidies phones (KPI cards two per row, everything else one per row, tighter spacing).
 * Outlook for Windows gets fixed table columns through [if mso] blocks.
 */
const RESPONSIVE_CSS = `
  body { margin:0; padding:0; -webkit-text-size-adjust:100%; }
  table { border-collapse:collapse; }
  @media only screen and (max-width: 620px) {
    .wrap { padding:16px 12px !important; }
    .hdr { padding:20px 16px !important; }
    .hdr-title { font-size:20px !important; }
    .foot { padding:12px 16px 24px !important; }
    .card-td { padding:14px 14px !important; }
    .col { width:100% !important; min-width:0 !important; max-width:100% !important; }
    .col-half { width:50% !important; min-width:0 !important; }
    .kpi-val { font-size:20px !important; }
    .site-name { font-size:18px !important; }
    .bar-lbl { font-size:9px !important; }
    .sum-head { font-size:16px !important; }
  }
  @media only screen and (max-width: 360px) {
    .col-half { width:100% !important; }
  }`;

function shell(title, subtitle, body) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><title>${escapeHtml(title)}</title><style>${RESPONSIVE_CSS}</style></head>
<body style="margin:0;padding:0;background:#f1f5f9;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:#f1f5f9;font-family:${FONT};color:#0f172a;">
  <tr><td style="padding:0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:linear-gradient(135deg,#1e3a8a,#2563eb);background-color:#1d4ed8;">
      <tr><td class="hdr" style="padding:28px 32px;color:#ffffff;">
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:.12em;opacity:.85;">Missive SEO Intelligence</div>
        <div class="hdr-title" style="font-size:26px;font-weight:800;margin-top:6px;line-height:1.25;">${escapeHtml(title)}</div>
        <div style="font-size:14px;opacity:.9;margin-top:4px;">${escapeHtml(subtitle)}</div>
      </td></tr>
    </table>
  </td></tr>
  <tr><td class="wrap" style="padding:24px 32px;">${body}</td></tr>
  <tr><td class="foot" style="padding:16px 32px 28px;font-size:12px;color:#94a3b8;">Sent automatically by Missive SEO Intelligence. A Super Admin can change who receives this on the client's page, under Email reports &amp; alerts.</td></tr>
</table></body></html>`;
}
const card = (inner, extra = '') => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;${extra}"><tr><td class="card-td" style="padding:20px 22px;">${inner}</td></tr></table>`;
const heading = (text, sub = '') =>
  `<div style="font-size:15px;font-weight:700;color:#0f172a;">${text}</div>${sub ? `<div style="font-size:12px;color:#64748b;margin-top:2px;">${sub}</div>` : ''}`;
const gap = (h = 16) => `<div style="height:${h}px;line-height:${h}px;font-size:1px;">&nbsp;</div>`;

/**
 * A row of columns that wraps on small screens.
 * minWidth: narrowest a column may get before it moves to the next line.
 * half: on phones show two per row (KPI cards) instead of one.
 */
function columns(cells, { minWidth = 280, spacing = 12, half = false } = {}) {
  const w = (100 / cells.length).toFixed(4);
  const pad = spacing / 2;
  const cls = half ? 'col-half' : 'col';
  return `<div style="font-size:0;line-height:0;margin:0 -${pad}px;">
<!--[if mso]><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><![endif]-->
${cells
  .map(
    (c) => `<!--[if mso]><td width="${w}%" valign="top" style="padding:0 ${pad}px;"><![endif]-->
<div class="${cls}" style="display:inline-block;vertical-align:top;width:${w}%;min-width:${minWidth}px;max-width:100%;box-sizing:border-box;padding:0 ${pad}px ${spacing}px;font-size:14px;line-height:1.4;">${c}</div>
<!--[if mso]></td><![endif]-->`
  )
  .join('')}
<!--[if mso]></tr></table><![endif]-->
</div>`;
}

function kpi(label, value, cur, prev, lowerIsBetter = false) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;"><tr><td style="padding:14px 16px;">
    <div style="font-size:12px;color:#64748b;">${label}</div>
    <div class="kpi-val" style="font-size:24px;font-weight:800;color:#0f172a;margin:4px 0 6px;white-space:nowrap;">${value}</div>
    ${chip(cur, prev, lowerIsBetter)}
  </td></tr></table>`;
}

/** Vertical bars, one per day; days inside the report period are dark, earlier ones light. */
function barChart(title, points, key, color, highlightFrom) {
  const max = Math.max(1, ...points.map((p) => p[key] || 0));
  const H = 120;
  const label = (d) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`;
  const every = Math.max(1, Math.ceil(points.length / 7));
  const totalIn = points.filter((p) => p.date >= highlightFrom).reduce((a, p) => a + (p[key] || 0), 0);
  return card(`${heading(title, `${n(totalIn)} in this period · darker bars`)}${gap(12)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;">
      <tr style="height:${H}px;">${points
        .map((p) => {
          const h = Math.max((p[key] || 0) > 0 ? 2 : 0, Math.round(((p[key] || 0) / max) * H));
          const c = p.date >= highlightFrom ? color : '#cbd5e1';
          return `<td valign="bottom" style="height:${H}px;padding:0 1px;" title="${p.date}: ${n(p[key])}"><div style="height:${h}px;line-height:${h}px;font-size:1px;background:${c};border-radius:3px 3px 0 0;">&nbsp;</div></td>`;
        })
        .join('')}</tr>
      <tr>${points
        .map((p, i) => (i % every === 0 ? `<td class="bar-lbl" colspan="${Math.min(every, points.length - i)}" style="font-size:10px;color:#94a3b8;text-align:left;padding-top:4px;white-space:nowrap;overflow:hidden;">${label(p.date)}</td>` : ''))
        .join('')}</tr>
    </table>`);
}

/** Horizontal bars for a ranked list. */
function rankChart(title, rows, color, unit) {
  if (!rows.length) return card(`${heading(title)}${gap(8)}<div style="font-size:13px;color:#94a3b8;">No data for this period.</div>`);
  const max = Math.max(1, ...rows.map((r) => r.value));
  return card(`${heading(title)}${gap(10)}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;">${rows
    .map((r) => {
      const w = Math.max(2, Math.round((r.value / max) * 100));
      return `<tr><td style="padding:5px 0;font-size:13px;color:#334155;">
        <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(r.label)}</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;margin-top:3px;"><tr>
          <td><table role="presentation" width="${w}%" cellpadding="0" cellspacing="0" style="width:${w}%;"><tr><td style="height:8px;line-height:8px;font-size:1px;background:${color};border-radius:4px;">&nbsp;</td></tr></table></td>
          <td width="90" style="width:90px;text-align:right;font-size:12px;color:#64748b;white-space:nowrap;">${n(r.value)} ${unit}</td>
        </tr></table>
      </td></tr>`;
    })
    .join('')}</table>`);
}

const rangeText = ([a, b]) => (a === b ? a : `${a} to ${b}`);

/** Daily sessions and search clicks for the chart window. */
async function dailySeries(websiteId, from, to) {
  const [ga, gsc] = await Promise.all([
    prisma.gA4DailyMetric.findMany({ where: { websiteId, date: { gte: from, lte: to } }, select: { date: true, sessions: true } }),
    prisma.gSCDailyMetric.findMany({ where: { websiteId, date: { gte: from, lte: to } }, select: { date: true, clicks: true } }),
  ]);
  const s = new Map(ga.map((r) => [r.date, r.sessions]));
  const c = new Map(gsc.map((r) => [r.date, r.clicks]));
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, sessions: s.get(d) || 0, clicks: c.get(d) || 0 });
  return out;
}

function summaryCard(sum) {
  const list = (title, items, color, icon) =>
    items.length
      ? `<div style="font-size:12px;font-weight:700;color:${color};text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px;">${icon} ${title}</div>${items
          .map((t) => `<div style="font-size:14px;line-height:1.5;color:#334155;margin-bottom:6px;">• ${escapeHtml(t)}</div>`)
          .join('')}`
      : '';
  const cols = [list('Going well', sum.wins, GREEN, '▲'), list('To watch', sum.watch, RED, '▼'), list('Next steps', sum.actions, BLUE, '→')].filter(Boolean);
  return card(
    `<div style="font-size:12px;font-weight:700;color:${BLUE};text-transform:uppercase;letter-spacing:.08em;">${sum.source === 'ai' ? '✦ AI summary' : 'Summary'}</div>
     <div class="sum-head" style="font-size:18px;font-weight:700;color:#0f172a;margin:6px 0 14px;line-height:1.4;">${escapeHtml(sum.headline)}</div>
     ${cols.length ? columns(cols, { minWidth: 220, spacing: 20 }) : ''}
     ${sum.source === 'ai' ? '<div style="font-size:11px;color:#94a3b8;margin-top:4px;">Written by AI from the data in this report. Sentences that don’t match the data are removed.</div>' : ''}`,
    'border-left:4px solid #2563eb;'
  );
}

/** Build the overview email for a client and period (no sending). */
/** Missive's own tracking for one website: what visitors did there. */
function trackingSection(s) {
  const t = s.tracking;
  const was = t.comparable ? t.prev : {};
  let out = '';
  if (!t.comparable) {
    const text = t.lastDate < t.range[1] ? `The last visit was recorded on ${t.lastDate}, so these totals may not be complete.` : `Tracking started on ${t.firstDate}, so there is no full previous period to compare with yet.`;
    out += `<div style="font-size:13px;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 12px;margin-bottom:12px;">${escapeHtml(text)}</div>`;
  }
  const rate = (v) => (v === null || v === undefined ? '—' : `${v}%`);
  out += columns(
    [
      kpi('Visitors', n(t.cur.visitors), t.cur.visitors, was.visitors),
      kpi('Forms sent', n(t.cur.forms), t.cur.forms, was.forms),
      kpi('Call / email clicks', n(t.cur.contacts), t.cur.contacts, was.contacts),
      kpi('Visits with an enquiry', rate(t.cur.conversionRate), t.cur.conversionRate, was.conversionRate),
    ],
    { minWidth: 150, half: true }
  );
  out += columns(
    [
      kpi('Visits', n(t.cur.sessions), t.cur.sessions, was.sessions),
      kpi('Active time per visit', secs(t.cur.avgEngagedSec), t.cur.avgEngagedSec, was.avgEngagedSec),
      kpi('Pages per visit', t.cur.pagesPerSession ?? '—', t.cur.pagesPerSession, was.pagesPerSession),
      kpi('Left quickly', rate(t.cur.bounceRate), t.cur.bounceRate, was.bounceRate, true),
    ],
    { minWidth: 150, half: true }
  );
  out += gap(4);
  out += columns(
    [
      rankChart('Where visitors came from', t.channels.slice(0, 5).map((c) => ({ label: c.name, value: c.visits })), '#0d9488', 'visits'),
      rankChart('Most viewed pages', t.pages.slice(0, 5).map((p) => ({ label: p.path, value: p.pageviews })), '#0d9488', 'views'),
    ],
    { minWidth: 300, spacing: 16 }
  );
  const enquiries = t.landingPages.filter((p) => p.converted > 0).sort((a, b) => b.converted - a.converted).slice(0, 5);
  const problems = problemPages(t);
  const line = (html) => `<div style="font-size:13px;line-height:1.5;color:#334155;margin-top:8px;">${html}</div>`;
  const health = [
    ...problems.map((p) => line(`<strong>${escapeHtml(p.path)}</strong>: ${[p.rageClicks >= 3 && `${n(p.rageClicks)} bursts of repeated clicks`, p.errors > 0 && `${n(p.errors)} script errors`].filter(Boolean).join(', ')}`)),
    ...(t.speed.lcpMs === null ? [] : [line(`Main content appears in <strong>${(t.speed.lcpMs / 1000).toFixed(1)} s</strong> on average (Google recommends 2.5 s or less).`)]),
  ];
  out += columns(
    [
      rankChart('First pages of visits that led to an enquiry', enquiries.map((p) => ({ label: p.name, value: p.converted })), GREEN, 'visits'),
      card(heading('Website health', 'Where visitors ran into trouble') + (problems.length ? '' : line('No pages with repeated clicks or many errors.')) + health.join('')),
    ],
    { minWidth: 300, spacing: 16 }
  );
  return out;
}

export async function buildReport(workspaceId, clientId, period, today = null, { ai = true, patient = false } = {}) {
  const client = await loadClient(workspaceId, clientId);
  const now = today || localNow(client.timezone).date;
  const r = periodRanges(period, now);
  const websites = await prisma.website.findMany({ where: { clientId, status: 'ACTIVE' }, select: { id: true, name: true, domain: true }, orderBy: { name: 'asc' } });
  // Chart window: daily → last 14 days, weekly → last 4 weeks, monthly → the month
  const chartFrom = period === 'daily' ? addDays(r.cur[1], -13) : period === 'weekly' ? addDays(r.cur[0], -21) : r.cur[0];

  const sites = [];
  for (const w of websites) {
    const [cur, prev, countries, pages, series, compare, tracking] = await Promise.all([
      websiteNumbers(w.id, r.cur),
      websiteNumbers(w.id, r.prev),
      topCountries(w.id, r.cur),
      topPages(w.id, r.cur),
      dailySeries(w.id, chartFrom, r.cur[1]),
      comparable(w.id, r.cur, r.prev),
      trackingData(workspaceId, w.id, r.cur, r.prev),
    ]);
    const detail = ai ? await summaryDetail(w.id, r.cur, r.prev, cur, prev) : {};
    sites.push({ ...w, cur, prev, countries, pages, series, compare, tracking, ...detail });
  }

  const sum = (ai && (await aiSummary(workspaceId, client.name, r.label, sites, { patient }))) || ruleSummary(sites, r.label);

  let body = `<div style="font-size:14px;color:#475569;margin-bottom:16px;">${r.label} overview for <strong style="color:#0f172a;">${escapeHtml(client.name)}</strong>: ${escapeHtml(rangeText(r.cur))}, compared with ${escapeHtml(rangeText(r.prev))}.</div>`;
  body += summaryCard(sum) + gap(20);
  if (!sites.length) body += card('<div style="font-size:14px;color:#64748b;">This client has no active websites.</div>');

  for (const s of sites) {
    const { cur, prev } = s;
    body += `<div class="site-name" style="font-size:20px;font-weight:800;color:#0f172a;margin:8px 0 2px;">${escapeHtml(s.name)}</div><div style="font-size:13px;color:#64748b;margin-bottom:12px;">${escapeHtml(s.domain)}</div>`;
    if (!cur.hasGa && !cur.hasGsc) {
      body += card('<div style="font-size:14px;color:#64748b;">No data for this period yet (it may still be syncing).</div>') + gap(24);
      continue;
    }
    // Late or missing data: say so, and don't show a change that isn't real
    const notes = [
      ['Google Analytics', cur.hasGa, s.compare.ga, s.compare.gaFrom, s.compare.gaTo],
      ['Google Search Console', cur.hasGsc, s.compare.gsc, s.compare.gscFrom, s.compare.gscTo],
    ]
      .filter(([, has, ok]) => has && !ok)
      .map(([name, , , from, to]) => (to < r.cur[1] ? `${name} data is only available up to ${to}, so these totals are not final and are not compared yet.` : `${name} data starts on ${from}, so there is no full previous period to compare with.`));
    if (notes.length) body += `<div style="font-size:13px;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 12px;margin-bottom:12px;">${notes.map(escapeHtml).join('<br/>')}</div>`;
    const before = { ...prev };
    if (!s.compare.ga) Object.assign(before, { sessions: null, users: null, organicSessions: null, conversions: null });
    if (!s.compare.gsc) Object.assign(before, { clicks: null, impressions: null, ctr: null, position: null });
    const row1 = [];
    const row2 = [];
    if (cur.hasGa) {
      row1.push(kpi('Sessions', n(cur.sessions), cur.sessions, before.sessions));
      row1.push(kpi('Users', n(cur.users), cur.users, before.users));
      row1.push(kpi('Organic sessions', n(cur.organicSessions), cur.organicSessions, before.organicSessions));
      row1.push(kpi('Conversions', n(cur.conversions), cur.conversions, before.conversions));
    }
    if (cur.hasGsc) {
      row2.push(kpi('Search clicks', n(cur.clicks), cur.clicks, before.clicks));
      row2.push(kpi('Impressions', n(cur.impressions), cur.impressions, before.impressions));
      row2.push(kpi('CTR', pct(cur.ctr), cur.ctr, before.ctr));
      row2.push(kpi('Avg. position', pos(cur.position), cur.position, before.position, true));
    }
    if (row1.length) body += columns(row1, { minWidth: 150, half: true });
    if (row2.length) body += columns(row2, { minWidth: 150, half: true }) + gap(4);

    const charts = [];
    if (cur.hasGa) charts.push(barChart('Sessions per day', s.series, 'sessions', BLUE, r.cur[0]));
    if (cur.hasGsc) charts.push(barChart('Google search clicks per day', s.series, 'clicks', '#7c3aed', r.cur[0]));
    if (charts.length) body += columns(charts, { minWidth: 300, spacing: 16 }) + gap(4);

    body += columns(
      [
        rankChart('Top countries', s.countries.map((c) => ({ label: c.country, value: c.sessions })), '#0ea5e9', 'sessions'),
        rankChart('Top pages from Google', s.pages.map((p) => ({ label: shortPage(p.page), value: p.clicks })), '#7c3aed', 'clicks'),
      ],
      { minWidth: 300, spacing: 16 }
    );
    body += gap(28);
  }

  const tracked = sites.filter((s) => s.tracking);
  if (tracked.length) {
    body += `<div class="site-name" style="font-size:20px;font-weight:800;color:#0f172a;margin:8px 0 2px;">Missive tracking</div><div style="font-size:13px;color:#64748b;margin-bottom:12px;">What visitors did on the website, measured by our own tracking. Totals can differ from Google Analytics, which counts visits in its own way.</div>`;
    for (const s of tracked) {
      if (sites.length > 1) body += `<div style="font-size:15px;font-weight:700;color:#0f172a;margin:4px 0 10px;">${escapeHtml(s.name)}</div>`;
      s.tracking.range = r.cur;
      body += trackingSection(s) + gap(20);
    }
  }

  const lines = [`${r.label} overview for ${client.name}: ${rangeText(r.cur)} vs ${rangeText(r.prev)}`, '', sum.headline, ...sum.wins.map((x) => `+ ${x}`), ...sum.watch.map((x) => `- ${x}`), ...sum.actions.map((x) => `> ${x}`), ''];
  const was = (ok, v) => (ok ? `prev ${n(v)}` : 'not compared: data incomplete');
  for (const s of sites) lines.push(`${s.name}: sessions ${n(s.cur.sessions)} (${was(s.compare.ga, s.prev.sessions)}), clicks ${n(s.cur.clicks)} (${was(s.compare.gsc, s.prev.clicks)})`);
  for (const { name, tracking: t } of tracked) lines.push(`${name} (Missive tracking): visitors ${n(t.cur.visitors)}, visits ${n(t.cur.sessions)}, forms sent ${n(t.cur.forms)}, call / email clicks ${n(t.cur.contacts)}`);

  return {
    subject: `${r.label} SEO overview — ${client.name} (${rangeText(r.cur)})`,
    html: shell(`${r.label} overview — ${client.name}`, rangeText(r.cur), body),
    text: lines.join('\n'),
    periodKey: r.key,
    summarySource: sum.source,
    writtenBy: sum.writtenBy || null, // 'Gemini' or 'Ollama'; null = standard summary
  };
}

// ── Alerts ──────────────────────────────────────────────────────────────────
async function detectWebsiteAlerts(website, types, today) {
  const found = [];
  const oldest = addDays(today, -T.maxDataAgeDays);

  if (types.includes('traffic') || types.includes('country')) {
    const latest = await prisma.gA4DailyMetric.findFirst({ where: { websiteId: website.id, date: { lt: today } }, orderBy: { date: 'desc' }, select: { date: true, sessions: true } });
    if (latest && latest.date >= oldest) {
      const D = latest.date;
      const base = [addDays(D, -T.baselineDays), addDays(D, -1)];
      if (types.includes('traffic')) {
        const agg = await prisma.gA4DailyMetric.aggregate({ where: { websiteId: website.id, date: { gte: base[0], lte: base[1] } }, _avg: { sessions: true }, _count: true });
        const avg = agg._avg.sessions || 0;
        if (agg._count >= 7 && avg >= T.trafficMinAvg) {
          const ch = (latest.sessions - avg) / avg;
          if (ch >= T.trafficUp || ch <= -T.trafficDown) {
            found.push({ type: 'traffic', key: `traffic:${website.id}:${D}`, text: `Sessions ${ch > 0 ? 'jumped' : 'dropped'} ${Math.abs(ch * 100).toFixed(0)}% on ${D}: ${n(latest.sessions)} vs a usual ${n(avg)} a day.` });
          }
        }
      }
      if (types.includes('country')) {
        const [day, before] = await Promise.all([
          prisma.gA4CountryMetric.findMany({ where: { websiteId: website.id, date: D, sessions: { gte: T.countryMinSessions } }, select: { country: true, sessions: true } }),
          prisma.gA4CountryMetric.groupBy({ by: ['country'], where: { websiteId: website.id, date: { gte: base[0], lte: base[1] } }, _sum: { sessions: true } }),
        ]);
        const usual = new Map(before.map((b) => [b.country, (b._sum.sessions || 0) / T.baselineDays]));
        for (const c of day) {
          const avg = usual.get(c.country) || 0;
          if (avg < T.countryNewAvg) {
            found.push({ type: 'country', key: `country:${website.id}:${D}:${c.country}`, text: `New traffic from ${c.country} on ${D}: ${n(c.sessions)} sessions (usually under ${T.countryNewAvg} a day).` });
          } else if (c.sessions >= avg * T.countrySurge) {
            found.push({ type: 'country', key: `country:${website.id}:${D}:${c.country}`, text: `Traffic from ${c.country} surged on ${D}: ${n(c.sessions)} sessions vs a usual ${n(avg)} a day.` });
          }
        }
      }
    }
  }

  if (types.includes('traffic') || types.includes('ranking')) {
    const latest = await prisma.gSCDailyMetric.findFirst({ where: { websiteId: website.id, date: { lt: today } }, orderBy: { date: 'desc' } });
    if (latest && latest.date >= addDays(today, -T.maxDataAgeDays - 3)) {
      const D = latest.date;
      const rows = await prisma.gSCDailyMetric.findMany({ where: { websiteId: website.id, date: { gte: addDays(D, -T.baselineDays), lte: addDays(D, -1) } } });
      if (rows.length >= 7) {
        const avgClicks = rows.reduce((a, r) => a + r.clicks, 0) / rows.length;
        const impr = rows.reduce((a, r) => a + r.impressions, 0);
        const avgPos = impr ? rows.reduce((a, r) => a + r.avgPosition * r.impressions, 0) / impr : null;
        const avgCtr = impr ? rows.reduce((a, r) => a + r.clicks, 0) / impr : null;
        if (types.includes('traffic') && avgClicks >= T.trafficMinAvg) {
          const ch = (latest.clicks - avgClicks) / avgClicks;
          if (ch >= T.trafficUp || ch <= -T.trafficDown) {
            found.push({ type: 'traffic', key: `gsc-clicks:${website.id}:${D}`, text: `Search clicks ${ch > 0 ? 'jumped' : 'dropped'} ${Math.abs(ch * 100).toFixed(0)}% on ${D}: ${n(latest.clicks)} vs a usual ${n(avgClicks)} a day.` });
          }
        }
        if (types.includes('ranking')) {
          if (avgPos !== null && latest.impressions >= T.positionMinImpr && latest.avgPosition - avgPos >= T.positionWorse) {
            found.push({ type: 'ranking', key: `position:${website.id}:${D}`, text: `Average Google position fell to ${pos(latest.avgPosition)} on ${D} (usually ${pos(avgPos)}).` });
          }
          if (avgCtr && latest.impressions >= T.ctrMinImpr && latest.ctr <= avgCtr * (1 - T.ctrDrop)) {
            found.push({ type: 'ranking', key: `ctr:${website.id}:${D}`, text: `Click-through rate dropped to ${pct(latest.ctr)} on ${D} (usually ${pct(avgCtr)}).` });
          }
        }
      }
    }
  }

  if (types.includes('sync')) {
    const failed = await prisma.syncJob.findMany({
      where: { websiteId: website.id, status: 'FAILED', updatedAt: { gte: new Date(Date.now() - 48 * 3600 * 1000) } },
      select: { id: true, provider: true, error: true },
      take: 5,
    });
    for (const j of failed) {
      found.push({ type: 'sync', key: `sync:${j.id}`, text: `${j.provider || 'Data'} sync failed${j.error ? `: ${String(j.error).slice(0, 160)}` : '.'}` });
    }
  }

  return found.map((a) => ({ ...a, websiteId: website.id, websiteName: website.name }));
}

const TYPE_LABEL = { country: 'Country traffic', traffic: 'Traffic change', ranking: 'Ranking / CTR', sync: 'Sync failure' };

/** Find new alerts for a client; email them (unless dryRun) and remember them. */
export async function runClientAlerts(setting, client, { dryRun = false } = {}) {
  const types = parseList(setting.alertTypes, ALERT_TYPES);
  const today = localNow(client.timezone).date;
  const websites = await prisma.website.findMany({ where: { clientId: client.id, status: 'ACTIVE' }, select: { id: true, name: true } });
  let alerts = [];
  for (const w of websites) alerts.push(...(await detectWebsiteAlerts(w, types, today)));
  if (!alerts.length) return { alerts: [], sent: false };

  const known = new Set((await prisma.alertLog.findMany({ where: { alertKey: { in: alerts.map((a) => a.key) } }, select: { alertKey: true } })).map((a) => a.alertKey));
  alerts = alerts.filter((a) => !known.has(a.key));
  if (!alerts.length || dryRun) return { alerts, sent: false };

  const recipients = parseList(setting.recipients);
  if (!recipients.length) return { alerts, sent: false };

  const body = `<p style="margin:0 0 12px;font-size:14px;">${alerts.length} new alert${alerts.length === 1 ? '' : 's'} for <strong>${escapeHtml(client.name)}</strong>:</p>
  <table style="border-collapse:collapse;width:100%;"><tr><th style="${th}">Website</th><th style="${th}">Type</th><th style="${th}">What happened</th></tr>${alerts
    .map((a) => `<tr><td style="${td}">${escapeHtml(a.websiteName)}</td><td style="${td}white-space:nowrap;">${TYPE_LABEL[a.type]}</td><td style="${td}">${escapeHtml(a.text)}</td></tr>`)
    .join('')}</table>`;
  const res = await emailService.sendHtmlEmail({
    workspaceId: client.workspaceId,
    to: recipients.join(', '),
    subject: `Alert: ${alerts.length} change${alerts.length === 1 ? '' : 's'} on ${client.name}`,
    html: shell(`Alerts — ${client.name}`, `${alerts.length} new`, card(body)),
    text: alerts.map((a) => `${a.websiteName} — ${TYPE_LABEL[a.type]}: ${a.text}`).join('\n'),
  });
  if (res.sent) {
    await prisma.alertLog.createMany({
      data: alerts.map((a) => ({ clientId: client.id, websiteId: a.websiteId, alertKey: a.key, type: a.type, message: a.text })),
      skipDuplicates: true,
    });
  }
  return { alerts, sent: res.sent, reason: res.reason };
}

// ── Last generated emails ───────────────────────────────────────────────────
// Kept in memory for an hour, so the email that was previewed is exactly the one
// that gets sent. Lost on restart; the user is then asked to generate it again.
const KEEP_MS = 60 * 60 * 1000;
const KEEP_MAX = 100;
const generated = new Map(); // workspace|client|period → { id, at, report }
const generatedKey = (workspaceId, clientId, period) => [workspaceId, clientId, period].join('|');

function lastGenerated(key) {
  const hit = generated.get(key);
  return hit && Date.now() - hit.at < KEEP_MS ? hit : null;
}

function keepGenerated(key, report) {
  for (const [k, v] of generated) if (Date.now() - v.at >= KEEP_MS) generated.delete(k);
  generated.delete(key);
  if (generated.size >= KEEP_MAX) generated.delete(generated.keys().next().value);
  const entry = { id: randomUUID(), at: Date.now(), report };
  generated.set(key, entry);
  return entry;
}

// ── Service used by the API ─────────────────────────────────────────────────
export const notificationService = {
  async getSettings(workspaceId, clientId) {
    const client = await loadClient(workspaceId, clientId);
    const row = await prisma.clientNotificationSetting.findUnique({ where: { clientId } });
    const cfg = await emailService.resolveActiveConfig(workspaceId);
    return { ...present(row, client), emailConfigured: Boolean(cfg) };
  },

  async updateSettings(workspaceId, clientId, body) {
    const client = await loadClient(workspaceId, clientId);
    const data = {
      recipients: JSON.stringify([...new Set(body.recipients.map((e) => e.trim().toLowerCase()))]),
      dailyReport: body.dailyReport,
      weeklyReport: body.weeklyReport,
      monthlyReport: body.monthlyReport,
      alertsEnabled: body.alertsEnabled,
      alertTypes: JSON.stringify(body.alertTypes),
    };
    const row = await prisma.clientNotificationSetting.upsert({
      where: { clientId },
      create: { clientId, workspaceId, ...data },
      update: data,
    });
    return this.getSettings(workspaceId, client.id).then((s) => ({ ...s, ...present(row, client), emailConfigured: s.emailConfigured }));
  },

  /** The last generated email if it is under an hour old, or a new one (always new with refresh). */
  async preview(workspaceId, clientId, period, { refresh = false } = {}) {
    const key = generatedKey(workspaceId, clientId, period);
    const { id, at, report } = (!refresh && lastGenerated(key)) || keepGenerated(key, await buildReport(workspaceId, clientId, period));
    return { previewId: id, generatedAt: new Date(at).toISOString(), writtenBy: report.writtenBy, subject: report.subject, html: report.html };
  },

  /**
   * Send a report now to the saved recipients (or to `to`: one address or a list).
   * With previewId, sends exactly that previewed email instead of writing a new one.
   */
  async sendNow(workspaceId, clientId, period, to = null, previewId = null) {
    const client = await loadClient(workspaceId, clientId);
    const row = await prisma.clientNotificationSetting.findUnique({ where: { clientId } });
    const recipients = to?.length ? [...new Set([to].flat().map((e) => e.toLowerCase()))] : parseList(row?.recipients);
    if (!recipients.length) throw new AppError('Add at least one recipient first.', 400);
    let report;
    if (previewId) {
      const last = lastGenerated(generatedKey(workspaceId, client.id, period));
      if (last?.id !== previewId) throw new AppError('This preview is no longer available. Click Regenerate, check the email, then send it.', 409);
      report = last.report;
    } else {
      report = await buildReport(workspaceId, client.id, period);
    }
    const res = await emailService.sendHtmlEmail({ workspaceId, to: recipients.join(', '), subject: report.subject, html: report.html, text: report.text });
    return { ...res, recipients, subject: report.subject };
  },

  async checkAlertsNow(workspaceId, clientId) {
    const client = await loadClient(workspaceId, clientId);
    const row = await prisma.clientNotificationSetting.findUnique({ where: { clientId } });
    const setting = row || { alertTypes: JSON.stringify(ALERT_TYPES), recipients: '[]' };
    return runClientAlerts(setting, client, { dryRun: true });
  },
};

// ── Hourly scheduler ────────────────────────────────────────────────────────
let running = false;

export async function runNotificationCycle() {
  if (running) return;
  running = true;
  try {
    const settings = await prisma.clientNotificationSetting.findMany({
      where: { OR: [{ dailyReport: true }, { weeklyReport: true }, { monthlyReport: true }, { alertsEnabled: true }] },
    });
    for (const s of settings) {
      const client = await prisma.client.findUnique({ where: { id: s.clientId }, select: { id: true, name: true, timezone: true, workspaceId: true, status: true } });
      if (!client || client.status === 'ARCHIVED' || !parseList(s.recipients).length) continue;
      const now = localNow(client.timezone);

      const due = [];
      if (now.hour >= SEND_HOUR) {
        if (s.dailyReport && s.lastDailyFor !== periodRanges('daily', now.date).key) due.push(['daily', 'lastDailyFor']);
        if (s.weeklyReport && now.weekday === 'Mon' && s.lastWeeklyFor !== periodRanges('weekly', now.date).key) due.push(['weekly', 'lastWeeklyFor']);
        if (s.monthlyReport && now.date.endsWith('-01') && s.lastMonthlyFor !== periodRanges('monthly', now.date).key) due.push(['monthly', 'lastMonthlyFor']);
      }
      for (const [period, field] of due) {
        try {
          const report = await buildReport(client.workspaceId, client.id, period, now.date, { patient: true });
          const res = await emailService.sendHtmlEmail({ workspaceId: client.workspaceId, to: parseList(s.recipients).join(', '), subject: report.subject, html: report.html, text: report.text });
          if (res.sent) {
            await prisma.clientNotificationSetting.update({ where: { id: s.id }, data: { [field]: report.periodKey } });
            logger.info(`[Notifications] ${period} report sent for ${client.name}`);
          }
        } catch (err) {
          logger.warn(`[Notifications] ${period} report for ${client.name} failed: ${err.message}`);
        }
      }

      if (s.alertsEnabled) {
        try {
          const r = await runClientAlerts(s, client);
          if (r.sent) logger.info(`[Notifications] ${r.alerts.length} alert(s) sent for ${client.name}`);
        } catch (err) {
          logger.warn(`[Notifications] alerts for ${client.name} failed: ${err.message}`);
        }
      }
    }
  } finally {
    running = false;
  }
}

let timer = null;
export function startNotificationScheduler() {
  if (timer) return;
  setTimeout(() => runNotificationCycle().catch((e) => logger.warn(`[Notifications] ${e.message}`)), 2 * 60 * 1000).unref?.();
  timer = setInterval(() => runNotificationCycle().catch((e) => logger.warn(`[Notifications] ${e.message}`)), 60 * 60 * 1000);
  timer.unref?.();
  logger.info('[Notifications] Email reports & alerts scheduler started (checks hourly)');
}
export function stopNotificationScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
