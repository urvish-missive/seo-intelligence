// backend/src/modules/analytics/gscQueryRollup.js
// Monthly summary of Search Console queries (gsc_query_monthly).
//
// gsc_query_metrics holds one row per query per day: hundreds of thousands of
// rows for a busy site, which MySQL reads from disk when its cache is small.
// Query reports read this summary instead (one row per query per month).
//   - A month is built the first time a report needs it.
//   - A Search Console sync calls markStale() for the days it wrote, so those
//     months are rebuilt on the next report.

import prisma from '../../config/database.js';
import logger from '../../utils/logger.js';

const pad = (n) => String(n).padStart(2, '0');
const lastDay = (ym) => `${ym}-${pad(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0).getDate())}`;

/** Every YYYY-MM from startDate to endDate. */
export function monthsIn(startDate, endDate) {
  const out = [];
  let [y, m] = startDate.slice(0, 7).split('-').map(Number);
  while (`${y}-${pad(m)}` <= endDate.slice(0, 7) && out.length < 240) {
    out.push(`${y}-${pad(m)}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

const building = new Map(); // `${websiteId}|${month}` → promise (one build at a time)

async function buildMonth(websiteId, month) {
  const started = Date.now();
  await prisma.$transaction([
    prisma.$executeRaw`DELETE FROM gsc_query_monthly WHERE websiteId = ${websiteId} AND month = ${month}`,
    prisma.$executeRaw`
      INSERT INTO gsc_query_monthly (id, websiteId, month, query, clicks, impressions, posWeighted)
      SELECT UUID(), websiteId, ${month}, query, SUM(clicks), SUM(impressions), SUM(avgPosition * impressions)
      FROM gsc_query_metrics
      WHERE websiteId = ${websiteId} AND date BETWEEN ${`${month}-01`} AND ${lastDay(month)}
      GROUP BY websiteId, query`,
    prisma.$executeRaw`
      INSERT INTO gsc_query_rollup_state (websiteId, month, builtAt) VALUES (${websiteId}, ${month}, NOW(3))
      ON DUPLICATE KEY UPDATE builtAt = NOW(3)`,
  ]);
  logger.info(`GSC query summary built for website ${websiteId} ${month} in ${Date.now() - started} ms`);
}

/** Make sure the given months are summarised (builds missing/stale ones). */
export async function ensureMonths(websiteId, months) {
  const built = await prisma.gSCQueryRollupState.findMany({ where: { websiteId, month: { in: months } }, select: { month: true } });
  const have = new Set(built.map((b) => b.month));
  for (const month of months.filter((m) => !have.has(m))) {
    const key = `${websiteId}|${month}`;
    if (!building.has(key)) {
      building.set(
        key,
        buildMonth(websiteId, month).finally(() => building.delete(key))
      );
    }
    await building.get(key);
  }
}

/**
 * Called after a sync writes query rows: those months are out of date. They
 * are rebuilt right away in the background, so reports never wait for it.
 */
export async function markStale(websiteId, startDate, endDate) {
  const months = monthsIn(startDate, endDate);
  try {
    await prisma.gSCQueryRollupState.deleteMany({ where: { websiteId, month: { in: months } } });
  } catch (err) {
    logger.warn(`Could not mark GSC query summary stale for ${websiteId}: ${err.message}`);
    return;
  }
  ensureMonths(websiteId, months).catch((err) => logger.warn(`GSC query summary rebuild failed for ${websiteId}: ${err.message}`));
}

/**
 * Query rows for a date range, grouped by query and month:
 * [{ month, query, clicks, impressions, posWeighted }].
 * Whole months come from the summary; a month only partly inside the range
 * is read from the daily table for just those days.
 */
export async function queryRowsByMonth(websiteId, startDate, endDate) {
  const months = monthsIn(startDate, endDate);
  // Latest synced day, so a month whose data ends before endDate still counts as whole
  const latest = (await prisma.gSCQueryMetric.aggregate({ where: { websiteId }, _max: { date: true } }))._max.date || endDate;
  const isWhole = (ym) => startDate <= `${ym}-01` && (endDate >= lastDay(ym) || endDate >= latest);
  const whole = months.filter(isWhole);
  const partial = months.filter((m) => !isWhole(m));

  await ensureMonths(websiteId, whole);
  const rows = whole.length
    ? await prisma.gSCQueryMonthly.findMany({
        where: { websiteId, month: { in: whole } },
        select: { month: true, query: true, clicks: true, impressions: true, posWeighted: true },
      })
    : [];

  for (const ym of partial) {
    const from = startDate > `${ym}-01` ? startDate : `${ym}-01`;
    const to = endDate < lastDay(ym) ? endDate : lastDay(ym);
    const part = await prisma.$queryRaw`
      SELECT query, SUM(clicks) AS clicks, SUM(impressions) AS impressions, SUM(avgPosition * impressions) AS posWeighted
      FROM gsc_query_metrics
      WHERE websiteId = ${websiteId} AND date BETWEEN ${from} AND ${to}
      GROUP BY query`;
    for (const r of part) {
      rows.push({ month: ym, query: r.query, clicks: Number(r.clicks), impressions: Number(r.impressions), posWeighted: Number(r.posWeighted) });
    }
  }
  return rows;
}
