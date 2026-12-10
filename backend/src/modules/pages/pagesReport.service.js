// backend/src/modules/pages/pagesReport.service.js
// "Selected Pages": Search Console + GA4 numbers for chosen pages of one website only.

import prisma from '../../config/database.js';
import { BadRequestError, NotFoundError } from '../../middleware/errorHandler.js';
import { urlKey } from '../tracker/tracker.service.js';

const MAX_PAGES = 50;
const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s) => new Date(`${s}T00:00:00Z`);
const addDays = (s, n) => {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
};
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const round = (v, n = 2) => (v === null || v === undefined ? null : Math.round(v * 10 ** n) / 10 ** n);

/** Every spelling Search Console might use for a page (http/https, www, trailing slash). */
function urlVariants(u) {
  try {
    const x = new URL(u);
    const host = x.hostname.replace(/^www\./i, '');
    const path = x.pathname.replace(/\/+$/, '');
    const out = [];
    for (const proto of ['https:', 'http:']) for (const h of [host, `www.${host}`]) for (const p of [path || '/', `${path}/`]) out.push(`${proto}//${h}${p}`);
    return [...new Set(out)];
  } catch {
    return [u];
  }
}
function pathVariants(u) {
  let path;
  try {
    path = new URL(u).pathname;
  } catch {
    path = String(u);
  }
  const base = path.replace(/\/+$/, '') || '/';
  return [...new Set([base, `${base}/`, base === '/' ? '/' : base])];
}
const pathKey = (p) => (String(p || '/').split(/[?#]/)[0].replace(/\/+$/, '') || '/').toLowerCase();

function cleanUrls(urls) {
  const list = [...new Set((Array.isArray(urls) ? urls : []).map((u) => String(u).trim()).filter((u) => /^https?:\/\/\S+$/i.test(u)))];
  if (list.length > MAX_PAGES) throw new BadRequestError(`Choose up to ${MAX_PAGES} pages.`);
  return list;
}

async function loadWebsite(workspaceId, websiteId) {
  const website = await prisma.website.findFirst({ where: { id: websiteId, workspaceId }, select: { id: true, name: true, domain: true } });
  if (!website) throw new NotFoundError('Website');
  return website;
}

/** Numbers for the pages over [from, to], per page and per day. */
async function collect(websiteId, urls, from, to) {
  const gscVariants = urls.flatMap(urlVariants);
  const gaPaths = [...new Set(urls.flatMap(pathVariants))];
  const [gsc, ga] = await Promise.all([
    prisma.gSCPageMetric.findMany({
      where: { websiteId, date: { gte: from, lte: to }, page: { in: gscVariants } },
      select: { date: true, page: true, clicks: true, impressions: true, avgPosition: true },
    }),
    prisma.gA4LandingPageMetric.findMany({
      where: { websiteId, date: { gte: from, lte: to }, landingPage: { in: gaPaths } },
      select: { date: true, landingPage: true, sessions: true, users: true, conversions: true, engagedSessions: true },
    }),
  ]);
  const byKey = new Map(urls.map((u) => [urlKey(u), u]));
  const byPath = new Map(urls.map((u) => [pathKey(pathVariants(u)[0]), u]));
  const per = new Map(urls.map((u) => [u, { clicks: 0, impressions: 0, posW: 0, sessions: 0, users: 0, conversions: 0, engaged: 0 }]));
  const days = new Map();
  const day = (d) => {
    if (!days.has(d)) days.set(d, { date: d, clicks: 0, impressions: 0, sessions: 0 });
    return days.get(d);
  };
  for (const r of gsc) {
    const u = byKey.get(urlKey(r.page));
    if (!u) continue;
    const p = per.get(u);
    p.clicks += r.clicks;
    p.impressions += r.impressions;
    p.posW += r.avgPosition * r.impressions;
    const d = day(r.date);
    d.clicks += r.clicks;
    d.impressions += r.impressions;
  }
  for (const r of ga) {
    const u = byPath.get(pathKey(r.landingPage));
    if (!u) continue;
    const p = per.get(u);
    p.sessions += r.sessions;
    p.users += r.users;
    p.conversions += r.conversions;
    p.engaged += r.engagedSessions;
    day(r.date).sessions += r.sessions;
  }
  return { per, days, hasGsc: gsc.length > 0, hasGa: ga.length > 0 };
}

function summarise(p) {
  return {
    clicks: p.clicks,
    impressions: p.impressions,
    ctr: p.impressions ? round((p.clicks / p.impressions) * 100) : null,
    position: p.impressions ? round(p.posW / p.impressions, 1) : null,
    sessions: p.sessions,
    users: p.users,
    conversions: p.conversions,
    engagementRate: p.sessions ? round((p.engaged / p.sessions) * 100, 1) : null,
  };
}
function total(per) {
  const t = { clicks: 0, impressions: 0, posW: 0, sessions: 0, users: 0, conversions: 0, engaged: 0 };
  for (const p of per.values()) for (const k of Object.keys(t)) t[k] += p[k];
  return summarise(t);
}

export const pagesReportService = {
  /** Pages to choose from: the member's own pages, or the site's busiest Search Console pages. */
  async listPages(workspaceId, websiteId, { onlyUrls = null, search = '' } = {}) {
    const website = await loadWebsite(workspaceId, websiteId);
    if (onlyUrls) return { website, limited: true, pages: onlyUrls.map((url) => ({ url, clicks: null })) };
    const since = addDays(fmt(new Date()), -90);
    const rows = await prisma.gSCPageMetric.groupBy({
      by: ['page'],
      where: { websiteId, date: { gte: since }, ...(search ? { page: { contains: String(search).slice(0, 200) } } : {}) },
      _sum: { clicks: true, impressions: true },
      orderBy: { _sum: { clicks: 'desc' } },
      take: 500,
    });
    const seen = new Set();
    const pages = [];
    for (const r of rows) {
      const k = urlKey(r.page);
      if (seen.has(k)) continue;
      seen.add(k);
      pages.push({ url: r.page, clicks: r._sum.clicks || 0, impressions: r._sum.impressions || 0 });
    }
    return { website, limited: false, pages };
  },

  async report(workspaceId, websiteId, { urls, startDate, endDate, onlyUrls = null }) {
    const website = await loadWebsite(workspaceId, websiteId);
    let list = cleanUrls(urls);
    if (onlyUrls) {
      const allowed = new Set(onlyUrls.map(urlKey));
      list = list.length ? list.filter((u) => allowed.has(urlKey(u))) : onlyUrls.slice(0, MAX_PAGES);
    }
    if (!list.length) throw new BadRequestError('Choose at least one page.');
    const to = isDate(endDate) ? endDate : addDays(fmt(new Date()), -1);
    const from = isDate(startDate) ? startDate : addDays(to, -27);
    if (from > to) throw new BadRequestError('Start date must be before end date.');
    const len = Math.round((parse(to) - parse(from)) / 86400000) + 1;
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(prevTo, -(len - 1));

    const [cur, prev] = await Promise.all([collect(website.id, list, from, to), collect(website.id, list, prevFrom, prevTo)]);
    const daily = [];
    for (let d = from; d <= to; d = addDays(d, 1)) daily.push(cur.days.get(d) || { date: d, clicks: 0, impressions: 0, sessions: 0 });

    return {
      website,
      range: { startDate: from, endDate: to },
      previousRange: { startDate: prevFrom, endDate: prevTo },
      hasGsc: cur.hasGsc || prev.hasGsc,
      hasGa: cur.hasGa || prev.hasGa,
      totals: total(cur.per),
      previousTotals: total(prev.per),
      daily,
      pages: list.map((url) => ({ url, ...summarise(cur.per.get(url)), previous: summarise(prev.per.get(url)) })),
    };
  },
};
