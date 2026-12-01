// backend/src/middleware/rateLimiter.js
//
// Limits are counted per signed-in user (or per visitor IP when signed out),
// not per connection: in local/shared use every request reaches the backend
// from the Vite dev proxy on 127.0.0.1, which would otherwise make all users
// share a single allowance.

import rateLimit from 'express-rate-limit';
import { env } from '../config/environment.js';
import { verifyAccessToken } from '../modules/auth/auth.utils.js';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * The visitor's real IP. Forwarded headers are only trusted when the request
 * came from this machine (the Vite proxy / Cloudflare tunnel); a direct
 * request from elsewhere can't fake its IP with a header.
 */
export function clientIp(req) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!LOOPBACK.has(ip)) return ip;
  const cf = req.headers['cf-connecting-ip'];
  if (cf) return String(cf).trim();
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return ip;
}

/** Signed-in user id from a valid access token, else null. */
function userIdFrom(req) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : req.cookies?.access_token;
  if (!token) return null;
  try {
    return verifyAccessToken(token)?.userId || null;
  } catch {
    return null;
  }
}

// General API rate limiter: per user when signed in, per IP otherwise
export const apiLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX_REQUESTS,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const userId = userIdFrom(req);
    return userId ? `user:${userId}` : `ip:${clientIp(req)}`;
  },
  message: {
    success: false,
    message: 'Too many requests. Please try again later.',
  },
  skip: (req) => req.path === '/api/v1/health',
});

// Strict limiter for auth endpoints, per visitor IP
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `ip:${clientIp(req)}`,
  message: {
    success: false,
    message: 'Too many authentication attempts. Please try again in 15 minutes.',
  },
});
