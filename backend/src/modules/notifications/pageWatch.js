// backend/src/modules/notifications/pageWatch.js
// Opens a website's most visited pages and compares them with the last time:
// deleted, broken, redirected, hidden from Google, or changed.
// What each page looked like is kept in page_watch.

import crypto from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import axios from 'axios';
import prisma from '../../config/database.js';
import logger from '../../utils/logger.js';

const TIMEOUT_MS = 15000;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT = 'Mozilla/5.0 (compatible; MissiveSEO-Monitor/1.0)';
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Addresses ───────────────────────────────────────────────────────────────
export const siteHost = (domain) => String(domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/:?#].*$/, '');

/** One key per page across sources ("/a", "https://www.site.com/a/?x=1" → same). Null if not on this website. */
export function pageKey(address, host) {
  const raw = String(address || '').trim();
  if (!host || !(raw.startsWith('/') || /^https?:\/\//i.test(raw))) return null;
  let u;
  try {
    u = new URL(raw, `https://${host}`);
  } catch {
    return null;
  }
  const h = u.hostname.replace(/^www\./, '');
  if (h !== host && !h.endsWith(`.${host}`)) return null;
  const path = u.pathname.replace(/\/+$/, '') || '/';
  const key = `${h}${path}`;
  return { key, id: sha(key).slice(0, 16), path: h === host ? u.pathname : `${h}${u.pathname}`, url: `https://${u.host}${u.pathname}` };
}

const blocked = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]]) blocked.addSubnet(ip, bits, 'ipv6');
export function isPrivateAddress(ip) {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4) return blocked.check(v4, 'ipv4');
  if (/^::ffff:/i.test(ip)) return true;
  return blocked.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');
}

/** Name lookup that refuses internal addresses, checked at the moment of connecting. */
function publicLookup(hostname, options, cb) {
  dns.lookup(hostname, { ...options, all: true }, (err, list) => {
    if (err) return cb(err);
    const ok = list.filter((a) => !isPrivateAddress(a.address));
    if (!ok.length) return cb(Object.assign(new Error('Address is not public'), { code: 'EPRIVATE' }));
    return options.all ? cb(null, ok) : cb(null, ok[0].address, ok[0].family);
  });
}
const httpAgent = new http.Agent({ lookup: publicLookup });
const httpsAgent = new https.Agent({ lookup: publicLookup });

// ── Reading a page ──────────────────────────────────────────────────────────
const decode = (s) => s.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Math.min(Number(d), 0x10ffff))).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&(?:apos|rsquo|lsquo);/g, "'").replace(/&(?:nbsp|ndash|mdash);/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const plain = (html) => decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const attr = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(2).find((x) => x !== undefined);
const tags = (html, name) => html.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) || [];

/** What matters about a page, small enough to store. */
export function readPage(html, headers = {}, finalUrl = '') {
  const clean = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ');
  const robots = tags(clean, 'meta').filter((t) => /^(robots|googlebot)$/i.test(attr(t, 'name') || '')).map((t) => attr(t, 'content') || '');
  const canonicalTag = tags(clean, 'link').find((t) => /\bcanonical\b/i.test(attr(t, 'rel') || ''));
  let canonical = null;
  try {
    canonical = canonicalTag ? new URL(decode(attr(canonicalTag, 'href') || ''), finalUrl || undefined).href : null;
  } catch {
    /* not a valid address */
  }
  // Main text without menus and footers; numbers are left out as dates and counters change by themselves
  const body = plain((/<body\b[^>]*>([\s\S]*)/i.exec(clean)?.[1] ?? clean).replace(/<(nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, ' '));
  const words = body.toLowerCase().replace(/[\d.,:;!?()"'’“”|–—-]+/g, ' ').split(/\s+/).filter(Boolean);
  // A sample of the text: two pages with the same words share most of these
  const pieces = new Set();
  for (let i = 0; i + 4 <= words.length; i++) pieces.add(sha(words.slice(i, i + 4).join(' ')).slice(0, 10));
  return {
    title: plain(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(clean)?.[1] || '').slice(0, 300),
    h1: plain(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(clean)?.[1] || '').slice(0, 300),
    noindex: /\bnoindex\b|\bnone\b/i.test([...robots, String(headers['x-robots-tag'] || '')].join(' ')),
    canonical,
    words: words.length,
    sample: [...pieces].sort().slice(0, 100),
  };
}

/** 0–1: how much of the text is still the same. */
export function sameText(a, b) {
  if (!a?.length || !b?.length) return 1;
  const both = [...new Set([...a, ...b])].sort().slice(0, Math.min(100, Math.max(a.length, b.length)));
  const A = new Set(a);
  const B = new Set(b);
  return both.filter((x) => A.has(x) && B.has(x)).length / both.length;
}

/** Page title and main text (without menus and footers), as people read it. */
export function pageText(html) {
  const clean = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ');
  return {
    title: plain(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(clean)?.[1] || '').slice(0, 300),
    text: plain((/<body\b[^>]*>([\s\S]*)/i.exec(clean)?.[1] ?? clean).replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, ' ')),
  };
}

/** Open a page. { status, finalUrl, page } or { error }. `read` turns the HTML into `page`. */
export async function openPage(url, { read = readPage } = {}) {
  let at = url;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const u = new URL(at);
    const ip = u.hostname.replace(/^\[|\]$/g, '');
    if (!/^https?:$/.test(u.protocol) || (net.isIP(ip) && isPrivateAddress(ip))) return { skip: true };
    let res;
    try {
      res = await axios.get(at, {
        httpAgent,
        httpsAgent,
        proxy: false,
        maxRedirects: 0,
        timeout: TIMEOUT_MS,
        signal: AbortSignal.timeout(TIMEOUT_MS + 5000),
        maxContentLength: MAX_BYTES,
        responseType: 'text',
        transformResponse: (x) => x,
        validateStatus: () => true,
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,*/*;q=0.8' },
      });
    } catch (err) {
      if (err.code === 'EPRIVATE' || /maxContentLength/.test(err.message)) return { skip: true };
      return { error: err.code || err.message };
    }
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      at = new URL(res.headers.location, at).href;
      continue;
    }
    const isHtml = /html/i.test(res.headers['content-type'] || 'html');
    return { status: res.status, finalUrl: at, page: res.status === 200 && isHtml ? read(String(res.data), res.headers, at) : null };
  }
  return { error: 'too many redirects' };
}

// ── Comparing ───────────────────────────────────────────────────────────────
const place = (url) => String(url || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();

/**
 * What is wrong with a page now, compared with the last good look (null on the first).
 * Returns null, or { kind, text }. kind 'down' needs a second look an hour later.
 */
export function judge(now, before, path) {
  if (now.skip) return null;
  if (now.error) return { kind: 'down', text: `${path} does not open (${now.error})` };
  if (now.status === 404 || now.status === 410) return { kind: 'deleted', text: `${path} is gone (error ${now.status}, page not found)` };
  if (now.status >= 500) return { kind: 'down', text: `${path} is broken (server error ${now.status})` };
  if (now.status !== 200) return null; // 401, 403, 429: usually a firewall refusing our check, not a broken page
  if (before && place(before.finalUrl) !== place(now.finalUrl)) return { kind: 'redirected', text: `${path} now redirects to ${now.finalUrl}` };
  if (!now.page) return null;
  const old = before?.page;
  if (!old) return null; // first look: nothing to compare with yet
  if (now.page.noindex && !old.noindex) return { kind: 'hidden', text: `${path} now tells Google not to show it (noindex)` };
  if (now.page.canonical && place(now.page.canonical) !== place(now.finalUrl) && place(now.page.canonical) !== place(old.canonical)) {
    return { kind: 'hidden', text: `${path} now tells Google to show ${now.page.canonical} instead (canonical)` };
  }
  const changes = [];
  if (old.title && now.page.title !== old.title) changes.push(now.page.title ? `title is now "${now.page.title}" (was "${old.title}")` : `the title "${old.title}" was removed`);
  if (old.h1 && now.page.h1 !== old.h1) changes.push(now.page.h1 ? `main heading is now "${now.page.h1}" (was "${old.h1}")` : `the main heading "${old.h1}" was removed`);
  if (old.words >= 50) {
    if (now.page.words < old.words * 0.5) changes.push(`most of the text is gone (${now.page.words} words, was ${old.words})`);
    else if (sameText(old.sample, now.page.sample) < 0.5) changes.push('more than half of the text was rewritten');
  }
  return changes.length ? { kind: 'changed', text: `${path}: ${changes.join('; ')}` } : null;
}

const HEAD = {
  deleted: 'Important page deleted',
  down: 'Important page not working',
  redirected: 'Important page redirected',
  hidden: 'Important page hidden from Google',
  changed: 'Important page changed',
};
const many = (kind, count) => HEAD[kind].replace('Important page', `${count} important pages`);

/** One alert per page, or one for all when several have the same problem. */
export function groupProblems(websiteId, problems, checked, today) {
  const out = [];
  for (const kind of Object.keys(HEAD)) {
    const list = problems.filter((p) => p.kind === kind);
    if (!list.length) continue;
    const alert = (items, text) => {
      const id = items.length === 1 ? items[0].id : sha(items.map((x) => x.id).sort().join()).slice(0, 16);
      return { type: 'pages', kind, paths: items.map((x) => x.path), level: kind === 'changed' ? 3 : 1, group: null, key: `page-${kind}:${websiteId}:${id}:${today}`, text, save: () => Promise.all(items.map((x) => x.save?.())) };
    };
    if (kind === 'down' && list.length === checked && checked >= 2) out.push(alert(list, `The website is down: all ${checked} important pages checked do not open. ${list[0].text}.`));
    else if (list.length > 2) out.push(alert(list, `${many(kind, list.length)}. ${list.slice(0, 5).map((x) => x.text).join('. ')}${list.length > 5 ? `. And ${list.length - 5} more` : ''}.`));
    else for (const x of list) out.push(alert([x], `${HEAD[kind]}. ${x.text}.`));
  }
  return out;
}

async function store(websiteId, p, { snapshot, state, fails }) {
  const json = snapshot ? JSON.stringify(snapshot) : null;
  await prisma.$executeRaw`
    INSERT INTO page_watch (websiteId, pageId, url, snapshot, state, fails) VALUES (${websiteId}, ${p.id}, ${p.url.slice(0, 2048)}, ${json}, ${state}, ${fails})
    ON DUPLICATE KEY UPDATE url = VALUES(url), snapshot = VALUES(snapshot), state = VALUES(state), fails = VALUES(fails)`;
}

/**
 * Check the important pages. A problem is reported once: it is remembered after its
 * email is sent (alert.save), and cleared when the page works again.
 */
export async function checkPages(website, pages, today, { dryRun = false, open = openPage, retryMs = 5000 } = {}) {
  if (!pages.length) return [];
  const rows = await prisma.$queryRaw`SELECT pageId, snapshot, state, fails FROM page_watch WHERE websiteId = ${website.id}`;
  const known = new Map(rows.map((r) => [r.pageId, { ...r, snapshot: r.snapshot ? JSON.parse(r.snapshot) : null }]));

  // Three at a time, so the check never loads the client's server
  const queue = [...pages];
  const looks = [];
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        let now = await open(p.url);
        if (now.error || now.status >= 400) {
          await pause(retryMs);
          now = await open(p.url);
        }
        looks.push({ p, now });
      }
    })
  );
  // Nothing opened at all: make sure it isn't our own connection
  if (looks.every((l) => l.now.error) && (await open('https://www.gstatic.com/generate_204')).error) {
    logger.warn('[Notifications] page check skipped: no internet connection from this server');
    return [];
  }

  const problems = [];
  for (const { p, now } of looks) {
    const old = known.get(p.id);
    const before = old?.snapshot || null;
    const found = judge(now, before, p.path);
    const good = now.status === 200 ? { finalUrl: now.finalUrl, page: now.page } : null;
    if (!found) {
      if (!dryRun && good) await store(website.id, p, { snapshot: good, state: 'ok', fails: 0 });
      continue;
    }
    // Never seen working, and no sign that real people used it: an old address that only bots still open
    if (!before && !p.proven) continue;
    if (old?.state === found.kind && !good) continue; // already reported, still the same
    const fails = found.kind === 'down' ? (old?.fails || 0) + 1 : 0;
    if (found.kind === 'down' && !dryRun) {
      await store(website.id, p, { snapshot: before, state: old?.state || 'ok', fails });
      if (fails < 2) continue; // could be a short hiccup: look again next hour
    }
    problems.push({ ...found, id: p.id, path: p.path, save: () => store(website.id, p, { snapshot: good || before, state: good ? 'ok' : found.kind, fails }) });
  }
  return groupProblems(website.id, problems, looks.length, today);
}
