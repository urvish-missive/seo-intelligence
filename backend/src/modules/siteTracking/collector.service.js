// backend/src/modules/siteTracking/collector.service.js
// Receives what the tracking script sends from a website. A page view is one
// row that is created on arrival and updated as the visitor reads (engaged
// time, scroll, clicks, speed); interactions (forms, calls, downloads,
// errors…) are separate rows. Nothing personal is stored: no IP address,
// visitor/session ids are random strings kept in the visitor's own browser.

import { Prisma } from '@prisma/client';
import prisma from '../../config/database.js';
import logger from '../../utils/logger.js';
import { classifyTraffic, isBot, parseUserAgent, countryFrom } from './classify.js';
import { lookupIp } from './geoip.service.js';

const KEY_TTL_MS = 5 * 60 * 1000;
const keyCache = new Map();
const ID_RE = /^[a-z0-9]{8,24}$/;
const EVENT_TYPES = new Set([
  'outbound', 'download', 'form', 'contact', 'error', 'rage', 'dead', 'search', 'copy',
  'add_to_cart', 'purchase', 'lead', 'signup', 'video', 'custom',
]);
const RETENTION_DAYS = 800; // about 26 months, so year-on-year always works

const int = (v, max) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : 0;
};
const optInt = (v, max) => (v === undefined || v === null || v === '' ? null : int(v, max));
const str = (v, n) => (v === undefined || v === null || v === '' ? null : String(v).slice(0, n));

function normalizeHost(domain) {
  return String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .replace(/^www\./, '');
}

async function siteForKey(key) {
  const hit = keyCache.get(key);
  if (hit && Date.now() - hit.at < KEY_TTL_MS) return hit.site;
  const rows = await prisma.$queryRaw`
    SELECT k.websiteId, k.enabled, k.anyHost, w.domain, w.timezone
    FROM site_tracking_keys k JOIN websites w ON w.id = k.websiteId
    WHERE k.siteKey = ${key} AND w.archivedAt IS NULL LIMIT 1`;
  const r = rows[0];
  const site = r ? { websiteId: r.websiteId, enabled: !!r.enabled, anyHost: !!r.anyHost, host: normalizeHost(r.domain), timezone: r.timezone || 'UTC' } : null;
  keyCache.set(key, { at: Date.now(), site });
  return site;
}
export const forgetTrackingKey = (key) => keyCache.delete(key);

/** Date, hour and weekday in the website's time zone. */
function localParts(date, timezone) {
  try {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' })
        .formatToParts(date)
        .map((x) => [x.type, x.value])
    );
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
    return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, weekday };
  } catch {
    return localParts(date, 'UTC');
  }
}

let lastCleanup = 0;
async function cleanupOld() {
  if (Date.now() - lastCleanup < 24 * 3600 * 1000) return;
  lastCleanup = Date.now();
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86400000).toISOString().slice(0, 10);
  await prisma.$executeRaw`DELETE FROM site_pageviews WHERE date < ${cutoff} LIMIT 50000`;
  await prisma.$executeRaw`DELETE FROM site_events WHERE date < ${cutoff} LIMIT 50000`;
}

/**
 * @returns {Promise<{ ok: boolean, reason?: string }>}
 */
export async function collect(rawBody, { userAgent, origin, ip }) {
  let body;
  try {
    body = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
  } catch {
    return { ok: false, reason: 'bad-json' };
  }
  const key = String(body?.k || '');
  const pv = body?.pv;
  if (!/^[A-Za-z0-9_-]{10,40}$/.test(key) || !pv || !ID_RE.test(pv.id || '') || !ID_RE.test(pv.vid || '') || !ID_RE.test(pv.sid || '')) {
    return { ok: false, reason: 'bad-payload' };
  }
  if (isBot(userAgent)) return { ok: false, reason: 'bot' };

  const site = await siteForKey(key);
  if (!site) return { ok: false, reason: 'unknown-key' };
  if (!site.enabled) return { ok: false, reason: 'disabled' };

  let url;
  try {
    url = new URL(String(pv.u || ''));
  } catch {
    return { ok: false, reason: 'bad-url' };
  }
  const pageHost = url.hostname.toLowerCase().replace(/^www\./, '');
  const hostOk = site.host && (pageHost === site.host || pageHost.endsWith(`.${site.host}`));
  if (!hostOk && !site.anyHost) return { ok: false, reason: 'other-domain' };

  const now = new Date();
  const local = localParts(now, site.timezone);
  const traffic = classifyTraffic(pv.lq, pv.sr, pageHost, userAgent);
  const ua = parseUserAgent(userAgent);
  const tz = str(pv.tz, 64);
  const lang = str(pv.lang, 20);
  // City from the IP (looked up in memory; the IP itself is never saved)
  const geo = lookupIp(ip);
  const meta = pv.m && typeof pv.m === 'object' ? pv.m : {};
  const perf = pv.pf && typeof pv.pf === 'object' ? pv.pf : {};
  const path = (url.pathname + (url.search && !/^\?(utm_|gclid|fbclid)/.test(url.search) ? url.search : '')).slice(0, 700) || '/';
  const cls = perf.cls === undefined || perf.cls === null || !Number.isFinite(Number(perf.cls)) ? null : Math.min(Math.max(Number(perf.cls), 0), 9999);

  await prisma.$executeRaw`
    INSERT INTO site_pageviews (
      websiteId, id, date, hour, weekday, ts, updatedAt, visitorId, sessionId, newVisitor, entry, seq,
      path, title, refHost, referrer, channel, source, medium, campaign, term,
      country, city, region, language, timezone, device, browser, os, screen, contentType, contentGroup, author,
      engagedMs, maxScroll, clicks, rageClicks, deadClicks, errors, outbound, forms, downloads, contacts, copies, quickExit,
      ttfbMs, fcpMs, lcpMs, inpMs, cls, loadMs
    ) VALUES (
      ${site.websiteId}, ${pv.id}, ${local.date}, ${local.hour}, ${local.weekday}, ${now}, ${now}, ${pv.vid}, ${pv.sid},
      ${!!pv.nv}, ${!!pv.en}, ${int(pv.sq, 30000) || 1},
      ${path}, ${str(pv.t, 300)}, ${traffic.refHost}, ${traffic.referrer}, ${traffic.channel}, ${traffic.source}, ${traffic.medium},
      ${traffic.campaign}, ${traffic.term},
      ${geo?.country || countryFrom(tz, lang)}, ${geo?.city || null}, ${geo?.region || null}, ${lang}, ${tz}, ${ua.device}, ${ua.browser}, ${ua.os}, ${str(pv.sc, 15)},
      ${str(meta.type, 40)}, ${str(meta.group, 255)}, ${str(meta.author, 100)},
      ${int(pv.e, 4 * 3600 * 1000)}, ${int(pv.s, 100)}, ${int(pv.c, 30000)}, ${int(pv.rc, 30000)}, ${int(pv.dc, 30000)},
      ${int(pv.er, 30000)}, ${int(pv.ob, 30000)}, ${int(pv.fm, 30000)}, ${int(pv.dl, 30000)}, ${int(pv.ct, 30000)}, ${int(pv.cp, 30000)}, ${!!pv.qe},
      ${optInt(perf.ttfb, 600000)}, ${optInt(perf.fcp, 600000)}, ${optInt(perf.lcp, 600000)}, ${optInt(perf.inp, 600000)}, ${cls}, ${optInt(perf.load, 600000)}
    )
    ON DUPLICATE KEY UPDATE
      updatedAt = VALUES(updatedAt),
      city = COALESCE(city, VALUES(city)),
      region = COALESCE(region, VALUES(region)),
      engagedMs = GREATEST(engagedMs, VALUES(engagedMs)),
      maxScroll = GREATEST(maxScroll, VALUES(maxScroll)),
      clicks = GREATEST(clicks, VALUES(clicks)),
      rageClicks = GREATEST(rageClicks, VALUES(rageClicks)),
      deadClicks = GREATEST(deadClicks, VALUES(deadClicks)),
      errors = GREATEST(errors, VALUES(errors)),
      outbound = GREATEST(outbound, VALUES(outbound)),
      forms = GREATEST(forms, VALUES(forms)),
      downloads = GREATEST(downloads, VALUES(downloads)),
      contacts = GREATEST(contacts, VALUES(contacts)),
      copies = GREATEST(copies, VALUES(copies)),
      quickExit = VALUES(quickExit),
      ttfbMs = COALESCE(VALUES(ttfbMs), ttfbMs),
      fcpMs = COALESCE(VALUES(fcpMs), fcpMs),
      lcpMs = COALESCE(VALUES(lcpMs), lcpMs),
      inpMs = COALESCE(VALUES(inpMs), inpMs),
      cls = COALESCE(VALUES(cls), cls),
      loadMs = COALESCE(VALUES(loadMs), loadMs)`;

  // Interactions sent with this update
  const events = (Array.isArray(body.ev) ? body.ev : [])
    .slice(0, 40)
    .filter((e) => e && EVENT_TYPES.has(e.t))
    .map((e) => {
      const v = Number(e.v);
      return Prisma.sql`(${site.websiteId}, ${local.date}, ${now}, ${pv.sid}, ${pv.id}, ${path}, ${e.t}, ${str(e.l, 500)}, ${str(e.g, 500)}, ${Number.isFinite(v) ? Math.max(Math.min(v, 999999999999), -999999999999) : null})`;
    });
  if (events.length) {
    await prisma.$executeRaw`
      INSERT INTO site_events (websiteId, date, ts, sessionId, pageviewId, path, type, label, target, value)
      VALUES ${Prisma.join(events)}`;
  }

  // "Last data received", written at most once a minute per website
  if (!site.seenAt || now - site.seenAt > 60000) {
    site.seenAt = now.getTime();
    try {
      await prisma.$executeRaw`UPDATE site_tracking_keys SET lastSeenAt = ${now} WHERE websiteId = ${site.websiteId}`;
    } catch (err) {
      site.seenAt = 0;
      logger.warn(`Own tracking: could not update last seen: ${err.message}`);
    }
  }
  cleanupOld().catch((err) => logger.warn(`Own tracking cleanup failed: ${err.message}`));
  return { ok: true };
}
