// backend/src/modules/siteTracking/geoip.service.js
// Visitor city for Own Tracking, looked up on this server from the free
// "DB-IP IP to City Lite" database (CC BY 4.0, https://db-ip.com). The IP
// address is only used in memory for the lookup: it is never stored, logged or
// sent anywhere. Only the city, region and country are saved.
//
// The database (~130 MB) is downloaded on start when missing, and refreshed
// once a month (DB-IP publishes a new file at the start of each month).
// Settings:  GEOIP=off            turn city lookup off
//            GEOIP_DIR=/some/dir  where to keep the file (default backend/data/geoip)

import fs from 'fs';
import path from 'path';
import https from 'https';
import zlib from 'zlib';
import net from 'net';
import { pipeline } from 'stream/promises';
import { fileURLToPath } from 'url';
import maxmind from 'maxmind';
import logger from '../../utils/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = process.env.GEOIP_DIR || path.resolve(__dirname, '../../../data/geoip');
const FILE = path.join(DIR, 'dbip-city-lite.mmdb');
const STAMP = path.join(DIR, 'dbip-city-lite.month');
const DAY = 24 * 60 * 60 * 1000;

let reader = null;
let downloading = null;
let timer = null;

const enabled = () => String(process.env.GEOIP || '').toLowerCase() !== 'off';
const monthOf = (d) => d.toISOString().slice(0, 7);

function isPublicIp(ip) {
  if (!ip || !net.isIP(ip)) return false;
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return !(a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224);
  }
  const v = ip.toLowerCase();
  return !(v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v === '::');
}

const normaliseIp = (ip) => String(ip || '').trim().replace(/^::ffff:/i, '');

/** { city, region, country } for an IP, or null. The IP is not kept. */
export function lookupIp(rawIp) {
  if (!reader) return null;
  const ip = normaliseIp(rawIp);
  if (!isPublicIp(ip)) return null;
  try {
    const r = reader.get(ip);
    if (!r) return null;
    const city = r.city?.names?.en || null;
    const region = r.subdivisions?.[0]?.names?.en || null;
    const country = r.country?.iso_code || null;
    return city || region || country ? { city: city?.slice(0, 100) || null, region: region?.slice(0, 100) || null, country } : null;
  } catch {
    return null;
  }
}

async function load() {
  if (!fs.existsSync(FILE)) return false;
  try {
    reader = await maxmind.open(FILE);
    return true;
  } catch (err) {
    logger.warn(`Own tracking: city database could not be opened (${err.message})`);
    return false;
  }
}

function get(url, redirects = 3) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'seo-intelligence-geoip/1.0' }, timeout: 60000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        resolve(get(new URL(res.headers.location, url).toString(), redirects - 1));
      } else if (res.statusCode === 200) resolve(res);
      else {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
      }
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

/** Download this month's file (or last month's if this month's isn't out yet). */
async function download() {
  fs.mkdirSync(DIR, { recursive: true });
  const now = new Date();
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  let lastErr;
  for (const month of [monthOf(now), monthOf(last)]) {
    const tmp = `${FILE}.${process.pid}.tmp`;
    try {
      const res = await get(`https://download.db-ip.com/free/dbip-city-lite-${month}.mmdb.gz`);
      await pipeline(res, zlib.createGunzip(), fs.createWriteStream(tmp));
      await maxmind.open(tmp); // make sure the file is readable before using it
      fs.renameSync(tmp, FILE);
      fs.writeFileSync(STAMP, month);
      logger.info(`Own tracking: city database updated (DB-IP ${month})`);
      return true;
    } catch (err) {
      lastErr = err;
      fs.rmSync(tmp, { force: true });
    }
  }
  throw lastErr;
}

async function refreshIfNeeded() {
  if (downloading) return downloading;
  const have = fs.existsSync(STAMP) ? fs.readFileSync(STAMP, 'utf8').trim() : null;
  if (fs.existsSync(FILE) && have === monthOf(new Date())) return false;
  // Before the 3rd, last month's file is fine (the new one may not be out yet)
  if (fs.existsSync(FILE) && new Date().getUTCDate() < 3) return false;
  downloading = download()
    .then(async () => {
      reader = null;
      await load();
      return true;
    })
    .catch((err) => {
      logger.warn(`Own tracking: city database download failed (${err.message}); visitor cities are skipped until it works`);
      return false;
    })
    .finally(() => {
      downloading = null;
    });
  return downloading;
}

/** Load the database and keep it up to date. Never blocks start-up. */
export async function startGeoIp() {
  if (!enabled()) {
    logger.info('Own tracking: visitor city lookup is off (GEOIP=off)');
    return;
  }
  await load();
  refreshIfNeeded();
  timer = setInterval(refreshIfNeeded, DAY);
  timer.unref?.();
}

export function stopGeoIp() {
  if (timer) clearInterval(timer);
  timer = null;
}

export const geoIpReady = () => !!reader;
