// backend/src/modules/notifications/criticalAlerts.js
// Alerts for critical events only, using every connected source (GA4, Search
// Console, Clarity, Bing, Missive tracking):
//   traffic – a sudden big drop or rise for the whole website
//   country – sudden traffic from one country
//   pages   – an important page (one with traffic) is deleted, broken, redirected,
//             hidden from Google, changed, full of errors, or suddenly loses its traffic
// The live page checks are in pageWatch.js.

import prisma from '../../config/database.js';
import { toAlpha2 } from '../../utils/countries.js';
import { checkPages, pageKey, siteHost } from './pageWatch.js';

export const ALERT_TYPES = ['traffic', 'country', 'pages'];
/** Saved settings from before: ranking and sync alerts no longer exist; page alerts took their place. */
export const currentAlertTypes = (saved) => {
  const list = [...saved, ...(saved.some((t) => t === 'ranking' || t === 'sync') ? ['pages'] : [])];
  return ALERT_TYPES.filter((t) => list.includes(t));
};

const RULES = {
  baselineDays: 28,
  minBaseline: 7, // days of history needed before anything can be called unusual
  maxDataAgeDays: 5,
  drop: 0.5, // half the usual level or less
  rise: 2, // twice the usual level or more
  countryRise: 4,
  countryMin: 30, // visits (or 20 search clicks) in one day
  countryMinClicks: 20,
  pageMin: 10, // a page's usual daily visits before a drop counts
  pageDrop: 0.3,
  importantPages: 10,
  importantMinVisits: 10, // in 28 days
};
const DAY = 86400000;
const addDays = (s, d) => new Date(Date.parse(`${s}T00:00:00Z`) + d * DAY).toISOString().slice(0, 10);
const num = (v) => Math.round(v).toLocaleString('en-IN');
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0;
};

/**
 * Is day D far outside its usual level? series: Map date → value. Compared with the
 * middle value of the last 28 days AND of the same weekday, and it must also be
 * beyond all but one of those days, so quiet weekends don't count.
 * Returns { dir: 'drop' | 'rise', value, usual } or null.
 */
export function suddenChange(series, D, { min, drop = RULES.drop, rise = RULES.rise } = {}) {
  const value = series.get(D);
  if (value === undefined) return null;
  const past = [];
  for (let i = 1; i <= RULES.baselineDays; i++) {
    const v = series.get(addDays(D, -i));
    if (v !== undefined) past.push(v);
  }
  if (past.length < RULES.minBaseline) return null;
  const usual = median(past);
  const sameDay = [7, 14, 21, 28].map((i) => series.get(addDays(D, -i))).filter((v) => v !== undefined);
  const weekday = sameDay.length >= 2 ? median(sameDay) : usual;
  const sorted = [...past].sort((a, b) => a - b);
  const recent = past.slice(0, 5); // already like this for days: no longer sudden
  const low = Math.min(usual, weekday);
  if (low >= min && value <= low * drop && value <= sorted[1] && recent.some((v) => v > usual * drop)) return { dir: 'drop', value, usual: weekday };
  const high = Math.max(usual, weekday);
  if (usual >= min && value >= high * rise && value >= sorted.at(-2) && recent.some((v) => v < usual * rise)) return { dir: 'rise', value, usual: weekday };
  return null;
}

/** One country far above its usual level? series has a value for every synced day (0 if none). */
export function countrySurge(series, D, min) {
  const value = series.get(D) || 0;
  if (value < min) return null;
  const past = [];
  for (let i = 1; i <= RULES.baselineDays; i++) {
    const v = series.get(addDays(D, -i));
    if (v !== undefined) past.push(v);
  }
  if (past.length < RULES.minBaseline) return null;
  const usual = past.reduce((a, b) => a + b, 0) / past.length;
  return value >= usual * RULES.countryRise && value > Math.max(...past) ? { value, usual } : null;
}

// ── Reading the sources ─────────────────────────────────────────────────────
/** Clarity days filled by an import of several days at once: not comparable with single days. */
async function clarityMixedDays(websiteId) {
  const rows = await prisma.clarityImportSnapshot.findMany({
    where: { websiteId, requestedNumOfDays: { gt: 1 }, preset: { not: { startsWith: 'CSV' } } },
    select: { windowStart: true, windowEnd: true },
  });
  return new Set(rows.filter((r) => r.windowStart && r.windowEnd).map((r) => new Date((r.windowStart.getTime() + r.windowEnd.getTime()) / 2).toISOString().slice(0, 10)));
}

/**
 * Daily totals per source. "ready" is the last day whose numbers are complete:
 * the newest days are often half filled, which would look like a drop.
 */
async function dailySources(websiteId, today) {
  const where = { websiteId, date: { gte: addDays(today, -(RULES.baselineDays + RULES.maxDataAgeDays + 1)), lt: today } };
  const [ga, gsc, bing, clarity, own, mixed] = await Promise.all([
    prisma.gA4DailyMetric.findMany({ where, select: { date: true, sessions: true, updatedAt: true } }),
    prisma.gSCDailyMetric.findMany({ where, select: { date: true, clicks: true, impressions: true, updatedAt: true } }),
    prisma.bingDailyMetric.findMany({ where, select: { date: true, clicks: true, impressions: true, updatedAt: true } }),
    prisma.clarityDailyMetric.findMany({ where, select: { date: true, sessions: true, scriptErrorCount: true, updatedAt: true } }),
    prisma.$queryRaw`SELECT date, COUNT(DISTINCT sessionId) AS visits FROM site_pageviews WHERE websiteId = ${websiteId} AND date >= ${where.date.gte} AND date < ${today} GROUP BY date`,
    clarityMixedDays(websiteId),
  ]);
  // Complete once the day was read again this many hours after it started
  const ready = (rows, hours) => rows.filter((r) => r.updatedAt.getTime() >= Date.parse(`${r.date}T00:00:00Z`) + hours * 3600000).map((r) => r.date).sort().at(-1);
  const map = (rows, key) => new Map(rows.map((r) => [r.date, Number(r[key])]));
  const last = (rows) => rows.map((r) => r.date).sort().at(-1);

  // Missive tracking is live, so a day without rows really had no visits
  const ownMap = map(own, 'visits');
  const first = [...ownMap.keys()].sort()[0];
  if (first) for (let d = first; d < today; d = addDays(d, 1)) if (!ownMap.has(d)) ownMap.set(d, 0);

  const clarityRows = clarity.filter((r) => !mixed.has(r.date));
  return [
    { source: 'Google Analytics', unit: 'sessions', visits: true, series: map(ga, 'sessions'), last: last(ga), ready: ready(ga, 36), min: 30 },
    { source: 'Missive tracking', unit: 'visits', visits: true, series: ownMap, last: first && addDays(today, -1), ready: first && addDays(today, -1), min: 20 },
    { source: 'Clarity', unit: 'sessions', visits: true, series: map(clarityRows, 'sessions'), last: last(clarityRows), ready: last(clarityRows), min: 30, errors: map(clarityRows, 'scriptErrorCount') },
    { source: 'Google Search', unit: 'clicks', series: map(gsc, 'clicks'), last: last(gsc), ready: ready(gsc, 72), min: 20 },
    { source: 'Google Search', unit: 'impressions', series: map(gsc, 'impressions'), last: last(gsc), ready: ready(gsc, 72), min: 300 },
    { source: 'Bing', unit: 'clicks', series: map(bing, 'clicks'), last: last(bing), ready: ready(bing, 48), min: 20 },
    { source: 'Bing', unit: 'impressions', series: map(bing, 'impressions'), last: last(bing), ready: ready(bing, 48), min: 300 },
  ];
}

// ── Traffic ─────────────────────────────────────────────────────────────────
const describe = (x) => `${x.source}: ${num(x.value)} ${x.unit} on ${x.date} (usually about ${num(x.usual)})`;

/** One alert for all sources that dropped, one for all that rose. */
export function trafficAlerts(websiteId, sources, today) {
  const oldest = addDays(today, -RULES.maxDataAgeDays);
  const found = { drop: [], rise: [] };
  for (const s of sources) {
    // A half-filled day can already prove a rise, but never a drop
    for (const [dir, date] of [['drop', s.ready], ['rise', s.last]]) {
      if (!date || date < oldest) continue;
      const hit = suddenChange(s.series, date, { min: s.min });
      if (hit?.dir === dir) found[dir].push({ ...s, ...hit, date });
    }
  }
  const out = [];
  for (const [dir, hits] of Object.entries(found)) {
    if (!hits.length) continue;
    const worst = Math.max(...hits.map((h) => (dir === 'drop' ? 1 - h.value / h.usual : h.value / h.usual)));
    const text = dir === 'drop' ? `Sudden traffic drop of up to ${Math.round(worst * 100)}%.` : `Sudden traffic rise, up to ${worst.toFixed(1)}× the usual level.`;
    // If other visit counters look normal that day, the counter may be at fault, not the traffic
    const visitHits = hits.filter((h) => h.visits);
    const normal = dir === 'drop' && visitHits.length && visitHits.length === hits.length
      ? sources.filter((s) => s.visits && !hits.some((h) => h.source === s.source) && visitHits.some((h) => s.ready >= h.date && s.series.has(h.date) && s.series.get(h.date) >= s.min && !suddenChange(s.series, h.date, { min: s.min })))
      : [];
    const hint = normal.length ? ` ${normal.map((s) => s.source).join(' and ')} looked normal, so check the tracking code first.` : '';
    out.push({ type: 'traffic', level: dir === 'drop' ? 2 : 3, group: `traffic-${dir}`, key: `traffic-${dir}:${websiteId}:${hits.map((h) => h.date).sort().at(-1)}`, text: `${text} ${hits.map(describe).join('; ')}.${hint}`, dates: hits.map((h) => h.date) });
  }
  return out;
}

// ── Countries ───────────────────────────────────────────────────────────────
const regionName = (() => {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  return (code) => names.of(code);
})();

async function countryAlerts(websiteId, today) {
  const from = addDays(today, -(RULES.baselineDays + RULES.maxDataAgeDays + 1));
  const oldest = addDays(today, -RULES.maxDataAgeDays);
  const where = { websiteId, date: { gte: from, lt: today } };
  const [ga, clarity, gsc, own, mixed] = await Promise.all([
    prisma.gA4CountryMetric.findMany({ where, select: { date: true, country: true, sessions: true } }),
    prisma.clarityCountryMetric.findMany({ where, select: { date: true, country: true, sessions: true } }),
    prisma.gSCCountryMetric.findMany({ where, select: { date: true, country: true, clicks: true } }),
    prisma.$queryRaw`SELECT date, country, COUNT(DISTINCT sessionId) AS sessions FROM site_pageviews WHERE websiteId = ${websiteId} AND date >= ${from} AND date < ${today} AND country IS NOT NULL GROUP BY date, country`,
    clarityMixedDays(websiteId),
  ]);
  const hits = new Map(); // country code → [hit]
  const scan = (source, unit, rows, key, min) => {
    const dates = [...new Set(rows.map((r) => r.date))].sort();
    const D = dates.at(-1);
    if (!D || D < oldest) return;
    const byCountry = new Map();
    for (const r of rows) {
      const code = toAlpha2(r.country);
      if (!code) continue;
      if (!byCountry.has(code)) byCountry.set(code, new Map(dates.map((d) => [d, 0])));
      byCountry.get(code).set(r.date, byCountry.get(code).get(r.date) + Number(r[key]));
    }
    for (const [code, series] of byCountry) {
      const hit = countrySurge(series, D, min);
      if (hit) hits.set(code, [...(hits.get(code) || []), { ...hit, source, unit, date: D }]);
    }
  };
  scan('Google Analytics', 'sessions', ga, 'sessions', RULES.countryMin);
  scan('Missive tracking', 'visits', own, 'sessions', RULES.countryMin);
  scan('Clarity', 'sessions', clarity.filter((r) => !mixed.has(r.date)), 'sessions', RULES.countryMin);
  scan('Google Search', 'clicks', gsc, 'clicks', RULES.countryMinClicks);
  return [...hits].map(([code, list]) => ({
    type: 'country',
    level: 3,
    group: `country-${code}`,
    key: `country-${code}:${websiteId}:${list.map((h) => h.date).sort().at(-1)}`,
    text: `Sudden traffic from ${regionName(code)}. ${list.map(describe).join('; ')}.`,
  }));
}

// ── Important pages ─────────────────────────────────────────────────────────
/** Daily visits per page (GA4, Missive tracking, Search Console), plus 28-day totals from every source. */
async function pageTraffic(website, today) {
  const websiteId = website.id;
  const host = siteHost(website.domain);
  const from = addDays(today, -(RULES.baselineDays + RULES.maxDataAgeDays + 1));
  const where = { websiteId, date: { gte: from, lt: today } };
  const [ga, gsc, clarity, bing, own] = await Promise.all([
    prisma.gA4LandingPageMetric.findMany({ where, select: { date: true, landingPage: true, sessions: true } }),
    prisma.gSCPageMetric.findMany({ where: { ...where, clicks: { gt: 0 } }, select: { date: true, page: true, clicks: true } }),
    prisma.clarityPageMetric.findMany({ where, select: { date: true, page: true, sessions: true } }),
    prisma.bingPageMetric.findMany({ where, select: { date: true, page: true, clicks: true } }),
    prisma.$queryRaw`SELECT date, path, COUNT(*) AS views, SUM(errors) AS errors FROM site_pageviews WHERE websiteId = ${websiteId} AND date >= ${from} AND date < ${today} GROUP BY date, path`,
  ]);
  const pages = new Map(); // key → { key, url, visits: {source: total}, series: {source: Map} }
  const add = (source, address, date, value) => {
    const p = pageKey(address, host);
    if (!p || !value) return;
    if (!pages.has(p.key)) pages.set(p.key, { ...p, visits: {}, series: {} });
    const row = pages.get(p.key);
    row.visits[source] = (row.visits[source] || 0) + value;
    const series = (row.series[source] ||= new Map());
    series.set(date, (series.get(date) || 0) + value);
  };
  for (const r of ga) add('Google Analytics', r.landingPage, r.date, r.sessions);
  for (const r of gsc) add('Google Search', r.page, r.date, r.clicks);
  for (const r of clarity) add('Clarity', r.page, r.date, r.sessions);
  for (const r of bing) add('Bing', r.page, r.date, r.clicks);
  for (const r of own) add('Missive tracking', r.path, r.date, Number(r.views));
  return { pages: [...pages.values()], own };
}

/** The pages with the most traffic. Each source counts by its share, so no single one decides. */
export function importantPages(pages, take = RULES.importantPages) {
  const totals = {};
  for (const p of pages) for (const [s, v] of Object.entries(p.visits)) totals[s] = (totals[s] || 0) + v;
  return pages
    .filter((p) => Math.max(...Object.values(p.visits)) >= RULES.importantMinVisits)
    .map((p) => ({ ...p, score: Object.entries(p.visits).reduce((t, [s, v]) => t + v / totals[s], 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, take);
}

const UNIT = { 'Google Analytics': 'sessions', 'Google Search': 'clicks', 'Missive tracking': 'views' };

function pageDropAlerts(websiteId, pages, sources, today) {
  const oldest = addDays(today, -RULES.maxDataAgeDays);
  const out = [];
  for (const p of pages) {
    const hits = [];
    for (const s of sources.filter((x) => UNIT[x.source] && x.unit !== 'impressions')) {
      if (!p.series[s.source] || !s.ready || s.ready < oldest) continue;
      // Days the source has data for, 0 where this page had none
      const series = new Map([...s.series.keys()].map((d) => [d, p.series[s.source].get(d) || 0]));
      const hit = suddenChange(series, s.ready, { min: RULES.pageMin, drop: RULES.pageDrop });
      if (hit?.dir === 'drop') hits.push({ ...hit, source: s.source, unit: UNIT[s.source], date: s.ready });
    }
    if (hits.length) out.push({ type: 'pages', level: 2, group: `page-drop-${p.id}`, key: `page-drop-${p.id}:${websiteId}:${hits[0].date}`, text: `Important page ${p.path} suddenly lost its traffic. ${hits.map(describe).join('; ')}.` });
  }
  return out;
}

/** A sudden flood of script errors usually means something on the page broke. */
export function errorAlerts(websiteId, sources, own, today) {
  const out = [];
  const D = addDays(today, -1);
  const byPath = new Map();
  for (const r of own) {
    if (!byPath.has(r.path)) byPath.set(r.path, []);
    byPath.get(r.path).push({ date: r.date, views: Number(r.views), errors: Number(r.errors) });
  }
  for (const [path, rows] of byPath) {
    const now = rows.find((r) => r.date === D);
    const past = rows.filter((r) => r.date < D);
    if (!now || past.length < RULES.minBaseline) continue;
    const usual = past.reduce((t, r) => t + r.errors, 0) / past.length;
    if (now.errors >= 10 && now.errors >= now.views * 0.2 && now.errors >= usual * 5) {
      out.push({ type: 'pages', level: 1, group: `errors-${path}`.slice(0, 150), key: `${`errors-${path}`.slice(0, 150)}:${websiteId}:${D}`, text: `${path} may be broken: ${num(now.errors)} script errors in ${num(now.views)} views on ${D} (Missive tracking; usually about ${num(usual)}).` });
    }
  }
  const clarity = sources.find((s) => s.errors);
  const date = clarity?.last;
  if (date && date >= addDays(today, -RULES.maxDataAgeDays)) {
    const past = [...clarity.errors].filter(([d]) => d < date).map(([, v]) => v);
    const now = clarity.errors.get(date);
    const usual = past.reduce((a, b) => a + b, 0) / (past.length || 1);
    if (past.length >= RULES.minBaseline && now >= 20 && now >= clarity.series.get(date) * 0.2 && now >= usual * 5) {
      out.push({ type: 'pages', level: 1, group: 'errors-clarity', key: `errors-clarity:${websiteId}:${date}`, text: `Something on the website may be broken: ${num(now)} script errors on ${date} (Clarity; usually about ${num(usual)}).` });
    }
  }
  return out;
}

/** All critical alerts for one website, most urgent first. dryRun: look only, remember nothing. */
export async function detectCriticalAlerts(website, types, today, { dryRun = false } = {}) {
  const sources = await dailySources(website.id, today);
  const found = [];
  const traffic = trafficAlerts(website.id, sources, today);
  if (types.includes('traffic')) found.push(...traffic);
  if (types.includes('country')) found.push(...(await countryAlerts(website.id, today)));
  if (types.includes('pages')) {
    const { pages, own } = await pageTraffic(website, today);
    const important = importantPages(pages);
    found.push(...(await checkPages(website, important, today, { dryRun })));
    // When the whole website dropped, every page did: one alert is enough
    if (!traffic.some((a) => a.group === 'traffic-drop')) found.push(...pageDropAlerts(website.id, important, sources, today));
    found.push(...errorAlerts(website.id, sources, own, today));
  }
  return found.map((a) => ({ ...a, websiteId: website.id, websiteName: website.name })).sort((a, b) => a.level - b.level);
}
