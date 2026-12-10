// backend/src/modules/analytics/monthDetail.service.js
// Monthly Charts drill-down: everything about one month of one website.
//  - the chosen metric day by day, against the same days of the previous month
//  - key numbers vs the previous month and the same month last year
//  - breakdowns (countries, devices, sources, landing pages, queries, pages)
//    with each item's change, plus the biggest gains and drops
// When the month isn't over, comparisons use the same number of days.

import prisma from '../../config/database.js';
import { BadRequestError, NotFoundError } from '../../middleware/errorHandler.js';
import { SOURCES } from './monthlyChart.service.js';
import { queryRowsByMonth } from './gscQueryRollup.js';

const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s) => new Date(`${s}T00:00:00Z`);
const addDays = (s, n) => {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
};
const lastDay = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
};
const shiftMonth = (ym, by) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
const round = (v, n = 2) => (v === null || v === undefined || Number.isNaN(v) ? null : Math.round(v * 10 ** n) / 10 ** n);
const yesterday = () => addDays(fmt(new Date()), -1);
const change = (cur, prev) => (cur === null || prev === null || cur === undefined || prev === undefined || !prev ? null : round(((cur - prev) / Math.abs(prev)) * 100, 1));

/** [from, to] for month ym, cut to `days` days (to compare a part month fairly). */
function monthRange(ym, days) {
  const end = lastDay(ym);
  const to = days ? addDays(`${ym}-01`, days - 1) : end;
  return [`${ym}-01`, to > end ? end : to];
}

// Key numbers per source: [key, label, how, unit, lowerIsBetter]
const KPIS = {
  ga4: {
    model: 'gA4DailyMetric',
    list: [
      ['sessions', 'Sessions', { sum: 'sessions' }],
      ['organicSessions', 'Organic sessions', { sum: 'organicSessions' }],
      ['engagedSessions', 'Engaged sessions', { sum: 'engagedSessions' }],
      ['newUsers', 'New users', { sum: 'newUsers' }],
      ['conversions', 'Conversions', { sum: 'conversions' }],
      ['screenPageViews', 'Page views', { sum: 'screenPageViews' }],
      ['engagementRate', 'Engagement rate', { ratio: ['engagedSessions', 'sessions', 100] }, '%'],
    ],
  },
  gsc: {
    model: 'gSCDailyMetric',
    list: [
      ['clicks', 'Clicks', { sum: 'clicks' }],
      ['impressions', 'Impressions', { sum: 'impressions' }],
      ['ctr', 'CTR', { ratio: ['clicks', 'impressions', 100] }, '%'],
      ['avgPosition', 'Avg. position', { weighted: ['avgPosition', 'impressions'] }, null, true],
    ],
  },
  bing: {
    model: 'bingDailyMetric',
    list: [
      ['clicks', 'Clicks', { sum: 'clicks' }],
      ['impressions', 'Impressions', { sum: 'impressions' }],
      ['ctr', 'CTR', { ratio: ['clicks', 'impressions', 100] }, '%'],
    ],
  },
  clarity: {
    model: 'clarityDailyMetric',
    list: [
      ['sessions', 'Sessions', { sum: 'sessions' }],
      ['distinctUsers', 'Users (Clarity)', { sum: 'distinctUsers' }],
      ['avgScrollDepth', 'Avg. scroll depth', { weighted: ['avgScrollDepth', 'sessions'] }, '%'],
      ['rageClickCount', 'Rage clicks', { sum: 'rageClickCount' }, null, true],
      ['deadClickCount', 'Dead clicks', { sum: 'deadClickCount' }, null, true],
      ['scriptErrorCount', 'Script errors', { sum: 'scriptErrorCount' }, null, true],
    ],
  },
};

async function kpiValues(source, websiteId, [from, to]) {
  const def = KPIS[source];
  const fields = new Set(['date']);
  for (const [, , how] of def.list) Object.values(how).flat().forEach((f) => typeof f === 'string' && fields.add(f));
  const rows = await prisma[def.model].findMany({ where: { websiteId, date: { gte: from, lte: to } }, select: Object.fromEntries([...fields].map((f) => [f, true])) });
  if (!rows.length) return null;
  const sum = (f) => rows.reduce((a, r) => a + (r[f] || 0), 0);
  const out = { days: new Set(rows.map((r) => r.date)).size };
  for (const [key, , how] of def.list) {
    if (how.sum) out[key] = sum(how.sum);
    else if (how.ratio) {
      const den = sum(how.ratio[1]);
      out[key] = den ? round((sum(how.ratio[0]) / den) * how.ratio[2]) : null;
    } else {
      const w = sum(how.weighted[1]);
      out[key] = w ? round(rows.reduce((a, r) => a + (r[how.weighted[0]] || 0) * (r[how.weighted[1]] || 0), 0) / w) : null;
    }
  }
  return out;
}

/** Day-by-day values of the chart's metric. */
async function dailyValues(metric, model, where, [from, to]) {
  const fields = new Set(['date']);
  ['field', 'weight', 'num', 'den'].forEach((k) => metric[k] && fields.add(metric[k]));
  const rows = await prisma[model].findMany({ where: { ...where, date: { gte: from, lte: to } }, select: Object.fromEntries([...fields].map((f) => [f, true])) });
  const byDay = new Map();
  for (const r of rows) {
    const b = byDay.get(r.date) || { sum: 0, num: 0, den: 0, ws: 0, w: 0 };
    if (metric.agg === 'sum') b.sum += r[metric.field] || 0;
    else if (metric.agg === 'ratio') {
      b.num += r[metric.num] || 0;
      b.den += r[metric.den] || 0;
    } else {
      b.ws += (r[metric.field] || 0) * (r[metric.weight] || 0);
      b.w += r[metric.weight] || 0;
    }
    byDay.set(r.date, b);
  }
  const scale = metric.scale || 1;
  const value = (b) => (!b ? null : metric.agg === 'sum' ? b.sum : metric.agg === 'ratio' ? (b.den ? round((b.num / b.den) * scale) : 0) : b.w ? round((b.ws / b.w) * scale) : 0);
  const out = new Map();
  for (const [d, b] of byDay) out.set(d, value(b));
  return out;
}

/**
 * Group one table by a column for two date ranges and compare.
 * measure: main number to rank by; extra: more summed fields to show.
 */
async function compareGroups({ model, by, measure, extra = [], websiteId, cur, prev, where = {}, label = (r) => r[by] }) {
  const sumFields = [measure, ...extra];
  const q = ([from, to]) =>
    prisma[model].groupBy({ by: [by], where: { websiteId, ...where, date: { gte: from, lte: to } }, _sum: Object.fromEntries(sumFields.map((f) => [f, true])) });
  const [a, b] = await Promise.all([q(cur), q(prev)]);
  const prevMap = new Map(b.map((r) => [r[by], r._sum]));
  const curMap = new Map(a.map((r) => [r[by], r._sum]));
  const keys = new Set([...curMap.keys(), ...prevMap.keys()]);
  return [...keys]
    .filter((k) => k !== null && k !== '')
    .map((k) => {
      const c = curMap.get(k) || {};
      const p = prevMap.get(k) || {};
      const row = { key: k, label: label({ [by]: k }), value: c[measure] || 0, previous: p[measure] || 0 };
      for (const f of extra) {
        row[f] = c[f] || 0;
        row[`${f}Prev`] = p[f] || 0;
      }
      row.change = change(row.value, row.previous);
      row.delta = row.value - row.previous;
      return row;
    });
}

/** Top items, share of total and biggest movers. */
function shape(title, measureLabel, rows, { top = 10, extraCols = [], hint = null } = {}) {
  const total = rows.reduce((a, r) => a + r.value, 0);
  const sorted = [...rows].sort((x, y) => y.value - x.value);
  const movers = rows.filter((r) => r.value + r.previous >= 5);
  return {
    title,
    measureLabel,
    hint,
    extraCols,
    total,
    count: rows.filter((r) => r.value > 0).length,
    rows: sorted.slice(0, top).map((r) => ({ ...r, share: total ? round((r.value / total) * 100, 1) : 0 })),
    gainers: [...movers].filter((r) => r.delta > 0).sort((x, y) => y.delta - x.delta).slice(0, 5),
    losers: [...movers].filter((r) => r.delta < 0).sort((x, y) => x.delta - y.delta).slice(0, 5),
  };
}

const pathOf = (u) => {
  try {
    const x = new URL(u);
    return x.pathname + x.search;
  } catch {
    return u;
  }
};

async function breakdowns(source, websiteId, cur, prev) {
  if (source === 'ga4') {
    const [countries, devices, sources, pages] = await Promise.all([
      compareGroups({ model: 'gA4CountryMetric', by: 'country', measure: 'sessions', extra: ['conversions'], websiteId, cur, prev }),
      compareGroups({ model: 'gA4DeviceMetric', by: 'deviceCategory', measure: 'sessions', extra: ['conversions'], websiteId, cur, prev }),
      // source/medium as one label
      (async () => {
        const q = ([from, to]) =>
          prisma.gA4TrafficSourceMetric.groupBy({ by: ['source', 'medium'], where: { websiteId, date: { gte: from, lte: to } }, _sum: { sessions: true, conversions: true } });
        const [a, b] = await Promise.all([q(cur), q(prev)]);
        const k = (r) => `${r.source || '(direct)'} / ${r.medium || '(none)'}`;
        const prevMap = new Map(b.map((r) => [k(r), r._sum]));
        const curMap = new Map(a.map((r) => [k(r), r._sum]));
        return [...new Set([...curMap.keys(), ...prevMap.keys()])].map((key) => {
          const c = curMap.get(key) || {};
          const p = prevMap.get(key) || {};
          const row = { key, label: key, value: c.sessions || 0, previous: p.sessions || 0, conversions: c.conversions || 0, conversionsPrev: p.conversions || 0 };
          return { ...row, change: change(row.value, row.previous), delta: row.value - row.previous };
        });
      })(),
      compareGroups({ model: 'gA4LandingPageMetric', by: 'landingPage', measure: 'sessions', extra: ['conversions', 'engagedSessions'], websiteId, cur, prev }),
    ]);
    const conv = [{ key: 'conversions', label: 'Conversions' }];
    return [
      shape('Landing pages', 'Sessions', pages, { extraCols: [...conv, { key: 'engagedSessions', label: 'Engaged' }] }),
      shape('Traffic sources', 'Sessions', sources, { extraCols: conv, hint: 'source / medium' }),
      shape('Countries', 'Sessions', countries, { extraCols: conv }),
      shape('Devices', 'Sessions', devices, { extraCols: conv }),
    ];
  }
  if (source === 'gsc') {
    const queryRows = async ([from, to]) => {
      const rows = await queryRowsByMonth(websiteId, from, to);
      const m = new Map();
      for (const r of rows) {
        const e = m.get(r.query) || { clicks: 0, impressions: 0, pw: 0 };
        e.clicks += r.clicks;
        e.impressions += r.impressions;
        e.pw += r.posWeighted || 0;
        m.set(r.query, e);
      }
      return m;
    };
    const [qa, qb, pages, countries, devices] = await Promise.all([
      queryRows(cur),
      queryRows(prev),
      compareGroups({ model: 'gSCPageMetric', by: 'page', measure: 'clicks', extra: ['impressions'], websiteId, cur, prev, label: (r) => pathOf(r.page) }),
      compareGroups({ model: 'gSCCountryMetric', by: 'country', measure: 'clicks', extra: ['impressions'], websiteId, cur, prev, label: (r) => String(r.country).toUpperCase() }),
      compareGroups({ model: 'gSCDeviceMetric', by: 'device', measure: 'clicks', extra: ['impressions'], websiteId, cur, prev }),
    ]);
    const queries = [...new Set([...qa.keys(), ...qb.keys()])].map((q) => {
      const c = qa.get(q) || { clicks: 0, impressions: 0, pw: 0 };
      const p = qb.get(q) || { clicks: 0, impressions: 0, pw: 0 };
      return {
        key: q,
        label: q,
        value: c.clicks,
        previous: p.clicks,
        impressions: c.impressions,
        impressionsPrev: p.impressions,
        position: c.impressions ? round(c.pw / c.impressions, 1) : null,
        positionPrev: p.impressions ? round(p.pw / p.impressions, 1) : null,
        change: change(c.clicks, p.clicks),
        delta: c.clicks - p.clicks,
      };
    });
    const impr = [{ key: 'impressions', label: 'Impressions' }];
    return [
      shape('Search queries', 'Clicks', queries, { extraCols: [...impr, { key: 'position', label: 'Position' }] }),
      shape('Pages', 'Clicks', pages, { extraCols: impr }),
      shape('Countries', 'Clicks', countries, { extraCols: impr }),
      shape('Devices', 'Clicks', devices, { extraCols: impr }),
    ];
  }
  if (source === 'clarity') {
    const pages = await compareGroups({ model: 'clarityPageMetric', by: 'page', measure: 'sessions', extra: ['rageClicks', 'deadClicks', 'quickBacks'], websiteId, cur, prev, label: (r) => pathOf(r.page) });
    return [
      shape('Pages', 'Sessions', pages, {
        extraCols: [
          { key: 'rageClicks', label: 'Rage clicks' },
          { key: 'deadClicks', label: 'Dead clicks' },
          { key: 'quickBacks', label: 'Quick-backs' },
        ],
      }),
    ];
  }
  return [];
}

export const monthDetailService = {
  async getMonthDetail(workspaceId, websiteId, { month, source = 'ga4', metric: metricKey, segment = 'none', segmentValue = '', traffic = '' }) {
    if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw new BadRequestError('month must be YYYY-MM.');
    const website = await prisma.website.findFirst({ where: { id: websiteId, workspaceId }, select: { id: true, name: true, domain: true } });
    if (!website) throw new NotFoundError('Website not found in this workspace.');
    const src = SOURCES[source];
    if (!src) throw new BadRequestError(`Unknown source "${source}".`);
    const seg = src.segments[segment] || src.segments.none;
    const metric = seg.metrics[metricKey] || Object.values(seg.metrics)[0];
    metricKey = seg.metrics[metricKey] ? metricKey : Object.keys(seg.metrics)[0];

    // This month (up to yesterday), and the same number of days of the comparison months
    const yday = yesterday();
    if (`${month}-01` > yday) throw new BadRequestError('That month has no data yet.');
    const curEnd = lastDay(month) < yday ? lastDay(month) : yday;
    const days = Math.round((parse(curEnd) - parse(`${month}-01`)) / 86400000) + 1;
    const complete = curEnd === lastDay(month);
    const prevMonth = shiftMonth(month, -1);
    const lyMonth = shiftMonth(month, -12);
    const cur = [`${month}-01`, curEnd];
    const prev = monthRange(prevMonth, complete ? null : days);
    const ly = monthRange(lyMonth, complete ? null : days);

    // Daily chart of the selected metric (stored data; the live GA4 traffic filter has no daily rows)
    let daily = null;
    let dailyNote = null;
    if (traffic) {
      dailyNote = 'Day-by-day numbers are not available with a traffic filter; showing the whole website instead.';
    }
    const segWhere = segment !== 'none' && segmentValue && seg.column ? { [seg.column]: segmentValue } : {};
    const model = metric.model || seg.model;
    const [curDaily, prevDaily] = await Promise.all([
      dailyValues(metric, model, { websiteId, ...(traffic ? {} : segWhere) }, cur),
      dailyValues(metric, model, { websiteId, ...(traffic ? {} : segWhere) }, monthRange(prevMonth)),
    ]);
    if (curDaily.size || prevDaily.size) {
      daily = [];
      const maxDays = Math.max(Number(lastDay(month).slice(8)), Number(lastDay(prevMonth).slice(8)));
      for (let d = 1; d <= maxDays; d++) {
        const cd = `${month}-${pad(d)}`;
        const pd = `${prevMonth}-${pad(d)}`;
        daily.push({
          day: d,
          date: cd <= lastDay(month) ? cd : null,
          value: cd <= curEnd ? curDaily.get(cd) ?? null : null,
          previous: pd <= lastDay(prevMonth) ? prevDaily.get(pd) ?? null : null,
        });
      }
    }
    const curVals = [...curDaily.entries()].filter(([, v]) => v !== null);
    const best = curVals.reduce((m, e) => (!m || (metric.lowerIsBetter ? e[1] < m[1] : e[1] > m[1]) ? e : m), null);
    const worst = curVals.reduce((m, e) => (!m || (metric.lowerIsBetter ? e[1] > m[1] : e[1] < m[1]) ? e : m), null);

    // Weekday pattern (average per weekday) for sum metrics
    let weekdays = null;
    if (metric.agg === 'sum' && curVals.length >= 7) {
      const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const acc = names.map(() => ({ sum: 0, n: 0 }));
      for (const [d, v] of curVals) {
        const w = parse(d).getUTCDay();
        acc[w].sum += v;
        acc[w].n += 1;
      }
      weekdays = [1, 2, 3, 4, 5, 6, 0].map((i) => ({ day: names[i], average: acc[i].n ? round(acc[i].sum / acc[i].n, 0) : null }));
    }

    // Key numbers
    const def = KPIS[source];
    const [kc, kp, kl] = await Promise.all([kpiValues(source, websiteId, cur), kpiValues(source, websiteId, prev), kpiValues(source, websiteId, ly)]);
    const kpis = def.list.map(([key, label, , unit, lowerIsBetter]) => ({
      key,
      label,
      unit: unit || null,
      lowerIsBetter: !!lowerIsBetter,
      value: kc?.[key] ?? null,
      previous: kp?.[key] ?? null,
      lastYear: kl?.[key] ?? null,
      vsPrevious: change(kc?.[key] ?? null, kp?.[key] ?? null),
      vsLastYear: change(kc?.[key] ?? null, kl?.[key] ?? null),
    }));

    return {
      website,
      month,
      source,
      sourceLabel: src.label,
      metric: metricKey,
      metricLabel: metric.label,
      unit: metric.unit || null,
      lowerIsBetter: !!metric.lowerIsBetter,
      segment,
      segmentValue: segmentValue || null,
      complete,
      ranges: { current: cur, previous: prev, lastYear: ly, previousMonth: prevMonth, lastYearMonth: lyMonth },
      daily,
      dailyNote,
      bestDay: best ? { date: best[0], value: best[1] } : null,
      worstDay: worst ? { date: worst[0], value: worst[1] } : null,
      weekdays,
      kpis,
      breakdowns: await breakdowns(source, websiteId, cur, prev),
      breakdownNote: segment !== 'none' && segmentValue ? `Breakdowns below cover all of ${website.domain}, not only ${segmentValue}.` : null,
    };
  },
};
