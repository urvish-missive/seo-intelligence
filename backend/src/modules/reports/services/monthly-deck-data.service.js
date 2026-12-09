// backend/src/modules/reports/services/monthly-deck-data.service.js
// Data for the "Monthly Performance Report" (slide-style PDF): this month vs
// the previous month on every page, plus 6-month trends.
//
// Everything comes from the website's own data:
//   Search Console  stored daily / page / query / country rows
//   GA4             live Data API (channels, sources, AI tools, landing pages)
//   Bing, Clarity, GSC AI (uploaded export)  stored rows, when present
// Sections whose source isn't connected are marked unavailable, never guessed.
// "Work done", "Marketing", "Social media" and "Plan" are typed in by the user.

import prisma from '../../../config/database.js';
import logger from '../../../utils/logger.js';
import { insightsService } from '../../analytics/insights.service.js';
import { monthlyChartService, TRAFFIC_FILTERS } from '../../analytics/monthlyChart.service.js';
import { queryRowsByMonth } from '../../analytics/gscQueryRollup.js';
import { brandTermsFor, brandMatcher } from '../../analytics/brandQuery.js';
import { countryName } from '../../../utils/countries.js';
import GoogleClientFactory from '../../integrations/google/googleClient.factory.js';

const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const round = (v, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const pct = (cur, prev) => (prev ? round(((cur - prev) / prev) * 100, 1) : cur ? null : 0);
const sum = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);

/** Whole calendar months? (starts on the 1st, ends on a month's last day). Returns the month count or 0. */
function wholeMonths(start, end) {
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  const lastDay = new Date(e.getFullYear(), e.getMonth() + 1, 0).getDate();
  if (s.getDate() !== 1 || e.getDate() !== lastDay) return 0;
  return (e.getFullYear() - s.getFullYear()) * 12 + (e.getMonth() - s.getMonth()) + 1;
}

/** "November 2026", "June – November 2026", "Dec 2025 – May 2026", or "1 Dec – 3 Dec 2026". */
function periodLabel(start, end) {
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  const months = wholeMonths(start, end);
  if (months === 1) return `${M[s.getMonth()]} ${s.getFullYear()}`;
  if (months > 1) {
    return s.getFullYear() === e.getFullYear()
      ? `${M[s.getMonth()]} – ${M[e.getMonth()]} ${e.getFullYear()}`
      : `${M[s.getMonth()].slice(0, 3)} ${s.getFullYear()} – ${M[e.getMonth()].slice(0, 3)} ${e.getFullYear()}`;
  }
  const short = (d) => `${d.getDate()} ${M[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;
  return `${short(s)} – ${short(e)}`;
}

/** Short label for table headers and "last period: x": "Nov 26", "Jun–Nov 26", "Dec 25–May 26", "1–3 Dec". */
function shortLabel(start, end) {
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  const mon = (d) => M[d.getMonth()].slice(0, 3);
  const yy = (d) => String(d.getFullYear()).slice(2);
  const months = wholeMonths(start, end);
  if (months === 1) return `${mon(s)} ${yy(s)}`;
  if (months > 1) return s.getFullYear() === e.getFullYear() ? `${mon(s)}–${mon(e)} ${yy(e)}` : `${mon(s)} ${yy(s)}–${mon(e)} ${yy(e)}`;
  return s.getMonth() === e.getMonth() ? `${s.getDate()}–${e.getDate()} ${mon(e)}` : `${s.getDate()} ${mon(s)}–${e.getDate()} ${mon(e)}`;
}

/**
 * Previous period: for whole calendar months, the same number of whole months
 * just before (Nov → Oct; Jun–Nov → Dec–May); otherwise the same number of
 * days just before.
 */
function previousPeriod(start, end) {
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  const months = wholeMonths(start, end);
  if (months) {
    const ps = new Date(s.getFullYear(), s.getMonth() - months, 1);
    const pe = new Date(s.getFullYear(), s.getMonth(), 0);
    return { start: ymd(ps), end: ymd(pe) };
  }
  const days = Math.round((e - s) / 86400000) + 1;
  const pe = new Date(s);
  pe.setDate(pe.getDate() - 1);
  const ps = new Date(pe);
  ps.setDate(ps.getDate() - (days - 1));
  return { start: ymd(ps), end: ymd(pe) };
}

/** The 6 months ending with the report's month. */
function sixMonths(end) {
  const e = new Date(`${end}T00:00:00`);
  const start = new Date(e.getFullYear(), e.getMonth() - 5, 1);
  return { start: ymd(start), end };
}

const settle = (p) => p.then((v) => ({ ok: true, v })).catch((e) => ({ ok: false, e }));
const lines = (v) =>
  (Array.isArray(v) ? v : String(v || '').split(/\r?\n/))
    .map((x) => String(x).replace(/^[-•*\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, 30);

/**
 * Search Console rows straight from Google for one dimension (page / country),
 * so both months are complete even if the stored tables started later.
 * Returns [{ k, clicks, impressions, posw }] or null when not possible.
 */
async function gscLive(websiteId, range, dimension) {
  const conn = await prisma.integrationConnection.findFirst({
    where: { websiteId, integrationType: 'GSC', selectedProperty: { not: null } },
    include: { googleAccount: true },
  });
  if (!conn?.googleAccount || conn.googleAccount.status !== 'CONNECTED') return null;
  const auth = await GoogleClientFactory.getAuthenticatedClient(conn.googleAccount);
  const res = await auth.request({
    url: `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(conn.selectedProperty)}/searchAnalytics/query`,
    method: 'POST',
    data: { startDate: range.start, endDate: range.end, dimensions: [dimension], rowLimit: 1000, dataState: 'final' },
    timeout: 30000,
  });
  return (res.data?.rows || []).map((r) => ({ k: r.keys[0], clicks: r.clicks, impressions: r.impressions, posw: r.position * r.impressions }));
}

export class MonthlyDeckDataService {
  async build({ workspaceId, websiteId, periodStart, periodEnd, comparisonStart, comparisonEnd, configuration = {} }) {
    const website = await prisma.website.findFirst({
      where: { id: websiteId, workspaceId },
      include: { client: { select: { name: true } }, integrations: { select: { integrationType: true, status: true } } },
    });
    if (!website) throw new Error('Website not found in this workspace.');
    const branding = (await prisma.reportBranding.findUnique({ where: { workspaceId } })) || {
      agencyName: 'Missive Digital',
      brandPrimaryColor: '#4f46e5',
      brandSecondaryColor: '#0f172a',
      website: null,
      contactEmail: null,
      footerText: null,
    };

    const cur = { start: periodStart, end: periodEnd };
    const prev = comparisonStart && comparisonEnd ? { start: comparisonStart, end: comparisonEnd } : previousPeriod(periodStart, periodEnd);
    const trend = sixMonths(periodEnd);
    const live = (type) => website.integrations.some((i) => i.integrationType === type && ['CONNECTED', 'SYNCING'].includes(i.status));

    const [gsc, ga4, bing, gscAi, clarity] = await Promise.all([
      this.gsc(website, cur, prev, trend).catch((e) => ({ available: false, error: e.message })),
      this.ga4(workspaceId, website.id, cur, prev, trend).catch((e) => ({ available: false, error: e.message })),
      this.simpleDaily('bingDailyMetric', website.id, cur, prev, ['clicks', 'impressions']),
      this.simpleDaily('gSCAiDailyMetric', website.id, cur, prev, ['clicks', 'impressions']),
      this.simpleDaily('clarityDailyMetric', website.id, cur, prev, ['sessions', 'distinctUsers', 'rageClickCount', 'deadClickCount']),
    ]);

    const manual = configuration.manual || {};
    const data = {
      meta: {
        websiteName: website.name,
        domain: website.domain,
        clientName: website.client?.name || null,
        periodStart: cur.start,
        periodEnd: cur.end,
        prevStart: prev.start,
        prevEnd: prev.end,
        periodLabel: periodLabel(cur.start, cur.end),
        prevLabel: periodLabel(prev.start, prev.end),
        shortLabel: shortLabel(cur.start, cur.end),
        prevShortLabel: shortLabel(prev.start, prev.end),
        generatedAt: new Date().toISOString(),
        connected: { gsc: live('GSC'), ga4: live('GA4'), bing: live('BING'), clarity: live('CLARITY') },
      },
      branding,
      gsc,
      ga4,
      bing: bing.cur.days ? { available: true, ...bing } : { available: false },
      gscAi: gscAi.cur.days ? { available: true, ...gscAi } : { available: false },
      clarity: clarity.cur.days ? { available: true, ...clarity } : { available: false },
      manual: {
        workDone: lines(manual.workDone),
        marketing: lines(manual.marketing),
        social: lines(manual.social),
        plan: lines(manual.plan),
        notes: lines(manual.notes),
      },
    };
    data.highlights = this.highlights(data);
    return data;
  }

  // ─── Search Console (stored) ─────────────────────────────────────────────

  async gsc(website, cur, prev, trend) {
    const id = website.id;
    const between = (r) => ({ websiteId: id, date: { gte: r.start, lte: r.end } });
    const [dailyCur, dailyPrev, trendRows] = await Promise.all([
      prisma.gSCDailyMetric.findMany({ where: between(cur), select: { date: true, clicks: true, impressions: true, avgPosition: true }, orderBy: { date: 'asc' } }),
      prisma.gSCDailyMetric.findMany({ where: between(prev), select: { clicks: true, impressions: true, avgPosition: true } }),
      prisma.gSCDailyMetric.findMany({ where: between(trend), select: { date: true, clicks: true, impressions: true } }),
    ]);
    if (!dailyCur.length && !dailyPrev.length) return { available: false };
    const totals = (rows) => {
      const clicks = sum(rows, 'clicks');
      const impressions = sum(rows, 'impressions');
      const posW = rows.reduce((a, r) => a + r.avgPosition * r.impressions, 0);
      return { clicks, impressions, ctr: impressions ? round((clicks / impressions) * 100, 2) : null, position: impressions ? round(posW / impressions, 1) : null };
    };

    // Top pages (with last month's clicks for the same page)
    const pageAgg = async (r) =>
      prisma.$queryRaw`SELECT page AS k, SUM(clicks) AS clicks, SUM(impressions) AS impressions, SUM(avgPosition * impressions) AS posw
                       FROM gsc_page_metrics WHERE websiteId = ${id} AND date BETWEEN ${r.start} AND ${r.end} GROUP BY page`;
    // Live from Google first (complete for both months); stored rows if that fails
    const both = async (dim, stored) => {
      try {
        const [a, b] = await Promise.all([gscLive(id, cur, dim), gscLive(id, prev, dim)]);
        if (a && b) return [a, b, 'live'];
      } catch (err) {
        logger.warn(`Monthly report: live Search Console ${dim} data failed, using stored rows: ${err.message}`);
      }
      const [a, b] = await Promise.all([stored(cur), stored(prev)]);
      return [a, b, 'stored'];
    };
    const [pagesCur, pagesPrev, pagesSource] = await both('page', pageAgg);
    const prevPage = new Map(pagesPrev.map((p) => [p.k, Number(p.clicks)]));
    const topPages = pagesCur
      .map((p) => {
        const clicks = Number(p.clicks);
        const impressions = Number(p.impressions);
        return {
          page: p.k,
          clicks,
          impressions,
          ctr: impressions ? round((clicks / impressions) * 100, 2) : null,
          position: impressions ? round(Number(p.posw) / impressions, 1) : null,
          prevClicks: prevPage.get(p.k) ?? 0,
        };
      })
      .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
      .slice(0, 10);

    // Top queries + branded split
    const match = brandMatcher(brandTermsFor(website).terms);
    const groupQueries = (rows) => {
      const map = new Map();
      for (const r of rows) {
        const q = String(r.query || '').trim().toLowerCase();
        if (!q) continue;
        const e = map.get(q) || { clicks: 0, impressions: 0, posw: 0 };
        e.clicks += r.clicks;
        e.impressions += r.impressions;
        e.posw += r.posWeighted;
        map.set(q, e);
      }
      return map;
    };
    const [qCurRows, qPrevRows] = await Promise.all([queryRowsByMonth(id, cur.start, cur.end), queryRowsByMonth(id, prev.start, prev.end)]);
    const qCur = groupQueries(qCurRows);
    const qPrev = groupQueries(qPrevRows);
    const split = (map) => {
      const out = { branded: { clicks: 0, impressions: 0, queries: 0 }, nonBranded: { clicks: 0, impressions: 0, queries: 0 } };
      for (const [q, e] of map) {
        const b = match(q) ? out.branded : out.nonBranded;
        b.clicks += e.clicks;
        b.impressions += e.impressions;
        b.queries += 1;
      }
      return out;
    };
    const topQueries = [...qCur.entries()]
      .map(([query, e]) => ({
        query,
        clicks: e.clicks,
        impressions: e.impressions,
        ctr: e.impressions ? round((e.clicks / e.impressions) * 100, 2) : null,
        position: e.impressions ? round(e.posw / e.impressions, 1) : null,
        prevClicks: qPrev.get(query)?.clicks ?? 0,
        branded: !!match(query),
      }))
      .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
      .slice(0, 12);

    // Countries: clicks this month vs last, biggest movers
    const countryAgg = async (r) =>
      prisma.$queryRaw`SELECT country AS k, SUM(clicks) AS clicks, SUM(impressions) AS impressions
                       FROM gsc_country_metrics WHERE websiteId = ${id} AND date BETWEEN ${r.start} AND ${r.end} GROUP BY country`;
    const [cCur, cPrev, countriesSource] = await both('country', countryAgg);
    const cmap = new Map();
    for (const r of cCur) cmap.set(r.k, { code: r.k, cur: Number(r.clicks), prev: 0, impressions: Number(r.impressions) });
    for (const r of cPrev) {
      const e = cmap.get(r.k) || { code: r.k, cur: 0, prev: 0, impressions: 0 };
      e.prev = Number(r.clicks);
      cmap.set(r.k, e);
    }
    const countries = [...cmap.values()].map((c) => ({ ...c, name: countryName(c.code), diff: c.cur - c.prev }));
    const topCountries = [...countries].sort((a, b) => b.cur - a.cur).slice(0, 8);
    const movers = [...countries].filter((c) => c.diff).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, 8);

    // 6-month trend
    const months = new Map();
    for (const r of trendRows) {
      const ym = r.date.slice(0, 7);
      const m = months.get(ym) || { month: ym, clicks: 0, impressions: 0 };
      m.clicks += r.clicks;
      m.impressions += r.impressions;
      months.set(ym, m);
    }

    return {
      available: true,
      cur: totals(dailyCur),
      prev: totals(dailyPrev),
      daily: dailyCur.map((r) => ({ date: r.date, clicks: r.clicks, impressions: r.impressions })),
      topPages,
      topQueries,
      queryCount: qCur.size,
      branded: { cur: split(qCur), prev: split(qPrev) },
      brandTerms: brandTermsFor(website).terms,
      topCountries,
      countryMovers: movers,
      // 'stored' means the saved table, which may not cover the whole month
      sources: { pages: pagesSource, countries: countriesSource },
      // Clicks Google doesn't attribute to any listed query (anonymised searches)
      unlistedQueryClicks: Math.max(0, totals(dailyCur).clicks - [...qCur.values()].reduce((a, e) => a + e.clicks, 0)),
      trend: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    };
  }

  // ─── GA4 (live API, cached) ──────────────────────────────────────────────

  async ga4(workspaceId, websiteId, cur, prev, trend) {
    const q = (r, opts) => insightsService.ga4(workspaceId, websiteId, r.start, r.end, opts);
    const channelEq = (v) => ({ filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { matchType: 'EXACT', value: v } } });
    const AI_RE = 'chatgpt|openai|perplexity|claude\\.ai|anthropic|gemini|bard\\.google|copilot|vertexaisearch|deepseek|meta\\.ai|grok|you\\.com|mistral';
    const aiFilter = { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'PARTIAL_REGEXP', value: AI_RE, caseSensitive: false } } };
    const totalsMetrics = ['sessions', 'totalUsers', 'engagedSessions', 'keyEvents', 'screenPageViews'];

    const [totCur, totPrev, chCur, chPrev, srcCur, srcPrev, aiPages, directCur, directPrev] = await Promise.all([
      q(cur, { metrics: totalsMetrics }),
      q(prev, { metrics: totalsMetrics }),
      q(cur, { dimensions: ['sessionDefaultChannelGroup'], metrics: ['sessions', 'engagedSessions', 'keyEvents'] }),
      q(prev, { dimensions: ['sessionDefaultChannelGroup'], metrics: ['sessions', 'engagedSessions', 'keyEvents'] }),
      q(cur, { dimensions: ['sessionSource'], metrics: ['sessions'] }),
      q(prev, { dimensions: ['sessionSource'], metrics: ['sessions'] }),
      q(cur, { dimensions: ['landingPage'], metrics: ['sessions', 'engagedSessions'], filter: aiFilter }),
      q(cur, { dimensions: ['landingPage'], metrics: ['sessions', 'engagedSessions'], filter: channelEq('Direct') }),
      q(prev, { dimensions: ['landingPage'], metrics: ['sessions'], filter: channelEq('Direct') }),
    ]);
    const trendRows = await monthlyChartService.trafficBreakdown(workspaceId, websiteId, trend.start, trend.end).catch(() => null);

    const tot = (rows) => {
      const r = rows[0] || {};
      return {
        sessions: r.sessions || 0,
        users: r.totalUsers || 0,
        engagementRate: r.sessions ? round((r.engagedSessions / r.sessions) * 100, 1) : null,
        keyEvents: r.keyEvents || 0,
        views: r.screenPageViews || 0,
      };
    };
    const byKey = (rows, key) => new Map(rows.map((r) => [r[key] || '(not set)', r.sessions]));

    // Channels
    const chPrevMap = byKey(chPrev, 'sessionDefaultChannelGroup');
    const channels = chCur
      .map((r) => ({
        name: r.sessionDefaultChannelGroup || 'Unassigned',
        cur: r.sessions,
        prev: chPrevMap.get(r.sessionDefaultChannelGroup) || 0,
        engagementRate: r.sessions ? round((r.engagedSessions / r.sessions) * 100, 1) : null,
      }))
      .concat(chPrev.filter((r) => !chCur.some((c) => c.sessionDefaultChannelGroup === r.sessionDefaultChannelGroup)).map((r) => ({ name: r.sessionDefaultChannelGroup, cur: 0, prev: r.sessions, engagementRate: null })))
      .sort((a, b) => b.cur - a.cur);

    // Sources, grouped into names people recognise
    const SOURCE_GROUPS = [
      ['Google', /^(www\.)?google(\.|$)/i],
      ['Bing', /^(www\.|cn\.)?bing(\.|$)/i],
      ['ChatGPT', /chatgpt|openai/i],
      ['Perplexity', /perplexity/i],
      ['Gemini', /gemini|bard\.google/i],
      ['Claude', /claude\.ai|anthropic/i],
      ['Copilot', /copilot/i],
      ['Yahoo', /yahoo/i],
      ['DuckDuckGo', /duckduckgo/i],
      ['LinkedIn', /linkedin|lnkd\.in/i],
      ['Facebook', /facebook|fb\.com/i],
      ['Instagram', /instagram|^ig$/i],
      ['YouTube', /youtube/i],
      ['X / Twitter', /^t\.co$|twitter|^x\.com/i],
      ['Direct', /^\(direct\)$/i],
    ];
    const groupSources = (rows) => {
      const m = new Map();
      for (const r of rows) {
        const src = r.sessionSource || '(not set)';
        const g = SOURCE_GROUPS.find(([, re]) => re.test(src));
        const name = g ? g[0] : src;
        m.set(name, (m.get(name) || 0) + r.sessions);
      }
      return m;
    };
    const sCur = groupSources(srcCur);
    const sPrev = groupSources(srcPrev);
    const sources = [...new Set([...sCur.keys(), ...sPrev.keys()])]
      .filter((n) => n !== '(not set)')
      .map((name) => ({ name, cur: sCur.get(name) || 0, prev: sPrev.get(name) || 0 }))
      .sort((a, b) => b.cur - a.cur || b.prev - a.prev)
      .slice(0, 10);

    // AI tools (from the same source rows)
    const aiTools = ['ChatGPT', 'Perplexity', 'Gemini', 'Claude', 'Copilot']
      .map((name) => ({ name, cur: sCur.get(name) || 0, prev: sPrev.get(name) || 0 }))
      .filter((t) => t.cur || t.prev);
    const aiRe = new RegExp(AI_RE, 'i');
    const aiCur = srcCur.filter((r) => aiRe.test(r.sessionSource || '')).reduce((a, r) => a + r.sessions, 0);
    const aiPrev = srcPrev.filter((r) => aiRe.test(r.sessionSource || '')).reduce((a, r) => a + r.sessions, 0);

    const pages = (rows, prevRows) => {
      const pm = new Map((prevRows || []).map((r) => [r.landingPage, r.sessions]));
      return rows
        .filter((r) => r.landingPage && r.landingPage !== '(not set)')
        .map((r) => ({ path: r.landingPage, cur: r.sessions, prev: pm.get(r.landingPage) || 0, engagementRate: r.sessions ? round((r.engagedSessions / r.sessions) * 100, 1) : null }))
        .sort((a, b) => b.cur - a.cur)
        .slice(0, 10);
    };

    // 6-month trend from the month × channel × source breakdown
    let trendOut = [];
    if (trendRows) {
      const months = new Map();
      for (const r of trendRows) {
        const m = months.get(r.month) || { month: r.month, sessions: 0, organic: 0, ai: 0, chatgpt: 0 };
        m.sessions += r.sessions;
        if (r.channel === 'Organic Search') m.organic += r.sessions;
        if (TRAFFIC_FILTERS.ai.match(r.channel, r.source)) m.ai += r.sessions;
        if (TRAFFIC_FILTERS.chatgpt.match(r.channel, r.source)) m.chatgpt += r.sessions;
        months.set(r.month, m);
      }
      trendOut = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
    }

    const organic = (rows) => rows.find((r) => r.sessionDefaultChannelGroup === 'Organic Search')?.sessions || 0;
    const direct = (rows) => rows.find((r) => r.sessionDefaultChannelGroup === 'Direct')?.sessions || 0;
    return {
      available: true,
      cur: { ...tot(totCur), organic: organic(chCur), direct: direct(chCur), ai: aiCur },
      prev: { ...tot(totPrev), organic: organic(chPrev), direct: direct(chPrev), ai: aiPrev },
      channels,
      sources,
      aiTools,
      aiLandingPages: pages(aiPages),
      directLandingPages: pages(directCur, directPrev),
      trend: trendOut,
    };
  }

  /** Sums of a stored daily table for both periods (Bing, Clarity, GSC AI upload). */
  async simpleDaily(model, websiteId, cur, prev, fields) {
    const agg = async (r) => {
      const rows = await prisma[model].findMany({ where: { websiteId, date: { gte: r.start, lte: r.end } }, select: Object.fromEntries(fields.map((f) => [f, true])) }).catch(() => []);
      return { days: rows.length, ...Object.fromEntries(fields.map((f) => [f, sum(rows, f)])) };
    };
    const [c, p] = await Promise.all([agg(cur), agg(prev)]);
    return { cur: c, prev: p };
  }

  // ─── Key points (from the numbers above only) ───────────────────────────

  highlights(d) {
    const out = [];
    const n = (v) => Number(v || 0).toLocaleString('en-US');
    const ch = (c, p) => {
      const x = pct(c, p);
      return x === null ? 'new this month' : `${x > 0 ? '+' : ''}${x}%`;
    };
    if (d.gsc.available) {
      out.push({ tone: d.gsc.cur.clicks >= d.gsc.prev.clicks ? 'good' : 'bad', text: `Google Search clicks: ${n(d.gsc.prev.clicks)} to ${n(d.gsc.cur.clicks)} (${ch(d.gsc.cur.clicks, d.gsc.prev.clicks)}).` });
      out.push({ tone: d.gsc.cur.impressions >= d.gsc.prev.impressions ? 'good' : 'bad', text: `Impressions: ${n(d.gsc.prev.impressions)} to ${n(d.gsc.cur.impressions)} (${ch(d.gsc.cur.impressions, d.gsc.prev.impressions)}).` });
      const top = d.gsc.countryMovers.find((c) => c.diff > 0);
      if (top) out.push({ tone: 'good', text: `${top.name} grew the most: ${n(top.prev)} to ${n(top.cur)} clicks (+${n(top.diff)}).` });
      const drop = d.gsc.countryMovers.find((c) => c.diff < 0);
      if (drop) out.push({ tone: 'bad', text: `${drop.name} dropped: ${n(drop.prev)} to ${n(drop.cur)} clicks (${n(drop.diff)}).` });
    }
    if (d.ga4.available) {
      out.push({ tone: d.ga4.cur.organic >= d.ga4.prev.organic ? 'good' : 'bad', text: `Organic search sessions (GA4): ${n(d.ga4.prev.organic)} to ${n(d.ga4.cur.organic)} (${ch(d.ga4.cur.organic, d.ga4.prev.organic)}).` });
      out.push({ tone: d.ga4.cur.ai >= d.ga4.prev.ai ? 'good' : 'bad', text: `Visits from AI assistants: ${n(d.ga4.prev.ai)} to ${n(d.ga4.cur.ai)} (${ch(d.ga4.cur.ai, d.ga4.prev.ai)}).` });
    }
    if (d.gscAi.available) out.push({ tone: 'info', text: `Google AI features (AI Overviews / AI Mode): ${n(d.gscAi.cur.clicks)} clicks from ${n(d.gscAi.cur.impressions)} impressions.` });
    return out.slice(0, 7);
  }
}

export const monthlyDeckDataService = new MonthlyDeckDataService();
export default monthlyDeckDataService;
