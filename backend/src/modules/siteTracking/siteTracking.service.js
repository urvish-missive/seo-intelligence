// backend/src/modules/siteTracking/siteTracking.service.js
// Own tracking for the dashboard: the website's key and install code, and
// every report worked out from the page views and interactions collected.

import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import prisma from '../../config/database.js';
import { env } from '../../config/environment.js';
import { BadRequestError, NotFoundError } from '../../middleware/errorHandler.js';
import { forgetTrackingKey, formSecret } from './collector.service.js';
import { wordpressPluginZip } from './wpPlugin.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const n = (v) => (v === null || v === undefined ? 0 : Number(v));
const nn = (v) => (v === null || v === undefined ? null : Number(v));
const round = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const pct = (a, b) => (b ? round((a / b) * 100) : 0);
const change = (cur, prev) => (cur === null || prev === null || !prev ? null : round(((cur - prev) / Math.abs(prev)) * 100));

/** Public address of this API, e.g. https://seoapi.missive.digital/api/v1 */
export function publicApiBase(req) {
  const fromEnv = String(env.PUBLIC_API_URL || '').replace(/\/+$/, '');
  if (fromEnv) return /\/api\/v1$/.test(fromEnv) ? fromEnv : `${fromEnv}/api/v1`;
  const proto = req.headers['x-forwarded-proto']?.split(',')[0] || req.protocol;
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${proto}://${host}/api/v1`;
}

async function website(workspaceId, websiteId) {
  const w = await prisma.website.findFirst({ where: { id: websiteId, workspaceId }, select: { id: true, name: true, domain: true, timezone: true } });
  if (!w) throw new NotFoundError('Website not found in this workspace.');
  return w;
}

async function keyRow(websiteId, create = true) {
  let rows = await prisma.$queryRaw`SELECT websiteId, siteKey, enabled, anyHost, createdAt, lastSeenAt FROM site_tracking_keys WHERE websiteId = ${websiteId}`;
  if (!rows.length && create) {
    const key = `ms_${crypto.randomBytes(15).toString('base64url')}`;
    await prisma.$executeRaw`INSERT IGNORE INTO site_tracking_keys (websiteId, siteKey) VALUES (${websiteId}, ${key})`;
    rows = await prisma.$queryRaw`SELECT websiteId, siteKey, enabled, anyHost, createdAt, lastSeenAt FROM site_tracking_keys WHERE websiteId = ${websiteId}`;
  }
  return rows[0] || null;
}

function localToday(timezone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}
const addDays = (s, d) => {
  const x = new Date(`${s}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + d);
  return x.toISOString().slice(0, 10);
};
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;

// Filters for the analytics page. Attribution and device values are stored on
// every page view of a visit, so filtering page views keeps whole visits.
const FILTER_COLUMNS = {
  channel: 'channel', source: 'source', medium: 'medium', campaign: 'campaign', referrer: 'refHost',
  country: 'country', region: 'region', city: 'city', device: 'device', browser: 'browser', os: 'os', language: 'language', screen: 'screen',
  contentType: 'contentType', contentGroup: 'contentGroup', author: 'author',
};
export const FILTER_KEYS = [...Object.keys(FILTER_COLUMNS), 'page', 'pageContains', 'landingPage', 'visitor'];

function cleanFilters(raw = {}) {
  const out = {};
  for (const k of FILTER_KEYS) {
    const v = raw[k];
    if (typeof v === 'string' && v.trim() && v.length <= 700) out[k] = v.trim();
  }
  if (out.visitor && !['new', 'returning'].includes(out.visitor)) delete out.visitor;
  return out;
}

/** SQL added to page-view queries (columns unqualified). */
function pageviewFilterSql(websiteId, f, alias = '') {
  const a = (col) => Prisma.raw(alias + col);
  const parts = [];
  for (const [k, col] of Object.entries(FILTER_COLUMNS)) {
    if (!f[k]) continue;
    parts.push(f[k] === '(none)' ? Prisma.sql`(${a(col)} IS NULL OR ${a(col)} = '')` : Prisma.sql`${a(col)} = ${f[k]}`);
  }
  if (f.page) parts.push(Prisma.sql`${a('path')} = ${f.page}`);
  if (f.pageContains) parts.push(Prisma.sql`${a('path')} LIKE ${'%' + f.pageContains.replace(/[\\%_]/g, (c) => '\\' + c) + '%'}`);
  if (f.visitor) parts.push(Prisma.sql`${a('newVisitor')} = ${f.visitor === 'new'}`);
  if (f.landingPage) {
    parts.push(Prisma.sql`${a('sessionId')} IN (SELECT sessionId FROM site_pageviews WHERE websiteId = ${websiteId} AND entry = true AND path = ${f.landingPage})`);
  }
  return parts.length ? Prisma.sql` AND ${Prisma.join(parts, ' AND ')}` : Prisma.empty;
}

const BUCKETS = {
  day: (col) => Prisma.raw(col),
  week: (col) => Prisma.raw(`DATE_FORMAT(DATE_SUB(STR_TO_DATE(${col}, '%Y-%m-%d'), INTERVAL WEEKDAY(STR_TO_DATE(${col}, '%Y-%m-%d')) DAY), '%Y-%m-%d')`),
  month: (col) => Prisma.raw(`CONCAT(LEFT(${col}, 7), '-01')`),
};
function bucketKeys(start, end, interval) {
  const keys = [];
  const first = new Date(`${start}T00:00:00Z`);
  if (interval === 'week') first.setUTCDate(first.getUTCDate() - ((first.getUTCDay() + 6) % 7));
  if (interval === 'month') first.setUTCDate(1);
  for (const d = first; d.toISOString().slice(0, 10) <= end; ) {
    keys.push(d.toISOString().slice(0, 10));
    if (interval === 'day') d.setUTCDate(d.getUTCDate() + 1);
    else if (interval === 'week') d.setUTCDate(d.getUTCDate() + 7);
    else d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return keys;
}

export const siteTrackingService = {
  async getSetup(workspaceId, websiteId, req) {
    const w = await website(workspaceId, websiteId);
    const k = await keyRow(websiteId);
    const api = publicApiBase(req);
    const scriptUrl = `${api}/t/m.js`;
    const today = localToday(w.timezone);
    const [counts] = await prisma.$queryRaw`
      SELECT COUNT(*) AS pageviews, COUNT(DISTINCT visitorId) AS visitors FROM site_pageviews WHERE websiteId = ${websiteId} AND date = ${today}`;
    const [total] = await prisma.$queryRaw`SELECT COUNT(*) AS pageviews, MIN(date) AS firstDate FROM site_pageviews WHERE websiteId = ${websiteId}`;
    return {
      website: w,
      siteKey: k.siteKey,
      enabled: !!k.enabled,
      anyHost: !!k.anyHost,
      lastSeenAt: k.lastSeenAt,
      installed: !!k.lastSeenAt,
      scriptUrl,
      snippet: `<script defer src="${scriptUrl}" data-key="${k.siteKey}"></script>`,
      today: { date: today, pageviews: n(counts.pageviews), visitors: n(counts.visitors) },
      totalPageviews: n(total.pageviews),
      firstDate: total.firstDate || null,
      localApi: /localhost|127\.0\.0\.1/.test(api),
    };
  },

  /** Own tracking status of every website in the workspace (for the Integrations table). */
  async listStatus(workspaceId) {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const rows = await prisma.$queryRaw`
      SELECT k.websiteId, k.enabled, k.lastSeenAt,
        (SELECT COUNT(*) FROM site_pageviews p WHERE p.websiteId = k.websiteId AND p.updatedAt >= ${since}) AS pageviews24h
      FROM site_tracking_keys k JOIN websites w ON w.id = k.websiteId
      WHERE w.workspaceId = ${workspaceId}`;
    return rows.map((r) => ({ websiteId: r.websiteId, enabled: !!r.enabled, lastSeenAt: r.lastSeenAt, pageviews24h: n(r.pageviews24h) }));
  },

  async updateSetup(workspaceId, websiteId, { enabled, anyHost, regenerate }) {
    await website(workspaceId, websiteId);
    const k = await keyRow(websiteId);
    if (typeof enabled === 'boolean') await prisma.$executeRaw`UPDATE site_tracking_keys SET enabled = ${enabled} WHERE websiteId = ${websiteId}`;
    if (typeof anyHost === 'boolean') await prisma.$executeRaw`UPDATE site_tracking_keys SET anyHost = ${anyHost} WHERE websiteId = ${websiteId}`;
    if (regenerate) {
      const key = `ms_${crypto.randomBytes(15).toString('base64url')}`;
      await prisma.$executeRaw`UPDATE site_tracking_keys SET siteKey = ${key} WHERE websiteId = ${websiteId}`;
    }
    forgetTrackingKey(k.siteKey);
    return { ok: true };
  },

  async pluginZip(workspaceId, websiteId, req) {
    const w = await website(workspaceId, websiteId);
    const k = await keyRow(websiteId);
    const api = publicApiBase(req);
    const buffer = wordpressPluginZip({ siteKey: k.siteKey, scriptUrl: `${api}/t/m.js`, siteName: w.name, formsUrl: `${api}/t/f`, formsSecret: formSecret(k.siteKey) });
    return { buffer, fileName: `missive-seo-tracking-${w.domain.replace(/[^a-z0-9.-]+/gi, '-')}.zip` };
  },

  /** Everything for the Own Tracking page, for a date range in the website's time zone. */
  async getReport(workspaceId, websiteId, { startDate, endDate, interval: wantInterval, filters: rawFilters } = {}) {
    const w = await website(workspaceId, websiteId);
    const today = localToday(w.timezone);
    const end = DATE_RE.test(endDate || '') ? endDate : today;
    const start = DATE_RE.test(startDate || '') ? startDate : addDays(end, -29);
    if (start > end) throw new BadRequestError('startDate must be on or before endDate.');
    const days = daysBetween(start, end);
    if (days > 800) throw new BadRequestError('Choose 800 days or fewer.');
    const prevEnd = addDays(start, -1);
    const prevStart = addDays(prevEnd, -(days - 1));

    const filters = cleanFilters(rawFilters);
    const fsql = pageviewFilterSql(websiteId, filters);
    const fsqlP = pageviewFilterSql(websiteId, filters, 'p.');
    const hasFilters = Object.keys(filters).length > 0;
    // Auto grouping goes by the days that have data, so a site tracked for a few
    // days shows daily bars even when a 90-day period is chosen.
    let autoDays = days;
    if (!['day', 'week', 'month'].includes(wantInterval)) {
      const [first] = await prisma.$queryRaw`
        SELECT DATE_FORMAT(MIN(date), '%Y-%m-%d') AS d FROM site_pageviews WHERE websiteId = ${websiteId} AND date BETWEEN ${start} AND ${end}`;
      if (first?.d && first.d > start) autoDays = daysBetween(first.d, end);
    }
    const interval = ['day', 'week', 'month'].includes(wantInterval) ? wantInterval : autoDays > 120 ? 'month' : autoDays > 45 ? 'week' : 'day';
    const base = (a, b) => Prisma.sql`websiteId = ${websiteId} AND date BETWEEN ${a} AND ${b}`;
    // Page views: date range + filters. Interactions: those from the matching visits (and page).
    const where = (a, b) => Prisma.sql`${base(a, b)}${fsql}`;
    const evWhere = (a, b) =>
      hasFilters
        ? Prisma.sql`${base(a, b)} AND sessionId IN (SELECT sessionId FROM site_pageviews WHERE ${where(a, b)})${filters.page || filters.pageContains ? pageviewFilterSql(websiteId, { page: filters.page, pageContains: filters.pageContains }) : Prisma.empty}`
        : base(a, b);
    const cur = where(start, end);
    const curEv = evWhere(start, end);

    const totals = async (filter, evFilter) => {
      const [pv] = await prisma.$queryRaw`
        SELECT COUNT(*) AS pageviews, COUNT(DISTINCT visitorId) AS visitors, COUNT(DISTINCT sessionId) AS sessions,
          COUNT(DISTINCT CASE WHEN newVisitor THEN visitorId END) AS newVisitors,
          SUM(engagedMs) AS engagedMs, AVG(maxScroll) AS avgScroll, SUM(clicks) AS clicks, SUM(rageClicks) AS rageClicks,
          SUM(deadClicks) AS deadClicks, SUM(errors) AS errors, SUM(outbound) AS outbound, SUM(forms) AS forms,
          SUM(downloads) AS downloads, SUM(contacts) AS contacts, SUM(quickExit) AS quickExits
        FROM site_pageviews WHERE ${filter}`;
      const [s] = await prisma.$queryRaw`
        SELECT COUNT(*) AS sessions, SUM(CASE WHEN pv = 1 AND eng < 10000 THEN 1 ELSE 0 END) AS bounces, AVG(eng) AS avgEngaged, AVG(dur) AS avgDuration
        FROM (SELECT sessionId, COUNT(*) AS pv, SUM(engagedMs) AS eng, TIMESTAMPDIFF(SECOND, MIN(ts), MAX(updatedAt)) AS dur
              FROM site_pageviews WHERE ${filter} GROUP BY sessionId) x`;
      const [e] = await prisma.$queryRaw`
        SELECT SUM(type = 'purchase') AS purchases, SUM(CASE WHEN type = 'purchase' THEN value ELSE 0 END) AS revenue,
               SUM(type = 'add_to_cart') AS addToCart, SUM(type IN ('lead','signup')) AS leads, SUM(type = 'search') AS searches,
               SUM(type = 'form') AS forms
        FROM site_events WHERE ${evFilter}`;
      const [cv] = await prisma.$queryRaw`
        SELECT COUNT(DISTINCT sessionId) AS converted FROM (
          SELECT sessionId FROM site_pageviews WHERE ${filter} AND (forms + contacts) > 0
          UNION SELECT sessionId FROM site_events WHERE ${evFilter} AND type IN ('purchase', 'lead', 'signup')
        ) x`;
      const sessions = n(s.sessions);
      // Forms: each sent submission once (browser and server reports merged)
      const keyActions = n(e.forms) + n(pv.contacts) + n(e.purchases) + n(e.leads);
      return {
        visitors: n(pv.visitors),
        newVisitors: n(pv.newVisitors),
        sessions,
        pageviews: n(pv.pageviews),
        pagesPerSession: sessions ? round(n(pv.pageviews) / sessions, 2) : null,
        avgEngagedSec: s.avgEngaged === null ? null : round(n(s.avgEngaged) / 1000, 0),
        avgDurationSec: s.avgDuration === null ? null : round(n(s.avgDuration), 0),
        bounceRate: sessions ? pct(n(s.bounces), sessions) : null,
        avgScroll: pv.avgScroll === null ? null : round(n(pv.avgScroll), 0),
        clicks: n(pv.clicks),
        rageClicks: n(pv.rageClicks),
        deadClicks: n(pv.deadClicks),
        quickExits: n(pv.quickExits),
        errors: n(pv.errors),
        outbound: n(pv.outbound),
        forms: n(e.forms),
        downloads: n(pv.downloads),
        contacts: n(pv.contacts),
        searches: n(e.searches),
        addToCart: n(e.addToCart),
        purchases: n(e.purchases),
        revenue: round(n(e.revenue), 2),
        leads: n(e.leads),
        keyActions,
        convertedSessions: n(cv.converted),
        conversionRate: sessions ? pct(n(cv.converted), sessions) : null,
      };
    };

    const group = async (column, { limit = 15, entryOnly = false } = {}) => {
      const col = Prisma.raw(column);
      const filter = entryOnly ? Prisma.sql`${cur} AND entry = true` : cur;
      const rows = await prisma.$queryRaw`
        SELECT ${col} AS name, COUNT(DISTINCT sessionId) AS sessions, COUNT(DISTINCT visitorId) AS visitors, COUNT(*) AS pageviews,
               AVG(engagedMs) AS avgEngagedMs, SUM(forms + contacts) AS actions
        FROM site_pageviews WHERE ${filter} AND ${col} IS NOT NULL AND ${col} <> ''
        GROUP BY ${col} ORDER BY sessions DESC LIMIT ${Prisma.raw(String(Number(limit) || 15))}`;
      return rows.map((r) => ({
        name: r.name,
        sessions: n(r.sessions),
        visitors: n(r.visitors),
        pageviews: n(r.pageviews),
        avgEngagedSec: round(n(r.avgEngagedMs) / 1000, 0),
        actions: n(r.actions),
      }));
    };

    const [current, previous] = await Promise.all([totals(cur, curEv), totals(where(prevStart, prevEnd), evWhere(prevStart, prevEnd))]);
    const compare = Object.fromEntries(Object.keys(current).map((k) => [k, change(current[k], previous[k])]));

    const daily = (
      await prisma.$queryRaw`
        SELECT date, COUNT(*) AS pageviews, COUNT(DISTINCT visitorId) AS visitors, COUNT(DISTINCT sessionId) AS sessions,
               SUM(forms + contacts) AS actions, AVG(engagedMs) AS avgEngagedMs
        FROM site_pageviews WHERE ${cur} GROUP BY date ORDER BY date`
    ).map((r) => ({ date: r.date, pageviews: n(r.pageviews), visitors: n(r.visitors), sessions: n(r.sessions), actions: n(r.actions), avgEngagedSec: round(n(r.avgEngagedMs) / 1000, 0) }));
    // Fill days without visits
    const byDate = new Map(daily.map((d) => [d.date, d]));
    const series = [];
    for (let d = start; d <= end; d = addDays(d, 1)) series.push(byDate.get(d) || { date: d, pageviews: 0, visitors: 0, sessions: 0, actions: 0, avgEngagedSec: 0 });

    const pages = (
      await prisma.$queryRaw`
        SELECT p.path, MAX(p.title) AS title, COUNT(*) AS pageviews, COUNT(DISTINCT p.visitorId) AS visitors, AVG(p.engagedMs) AS avgEngagedMs,
               AVG(p.maxScroll) AS avgScroll, SUM(p.entry) AS entries, SUM(p.forms + p.contacts) AS actions,
               SUM(p.rageClicks) AS rageClicks, SUM(p.deadClicks) AS deadClicks, SUM(p.errors) AS errors, SUM(p.quickExit) AS quickExits,
               SUM(CASE WHEN p.seq = l.maxSeq THEN 1 ELSE 0 END) AS exits,
               AVG(p.lcpMs) AS lcp, AVG(p.inpMs) AS inp, AVG(p.cls) AS cls
        FROM site_pageviews p
        JOIN (SELECT sessionId, MAX(seq) AS maxSeq FROM site_pageviews WHERE ${cur} GROUP BY sessionId) l ON l.sessionId = p.sessionId
        WHERE p.websiteId = ${websiteId} AND p.date BETWEEN ${start} AND ${end}${fsqlP}
        GROUP BY p.path ORDER BY pageviews DESC LIMIT 100`
    ).map((r) => ({
      path: r.path,
      title: r.title,
      pageviews: n(r.pageviews),
      visitors: n(r.visitors),
      avgEngagedSec: round(n(r.avgEngagedMs) / 1000, 0),
      avgScroll: round(n(r.avgScroll), 0),
      entries: n(r.entries),
      exits: n(r.exits),
      exitRate: pct(n(r.exits), n(r.pageviews)),
      actions: n(r.actions),
      rageClicks: n(r.rageClicks),
      deadClicks: n(r.deadClicks),
      errors: n(r.errors),
      quickExits: n(r.quickExits),
      lcpMs: round(nn(r.lcp), 0),
      inpMs: round(nn(r.inp), 0),
      cls: round(nn(r.cls), 3),
    }));

    const [channels, sources, campaigns, referrers, countries, devices, browsers, os, screens, languages, contentTypes, contentGroups, authors, entryPages] = await Promise.all([
      group('channel', { entryOnly: true }),
      group('source', { entryOnly: true, limit: 25 }),
      group('campaign', { entryOnly: true }),
      group('refHost', { entryOnly: true, limit: 25 }),
      group('country', { entryOnly: true, limit: 30 }),
      group('device', { entryOnly: true }),
      group('browser', { entryOnly: true }),
      group('os', { entryOnly: true }),
      group('screen', { entryOnly: true }),
      group('language', { entryOnly: true }),
      group('contentType'),
      group('contentGroup', { limit: 25 }),
      group('author'),
      group('path', { entryOnly: true, limit: 25 }),
    ]);

    // Cities (with region and country so same-named cities stay apart)
    const cities = (
      await prisma.$queryRaw`
        SELECT city AS name, MAX(region) AS region, MAX(country) AS country, COUNT(DISTINCT sessionId) AS sessions, COUNT(DISTINCT visitorId) AS visitors,
               COUNT(*) AS pageviews, AVG(engagedMs) AS avgEngagedMs, SUM(forms + contacts) AS actions
        FROM site_pageviews WHERE ${cur} AND entry = true AND city IS NOT NULL AND city <> ''
        GROUP BY city, country ORDER BY sessions DESC LIMIT 50`
    ).map((r) => ({ name: r.name, region: r.region, country: r.country, sessions: n(r.sessions), visitors: n(r.visitors), pageviews: n(r.pageviews), avgEngagedSec: round(n(r.avgEngagedMs) / 1000, 0), actions: n(r.actions) }));
    const regions = await group('region', { entryOnly: true, limit: 30 });

    // Visitors who came back
    const [ret] = await prisma.$queryRaw`
      SELECT COUNT(DISTINCT CASE WHEN newVisitor THEN sessionId END) AS newSessions, COUNT(DISTINCT CASE WHEN NOT newVisitor THEN sessionId END) AS returningSessions
      FROM site_pageviews WHERE ${cur} AND entry = true`;

    const exitPages = (
      await prisma.$queryRaw`
        SELECT p.path AS name, COUNT(*) AS exits
        FROM site_pageviews p JOIN (SELECT sessionId, MAX(seq) AS maxSeq FROM site_pageviews WHERE ${cur} GROUP BY sessionId) l
          ON l.sessionId = p.sessionId AND p.seq = l.maxSeq
        WHERE p.websiteId = ${websiteId} AND p.date BETWEEN ${start} AND ${end}${fsqlP}
        GROUP BY p.path ORDER BY exits DESC LIMIT 25`
    ).map((r) => ({ name: r.name, exits: n(r.exits) }));

    const heatmap = (
      await prisma.$queryRaw`SELECT weekday, hour, COUNT(*) AS pageviews FROM site_pageviews WHERE ${cur} GROUP BY weekday, hour`
    ).map((r) => ({ weekday: n(r.weekday), hour: n(r.hour), pageviews: n(r.pageviews) }));

    // Interactions: count per type and the most common labels
    // Form submissions: how each was confirmed, and attempts that didn't go through
    const [fs1] = await prisma.$queryRaw`
      SELECT SUM(type = 'form') AS total,
             SUM(type = 'form' AND confirmedBy IN ('server', 'both')) AS server,
             SUM(type = 'form' AND confirmedBy = 'both') AS bothConfirmed,
             SUM(type = 'form' AND confirmedBy = 'browser') AS browser,
             SUM(type = 'form' AND confirmedBy = 'submit') AS submitOnly,
             SUM(type = 'form' AND confirmedBy IS NULL) AS older,
             SUM(type = 'form' AND sessionId = '') AS unlinked,
             SUM(type = 'form_attempt') AS attempts
      FROM site_events WHERE ${curEv}`;
    const formRows = await prisma.$queryRaw`
      SELECT label AS name, COUNT(*) AS submissions,
             SUM(confirmedBy IN ('server', 'both')) AS server, SUM(confirmedBy = 'browser') AS browser,
             SUM(confirmedBy = 'submit') AS submitOnly, SUM(confirmedBy IS NULL) AS older,
             MAX(CASE WHEN confirmedBy IN ('server', 'both') THEN target END) AS plugin, COUNT(DISTINCT path) AS pages, MAX(ts) AS lastAt
      FROM site_events WHERE ${curEv} AND type = 'form' GROUP BY label ORDER BY submissions DESC LIMIT 50`;
    const formPages = await prisma.$queryRaw`
      SELECT path AS name, COUNT(*) AS submissions FROM site_events WHERE ${curEv} AND type = 'form' GROUP BY path ORDER BY submissions DESC LIMIT 20`;
    const formStats = {
      total: n(fs1.total),
      server: n(fs1.server),
      both: n(fs1.bothConfirmed),
      browser: n(fs1.browser),
      submitOnly: n(fs1.submitOnly),
      older: n(fs1.older),
      unlinked: n(fs1.unlinked),
      attempts: n(fs1.attempts),
      byForm: formRows.map((r) => ({
        name: r.name || 'form', submissions: n(r.submissions), server: n(r.server), browser: n(r.browser),
        submitOnly: n(r.submitOnly), older: n(r.older), plugin: r.plugin, pages: n(r.pages), lastAt: r.lastAt,
      })),
      byPage: formPages.map((r) => ({ name: r.name, submissions: n(r.submissions) })),
    };

    const eventTypes = (await prisma.$queryRaw`SELECT type, COUNT(*) AS count, SUM(value) AS value FROM site_events WHERE ${curEv} GROUP BY type`).map((r) => ({
      type: r.type,
      count: n(r.count),
      value: round(n(r.value), 2),
    }));
    const eventLabels = (
      await prisma.$queryRaw`
        SELECT type, label, COUNT(*) AS count, SUM(value) AS value, COUNT(DISTINCT sessionId) AS sessions, MAX(path) AS path, MAX(ts) AS lastAt
        FROM site_events WHERE ${curEv}
        GROUP BY type, label ORDER BY count DESC LIMIT 400`
    ).map((r) => ({ type: r.type, label: r.label, count: n(r.count), value: round(n(r.value), 2), sessions: n(r.sessions), path: r.path, lastAt: r.lastAt }));
    const eventsByType = {};
    for (const r of eventLabels) (eventsByType[r.type] = eventsByType[r.type] || []).length < 25 && eventsByType[r.type].push(r);

    // Page speed (Core Web Vitals; "good" thresholds from Google)
    const [vitals] = await prisma.$queryRaw`
      SELECT AVG(ttfbMs) AS ttfb, AVG(fcpMs) AS fcp, AVG(lcpMs) AS lcp, AVG(inpMs) AS inp, AVG(cls) AS cls, AVG(loadMs) AS loadMs,
        SUM(lcpMs IS NOT NULL) AS lcpN, SUM(lcpMs <= 2500) AS lcpGood,
        SUM(inpMs IS NOT NULL) AS inpN, SUM(inpMs <= 200) AS inpGood,
        SUM(cls IS NOT NULL) AS clsN, SUM(cls <= 0.1) AS clsGood
      FROM site_pageviews WHERE ${cur}`;
    const speed = {
      ttfbMs: round(nn(vitals.ttfb), 0),
      fcpMs: round(nn(vitals.fcp), 0),
      lcpMs: round(nn(vitals.lcp), 0),
      inpMs: round(nn(vitals.inp), 0),
      cls: round(nn(vitals.cls), 3),
      loadMs: round(nn(vitals.loadMs), 0),
      lcpGood: pct(n(vitals.lcpGood), n(vitals.lcpN)),
      inpGood: pct(n(vitals.inpGood), n(vitals.inpN)),
      clsGood: pct(n(vitals.clsGood), n(vitals.clsN)),
      samples: n(vitals.lcpN),
    };
    const slowPages = pages.filter((p) => p.lcpMs !== null).sort((a, b) => b.lcpMs - a.lcpMs).slice(0, 15);

    // Trend by day / week / month, with the previous period lined up bucket by bucket
    const trend = async (a, b) => {
      const bucket = BUCKETS[interval]('date');
      const rows = await prisma.$queryRaw`
        SELECT ${bucket} AS bucket, COUNT(*) AS pageviews, COUNT(DISTINCT visitorId) AS visitors, COUNT(DISTINCT sessionId) AS sessions,
               COUNT(DISTINCT CASE WHEN newVisitor THEN visitorId END) AS newVisitors, SUM(forms + contacts) AS actions,
               AVG(engagedMs) AS avgEngagedMs, AVG(maxScroll) AS avgScroll, SUM(rageClicks) AS rageClicks, SUM(errors) AS errors, SUM(quickExit) AS quickExits
        FROM site_pageviews WHERE ${where(a, b)} GROUP BY bucket`;
      const ev = await prisma.$queryRaw`
        SELECT ${bucket} AS bucket, SUM(type = 'purchase') AS purchases, SUM(CASE WHEN type = 'purchase' THEN value ELSE 0 END) AS revenue
        FROM site_events WHERE ${evWhere(a, b)} GROUP BY bucket`;
      const evBy = new Map(ev.map((r) => [r.bucket, r]));
      const by = new Map(rows.map((r) => [r.bucket, r]));
      return bucketKeys(a, b, interval).map((key) => {
        const r = by.get(key) || {};
        const e = evBy.get(key) || {};
        return {
          date: key,
          visitors: n(r.visitors), newVisitors: n(r.newVisitors), sessions: n(r.sessions), pageviews: n(r.pageviews), actions: n(r.actions),
          avgEngagedSec: round(n(r.avgEngagedMs) / 1000, 0), avgScroll: round(n(r.avgScroll), 0),
          rageClicks: n(r.rageClicks), errors: n(r.errors), quickExits: n(r.quickExits),
          purchases: n(e.purchases), revenue: round(n(e.revenue), 2),
        };
      });
    };
    const [trendCur, trendPrev] = await Promise.all([trend(start, end), trend(prevStart, prevEnd)]);

    // Visits by channel over time (stacked chart)
    const channelTrend = (
      await prisma.$queryRaw`
        SELECT ${BUCKETS[interval]('date')} AS bucket, channel, COUNT(DISTINCT sessionId) AS sessions
        FROM site_pageviews WHERE ${cur} AND entry = true GROUP BY bucket, channel`
    ).map((r) => ({ date: r.bucket, channel: r.channel || 'Direct', sessions: n(r.sessions) }));

    // "Dark traffic": Direct visits are split by where they landed. People
    // type or bookmark the home page; a Direct visit that starts on a deep page
    // (an article, a product) most likely came from a link shared in an app
    // that hides the referrer (Slack, DMs, Claude, Vimeo…).
    const HOME_RE = '^/([a-z]{2}([-_][a-z]{2})?/?)?(index\\.(php|html?))?([?#].*)?$';
    const darkRows = await prisma.$queryRaw`
      SELECT CASE WHEN path REGEXP ${HOME_RE} THEN 'typed' ELSE 'shared' END AS kind, COUNT(DISTINCT sessionId) AS sessions, SUM(forms + contacts) AS actions
      FROM site_pageviews WHERE ${cur} AND entry = true AND channel = 'Direct' GROUP BY kind`;
    const darkPages = await prisma.$queryRaw`
      SELECT path AS name, COUNT(DISTINCT sessionId) AS sessions, COUNT(DISTINCT visitorId) AS visitors, AVG(engagedMs) AS avgEngagedMs, SUM(forms + contacts) AS actions
      FROM site_pageviews WHERE ${cur} AND entry = true AND channel = 'Direct' AND NOT (path REGEXP ${HOME_RE})
      GROUP BY path ORDER BY sessions DESC LIMIT 25`;
    const appRows = await prisma.$queryRaw`
      SELECT source AS name, COUNT(DISTINCT sessionId) AS sessions, COUNT(DISTINCT visitorId) AS visitors, AVG(engagedMs) AS avgEngagedMs, SUM(forms + contacts) AS actions
      FROM site_pageviews WHERE ${cur} AND entry = true AND source LIKE '%(app)' GROUP BY source ORDER BY sessions DESC`;
    const darkBy = Object.fromEntries(darkRows.map((r) => [r.kind, { sessions: n(r.sessions), actions: n(r.actions) }]));
    const sessionRow = (r) => ({ name: r.name, sessions: n(r.sessions), visitors: n(r.visitors), avgEngagedSec: round(n(r.avgEngagedMs) / 1000, 0), actions: n(r.actions) });
    const typed = darkBy.typed?.sessions || 0;
    const shared = darkBy.shared?.sessions || 0;
    const appSessions = appRows.reduce((a, r) => a + n(r.sessions), 0);
    const dark = {
      directSessions: typed + shared,
      typed,
      likelyShared: shared,
      likelySharedActions: darkBy.shared?.actions || 0,
      likelySharedShare: current.sessions ? pct(shared, current.sessions) : 0,
      recoveredFromApps: appSessions,
      recoveredShare: current.sessions ? pct(appSessions, current.sessions) : 0,
      pages: darkPages.map(sessionRow),
      apps: appRows.map(sessionRow),
    };

    // Distributions
    const [dist] = await prisma.$queryRaw`
      SELECT SUM(maxScroll < 25) AS s0, SUM(maxScroll >= 25 AND maxScroll < 50) AS s25, SUM(maxScroll >= 50 AND maxScroll < 75) AS s50,
             SUM(maxScroll >= 75 AND maxScroll < 90) AS s75, SUM(maxScroll >= 90) AS s90,
             SUM(engagedMs < 10000) AS e0, SUM(engagedMs >= 10000 AND engagedMs < 30000) AS e10, SUM(engagedMs >= 30000 AND engagedMs < 60000) AS e30,
             SUM(engagedMs >= 60000 AND engagedMs < 180000) AS e60, SUM(engagedMs >= 180000) AS e180
      FROM site_pageviews WHERE ${cur}`;
    const depthRows = await prisma.$queryRaw`
      SELECT LEAST(pv, 6) AS depth, COUNT(*) AS sessions FROM (SELECT sessionId, COUNT(*) AS pv FROM site_pageviews WHERE ${cur} GROUP BY sessionId) x GROUP BY depth`;
    const depthBy = new Map(depthRows.map((r) => [n(r.depth), n(r.sessions)]));
    const distributions = {
      scroll: [['0–24%', dist.s0], ['25–49%', dist.s25], ['50–74%', dist.s50], ['75–89%', dist.s75], ['90–100%', dist.s90]].map(([name, v]) => ({ name, pageviews: n(v) })),
      engagedTime: [['< 10 s', dist.e0], ['10–30 s', dist.e10], ['30–60 s', dist.e30], ['1–3 min', dist.e60], ['3 min +', dist.e180]].map(([name, v]) => ({ name, pageviews: n(v) })),
      sessionDepth: [1, 2, 3, 4, 5, 6].map((d) => ({ name: d === 6 ? '6+ pages' : `${d} page${d > 1 ? 's' : ''}`, sessions: depthBy.get(d) || 0 })),
    };

    return {
      website: w,
      filters,
      interval,
      trend: trendCur,
      trendPrevious: trendPrev,
      channelTrend,
      distributions,
      dark,
      range: { startDate: start, endDate: end, days, previous: { startDate: prevStart, endDate: prevEnd } },
      totals: current,
      previous,
      compare,
      daily: series,
      pages,
      entryPages,
      exitPages,
      channels,
      sources,
      campaigns,
      referrers,
      countries,
      cities,
      regions,
      devices,
      browsers,
      os,
      screens,
      languages,
      contentTypes,
      contentGroups,
      authors,
      visitorTypes: [
        { name: 'New', sessions: n(ret.newSessions) },
        { name: 'Returning', sessions: n(ret.returningSessions) },
      ],
      heatmap,
      eventTypes,
      eventsByType,
      formStats,
      speed,
      slowPages,
    };
  },

  /** Values to offer in each filter (top values in the range, not filtered). */
  async getFilterOptions(workspaceId, websiteId, { startDate, endDate } = {}) {
    const w = await website(workspaceId, websiteId);
    const end = DATE_RE.test(endDate || '') ? endDate : localToday(w.timezone);
    const start = DATE_RE.test(startDate || '') ? startDate : addDays(end, -29);
    const range = Prisma.sql`websiteId = ${websiteId} AND date BETWEEN ${start} AND ${end}`;
    const out = {};
    await Promise.all(
      Object.entries(FILTER_COLUMNS).map(async ([key, col]) => {
        const c = Prisma.raw(col);
        const rows = await prisma.$queryRaw`
          SELECT ${c} AS value, COUNT(DISTINCT sessionId) AS sessions FROM site_pageviews
          WHERE ${range} AND ${c} IS NOT NULL AND ${c} <> '' GROUP BY ${c} ORDER BY sessions DESC LIMIT 60`;
        out[key] = rows.map((r) => ({ value: r.value, sessions: n(r.sessions) }));
      })
    );
    const pages = await prisma.$queryRaw`
      SELECT path AS value, COUNT(*) AS views, SUM(entry) AS entries FROM site_pageviews WHERE ${range} GROUP BY path ORDER BY views DESC LIMIT 200`;
    out.page = pages.map((r) => ({ value: r.value, sessions: n(r.views) }));
    out.landingPage = pages.filter((r) => n(r.entries) > 0).sort((a, b) => n(b.entries) - n(a.entries)).map((r) => ({ value: r.value, sessions: n(r.entries) }));
    return out;
  },

  /** Who is on the site right now (last 5 minutes). */
  async getLive(workspaceId, websiteId) {
    await website(workspaceId, websiteId);
    const since = new Date(Date.now() - 5 * 60 * 1000);
    const [c] = await prisma.$queryRaw`
      SELECT COUNT(DISTINCT visitorId) AS visitors, COUNT(*) AS pageviews FROM site_pageviews WHERE websiteId = ${websiteId} AND updatedAt >= ${since}`;
    const pages = await prisma.$queryRaw`
      SELECT path AS name, COUNT(DISTINCT visitorId) AS visitors FROM site_pageviews
      WHERE websiteId = ${websiteId} AND updatedAt >= ${since} GROUP BY path ORDER BY visitors DESC LIMIT 10`;
    const countries = await prisma.$queryRaw`
      SELECT country AS name, COUNT(DISTINCT visitorId) AS visitors FROM site_pageviews
      WHERE websiteId = ${websiteId} AND updatedAt >= ${since} GROUP BY country ORDER BY visitors DESC LIMIT 10`;
    const liveCities = await prisma.$queryRaw`
      SELECT city AS name, MAX(country) AS country, COUNT(DISTINCT visitorId) AS visitors FROM site_pageviews
      WHERE websiteId = ${websiteId} AND updatedAt >= ${since} AND city IS NOT NULL GROUP BY city ORDER BY visitors DESC LIMIT 10`;
    const recent = await prisma.$queryRaw`
      SELECT path, title, ts, updatedAt, channel, source, country, city, region, device, browser, engagedMs, maxScroll, entry
      FROM site_pageviews WHERE websiteId = ${websiteId} ORDER BY ts DESC LIMIT 25`;
    const events = await prisma.$queryRaw`
      SELECT type, label, path, ts FROM site_events WHERE websiteId = ${websiteId} ORDER BY ts DESC LIMIT 25`;
    return {
      activeVisitors: n(c.visitors),
      activePageviews: n(c.pageviews),
      pages: pages.map((p) => ({ name: p.name, visitors: n(p.visitors) })),
      countries: countries.map((c) => ({ name: c.name, visitors: n(c.visitors) })),
      cities: liveCities.map((c) => ({ name: c.name, country: c.country, visitors: n(c.visitors) })),
      recent: recent.map((r) => ({ ...r, engagedSec: Math.round(n(r.engagedMs) / 1000), maxScroll: n(r.maxScroll), entry: !!r.entry })),
      events,
    };
  },
};
