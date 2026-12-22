// backend/src/modules/notifications/emailTracking.js
// Missive's own tracking for client emails: how visitors behaved on the website
// and what they did there, for the report period and the one before it.

import prisma from '../../config/database.js';
import logger from '../../utils/logger.js';
import { siteTrackingService } from '../siteTracking/siteTracking.service.js';

/** Visits by how they started (channel or first page), and how many led to an enquiry or sale. */
async function visitResults(websiteId, [from, to]) {
  const rows = await prisma.$queryRaw`
    SELECT p.channel AS channel, p.path AS path, COUNT(DISTINCT p.sessionId) AS visits, COUNT(DISTINCT c.sessionId) AS converted
    FROM site_pageviews p
    LEFT JOIN (
      SELECT sessionId FROM site_pageviews WHERE websiteId = ${websiteId} AND date BETWEEN ${from} AND ${to} AND (forms + contacts) > 0
      UNION SELECT sessionId FROM site_events WHERE websiteId = ${websiteId} AND date BETWEEN ${from} AND ${to} AND type IN ('purchase', 'lead', 'signup')
    ) c ON c.sessionId = p.sessionId
    WHERE p.websiteId = ${websiteId} AND p.date BETWEEN ${from} AND ${to} AND p.entry = true
    GROUP BY p.channel, p.path`;
  const by = (key) => {
    const map = new Map();
    for (const r of rows) {
      const name = r[key] || 'Direct';
      const x = map.get(name) || { name, visits: 0, converted: 0 };
      x.visits += Number(r.visits);
      x.converted += Number(r.converted);
      map.set(name, x);
    }
    return [...map.values()].sort((a, b) => b.visits - a.visits);
  };
  return { channels: by('channel'), landingPages: by('path') };
}

/**
 * Own tracking for one website, or null when nothing was recorded in the period.
 * The email is still sent if this can't be read.
 */
export async function trackingData(workspaceId, websiteId, cur, prev) {
  try {
    const [span] = await prisma.$queryRaw`
      SELECT MIN(date) AS firstDate, MAX(date) AS lastDate, SUM(date BETWEEN ${cur[0]} AND ${cur[1]}) AS views
      FROM site_pageviews WHERE websiteId = ${websiteId} AND date <= ${cur[1]}`;
    if (!Number(span?.views)) return null;
    // Same-length previous period as the rest of the email (months differ in length)
    const [now, before, results] = await Promise.all([
      siteTrackingService.getReport(workspaceId, websiteId, { startDate: cur[0], endDate: cur[1] }),
      siteTrackingService.getReport(workspaceId, websiteId, { startDate: prev[0], endDate: prev[1] }),
      visitResults(websiteId, cur),
    ]);
    return {
      cur: now.totals,
      prev: before.totals,
      // Tracking must have been running for both whole periods to compare them
      comparable: span.firstDate <= prev[0] && span.lastDate >= cur[1],
      firstDate: span.firstDate,
      lastDate: span.lastDate,
      ...results,
      pages: now.pages,
      speed: now.speed,
    };
  } catch (err) {
    logger.warn(`[Notifications] own tracking for website ${websiteId} unavailable: ${err.message}`);
    return null;
  }
}

/** Pages where visitors ran into trouble, worst first. */
export function problemPages(tracking, take = 3) {
  return tracking.pages
    .map((p) => ({ path: p.path, rageClicks: p.rageClicks, errors: p.errors >= 5 && p.errors >= p.pageviews * 0.03 ? p.errors : 0 }))
    .filter((p) => p.rageClicks >= 3 || p.errors)
    .sort((a, b) => b.rageClicks + b.errors - (a.rageClicks + a.errors))
    .slice(0, take);
}

// Of course visits that start on a contact page end in an enquiry: not worth reporting
export const isContactPage = (path) => /\/(contact|get-in-touch|thank|enquir|inquir|request-a|book-a)/i.test(path);

/**
 * Channels and first pages that lead to enquiries clearly more or less often than
 * the average visit. Needs enough visits that the gap is unlikely to be chance.
 */
export function standouts(rows) {
  const visits = rows.reduce((t, r) => t + r.visits, 0);
  const average = visits ? rows.reduce((t, r) => t + r.converted, 0) / visits : 0;
  const list = rows
    .map((r) => ({ ...r, rate: r.visits ? r.converted / r.visits : 0, expected: r.visits * average }))
    .filter((r) => r.expected >= 5);
  return {
    average,
    strong: list.filter((r) => r.converted >= r.expected * 1.5).sort((a, b) => b.converted - b.expected - (a.converted - a.expected))[0] || null,
    weak: list.filter((r) => r.converted <= r.expected * 0.5).sort((a, b) => a.converted - a.expected - (b.converted - b.expected))[0] || null,
  };
}
