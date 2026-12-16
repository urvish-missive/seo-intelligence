// backend/src/modules/siteTracking/collector.routes.js
// Public endpoints used by the tracking script on client websites:
//   GET  /api/v1/t/m.js  the script
//   POST /api/v1/t/c     page views and interactions (plain-text JSON, so no CORS preflight)
// Mounted before the app's CORS check and general rate limit: any website may
// call it, and the website key decides whether the data is kept.

import { Router } from 'express';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import rateLimit from 'express-rate-limit';
import logger from '../../utils/logger.js';
import { clientIp } from '../../middleware/rateLimiter.js';
import { collect, collectServerForm } from './collector.service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = fs.readFileSync(path.join(__dirname, 'tracker.client.js'), 'utf8');

const router = Router();

// Anyone may call these from any website (no cookies are used)
router.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

router.get('/m.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(SCRIPT);
});

// Generous per-visitor limit: a busy reader sends an update every 30 s plus interactions
const collectLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => clientIp(req),
  handler: (req, res) => res.status(204).end(),
});

router.post('/c', collectLimiter, express.text({ type: () => true, limit: '64kb' }), async (req, res) => {
  try {
    const result = await collect(req.body, { userAgent: req.headers['user-agent'] || '', origin: req.headers.origin || '', ip: clientIp(req) });
    if (!result.ok && result.reason !== 'bot') logger.debug(`Own tracking: dropped (${result.reason})`);
  } catch (err) {
    logger.warn(`Own tracking: could not store a hit: ${err.message}`);
  }
  // Always answer quickly and the same way, so nothing breaks on the website
  res.status(204).end();
});

// Form entries confirmed by the website's server (WordPress plugin), signed per site
router.post('/f', collectLimiter, express.json({ type: () => true, limit: '8kb' }), async (req, res) => {
  try {
    const result = await collectServerForm(req.body);
    if (!result.ok) {
      logger.debug(`Own tracking: server form report dropped (${result.reason})`);
      return res.status(result.reason === 'bad-signature' ? 403 : 400).json({ ok: false, reason: result.reason });
    }
    return res.status(204).end();
  } catch (err) {
    logger.warn(`Own tracking: could not store a server form report: ${err.message}`);
    return res.status(500).json({ ok: false });
  }
});

export default router;
