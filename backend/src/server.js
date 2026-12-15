// backend/src/server.js
// HTTP server entry point.

import { createApp } from './app.js';
import { env } from './config/environment.js';
import prisma from './config/database.js';
import { startSyncWorker, closeSyncWorker } from './workers/sync.worker.js';
import { closeSyncQueue } from './queues/sync.queue.js';
import { startAnalysisWorker, stopAnalysisWorker } from './modules/seo-analysis/workers/seo-analysis.worker.js';
import { startReportWorker, stopReportWorker } from './modules/reports/workers/report.worker.js';
import { syncSchedulerService } from './services/sync/syncScheduler.service.js';
import logger from './utils/logger.js';
import { applySchemaUpgrades } from './config/schemaUpgrades.js';
import { startGeoIp } from './modules/siteTracking/geoip.service.js';
import { startNotificationScheduler, stopNotificationScheduler } from './modules/notifications/notification.service.js';

const app = createApp();

/** Log settings that still point at a local machine when running in production. */
function warnAboutProductionSettings() {
  if (env.NODE_ENV !== 'production') return;
  const local = (v) => /localhost|127\.0\.0\.1/.test(String(v || ''));
  const warnings = [];
  if (local(env.FRONTEND_URL)) warnings.push('FRONTEND_URL points at localhost: set it to the live frontend address.');
  if (local(env.GOOGLE_REDIRECT_URI)) warnings.push('GOOGLE_REDIRECT_URI points at localhost: Google connections will fail.');
  if (!env.CROSS_SITE_COOKIES) warnings.push('CROSS_SITE_COOKIES is not true: if the frontend is on another domain, users get signed out on refresh.');
  if (local(env.OLLAMA_BASE_URL)) warnings.push('OLLAMA_BASE_URL points at localhost: AI assistant features are unavailable on this server.');
  if (!env.SMTP_HOST) warnings.push('SMTP_HOST is not set: emails only work for workspaces with their own SMTP settings.');
  for (const w of warnings) logger.warn(`[Config] ${w}`);
}

const DB_RETRY_MS = 15000;

/** user@host:port/database from DATABASE_URL, without the password, for log messages. */
function describeDatabaseTarget() {
  try {
    const u = new URL(env.DATABASE_URL);
    const pw = u.password ? 'with a password' : 'with NO password';
    return `user ${decodeURIComponent(u.username)} ${pw} at ${u.hostname}:${u.port || 3306}, database ${decodeURIComponent(u.pathname.slice(1))}`;
  } catch {
    return 'an address that is not a valid mysql:// URL (check DATABASE_URL)';
  }
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Connect to MySQL, retrying until it works (a wrong DATABASE_URL is logged, not fatal). */
async function connectDatabase(isStopping) {
  for (let attempt = 1; !isStopping(); attempt++) {
    try {
      await prisma.$connect();
      logger.info('Database: Connected successfully');
      return true;
    } catch (err) {
      // The reason goes in the message itself: hosting log viewers often show only that line
      const reason = String(err.message || err).split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
      logger.error(`Database: Failed to connect (attempt ${attempt}): ${reason} Retrying in ${DB_RETRY_MS / 1000}s.`);
      if (attempt === 1) {
        logger.error(`Database: tried ${describeDatabaseTarget()}. Check DB_HOST, DB_PORT, DB_USER, DB_PASSWORD and DB_NAME.`);
      }
      await wait(DB_RETRY_MS);
    }
  }
  return false;
}

function start() {
  warnAboutProductionSettings();

  // Listen first: hosts such as Hostinger (LiteSpeed) require listen() within a few seconds.
  // The database and background jobs start right after, without holding up the port.
  const server = app.listen(env.PORT, () => {
    // Public address when PUBLIC_API_URL is set (e.g. behind Hostinger's web server), else the local one
    const publicBase = String(env.PUBLIC_API_URL || '').replace(/\/+$/, '');
    const base = publicBase || `http://localhost:${env.PORT}`;
    logger.info(
      [
        'Missive SEO Intelligence — Backend API Server running',
        `  Mode:    ${env.NODE_ENV}`,
        `  Port:    ${env.PORT}${publicBase ? ' (internal; the web server forwards public requests here)' : ''}`,
        `  API:     ${base}/api/v1`,
        `  Health:  ${base}/api/v1/health`,
      ].join('\n')
    );
  });

  // Graceful shutdown (forced after 20 s so a redeploy never hangs)
  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received — shutting down gracefully`);
    stopNotificationScheduler();
    setTimeout(() => {
      logger.warn('Shutdown took too long; exiting now. Unfinished jobs resume on the next start.');
      process.exit(0);
    }, 20000).unref();
    server.closeIdleConnections?.();
    syncSchedulerService.stopScheduler();
    await stopReportWorker();
    await stopAnalysisWorker();
    await closeSyncWorker();
    await closeSyncQueue();

    server.close(async () => {
      await prisma.$disconnect();
      logger.info('Database disconnected and background processors stopped');
      process.exit(0);
    });
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled rejection:', { reason });
  });

  process.on('uncaughtException', (err) => {
    logger.error('Uncaught exception:', { error: err.message, stack: err.stack });
    process.exit(1);
  });

  // Database, then background job processing (jobs are stored in MySQL)
  (async () => {
    if (!(await connectDatabase(() => shuttingDown))) return;
    await applySchemaUpgrades().catch((err) =>
      logger.error(`Database: automatic schema upgrade failed: ${err.message}`)
    );
    // Own tracking: visitor city database (downloads in the background if missing)
    startGeoIp().catch((err) => logger.warn(`Own tracking: city lookup not started: ${err.message}`));
    startSyncWorker();
    startAnalysisWorker();
    startReportWorker();
    // BACKGROUND_SCHEDULES=off (for a local copy): no automatic syncs or client
    // emails, so it never uses the live site's API quotas or emails clients.
    // Manual syncs and reports still work.
    if (String(process.env.BACKGROUND_SCHEDULES || '').toLowerCase() === 'off') {
      logger.info('Automatic syncs and client emails are off (BACKGROUND_SCHEDULES=off)');
    } else {
      await syncSchedulerService.initScheduler();
      startNotificationScheduler();
    }
  })().catch((err) => logger.error('Background startup failed', { error: err.message, stack: err.stack }));
}

start();
