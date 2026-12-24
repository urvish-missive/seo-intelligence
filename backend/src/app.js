// backend/src/app.js
// Express application factory.

import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/environment.js';
import { apiLimiter } from './middleware/rateLimiter.js';
import { errorHandler } from './middleware/errorHandler.js';
import logger from './utils/logger.js';

// Route modules
import healthRoutes from './modules/health/health.routes.js';
import authRoutes from './modules/auth/auth.routes.js';
import workspaceRoutes from './modules/workspaces/workspace.routes.js';
import memberRoutes from './modules/members/member.routes.js';
import roleRoutes from './modules/roles/role.routes.js';
import clientRoutes from './modules/clients/client.routes.js';
import websiteRoutes from './modules/websites/website.routes.js';
import integrationRoutes from './modules/integrations/integrations.routes.js';
import clarityRoutes from './modules/integrations/clarity/clarity.routes.js';
import bingRoutes from './modules/integrations/bing/bing.routes.js';
import gscAiRoutes from './modules/integrations/gsc/gscAi.routes.js';
import trackerRoutes from './modules/tracker/tracker.routes.js';
import aiSearchRoutes from './modules/aiSearch/aiSearch.routes.js';
import blogRoutes from './modules/blog/blog.routes.js';
import notificationRoutes from './modules/notifications/notification.routes.js';
import pagesReportRoutes from './modules/pages/pagesReport.routes.js';
import { memberWebsiteScope, memberWebsiteFromRequest } from './middleware/memberScope.js';
import emailRoutes from './modules/email/email.routes.js';
import analyticsRoutes from './modules/analytics/analytics.routes.js';
import syncRoutes from './modules/sync/sync.routes.js';
import seoAnalysisRoutes from './modules/seo-analysis/routes/seo-analysis.routes.js';
import aiRoutes from './modules/ai/routes/ai.routes.js';
import reportRoutes from './modules/reports/routes/report.routes.js';
import siteCollectorRoutes from './modules/siteTracking/collector.routes.js';
import siteTrackingRoutes from './modules/siteTracking/siteTracking.routes.js';

export function createApp() {
  const app = express();

  // Behind the hosting proxy: take the visitor's IP from X-Forwarded-For (rate limits, logs)
  const proxyHops = env.TRUST_PROXY ?? (env.NODE_ENV === 'production' ? '1' : '0');
  app.set('trust proxy', /^\d+$/.test(proxyHops) ? Number(proxyHops) : proxyHops);
  app.disable('x-powered-by');

  // ─── Security headers ───────────────────────────────────────────────
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: env.NODE_ENV === 'production' ? undefined : false,
    })
  );

  // ─── Own tracking script and collector ──────────────────────────────
  // Called by visitors' browsers on client websites, so it has its own open
  // CORS, body parser and rate limit (see modules/siteTracking/collector.routes.js)
  app.use('/api/v1/t', siteCollectorRoutes);

  // ─── CORS ───────────────────────────────────────────────────────────
  // CORS_ORIGINS (or FRONTEND_URL) plus the public app addresses, e.g. the Vercel site
  const allowedOrigins = [
    ...(env.CORS_ORIGINS ? env.CORS_ORIGINS.split(',') : [env.FRONTEND_URL]),
    ...String(env.PUBLIC_APP_URLS || '').split(','),
  ]
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  // Allow Chrome Private Network Access when a Vercel HTTPS frontend calls localhost:3001
  app.use((req, res, next) => {
    if (req.headers['access-control-request-private-network']) {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    next();
  });

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
          return callback(null, true);
        }
        return callback(new Error(`CORS blocked: Origin ${origin} not permitted.`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'ngrok-skip-browser-warning'],
      // Downloads read the file name from this header
      exposedHeaders: ['Content-Disposition'],
    })
  );

  // ─── Body parsing ───────────────────────────────────────────────────
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser(env.COOKIE_SECRET));

  // ─── Request logging ────────────────────────────────────────────────
  if (env.NODE_ENV === 'development') {
    app.use((req, res, next) => {
      logger.debug(`${req.method} ${req.path}`);
      next();
    });
  }

  // ─── Rate limiting ──────────────────────────────────────────────────
  app.use('/api', apiLimiter);

  // ─── API Routes (v1) ─────────────────────────────────────────────────
  // Members: only assigned clients' websites, and only chosen pages where limited
  app.use('/api/v1/workspaces/:workspaceId/websites/:websiteId', memberWebsiteScope);
  app.use('/api/v1/workspaces/:workspaceId/reports', memberWebsiteFromRequest);
  app.use('/api/v1/workspaces/:workspaceId/ai', memberWebsiteFromRequest);
  app.use('/api/v1', healthRoutes);
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/workspaces', workspaceRoutes);
  app.use('/api/v1', memberRoutes);
  app.use('/api/v1', roleRoutes);
  app.use('/api/v1', clientRoutes);
  app.use('/api/v1', websiteRoutes);
  app.use('/api/v1', integrationRoutes);
  app.use('/api/v1', clarityRoutes);
  app.use('/api/v1', bingRoutes);
  app.use('/api/v1', gscAiRoutes);
  app.use('/api/v1', trackerRoutes);
  app.use('/api/v1', aiSearchRoutes);
  app.use('/api/v1', blogRoutes);
  app.use('/api/v1', notificationRoutes);
  app.use('/api/v1', pagesReportRoutes);
  app.use('/api/v1', emailRoutes);
  app.use('/api/v1', analyticsRoutes);
  app.use('/api/v1', syncRoutes);
  app.use('/api/v1', seoAnalysisRoutes);
  app.use('/api/v1', aiRoutes);
  app.use('/api/v1', siteTrackingRoutes);
  app.use('/api/v1/workspaces/:workspaceId/reports', reportRoutes);

  // 404 handler
  app.use((req, res) => {
    res.status(404).json({
      success: false,
      message: `Route ${req.method} ${req.path} not found`,
    });
  });

  // ─── Error handler (must be last) ───────────────────────────────────
  app.use(errorHandler);

  return app;
}

export default createApp;
