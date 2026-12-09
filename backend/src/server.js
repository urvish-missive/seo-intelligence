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

async function start() {
  // Test database connection before accepting requests
  try {
    await prisma.$connect();
    logger.info('Database: Connected successfully');
  } catch (err) {
    logger.error('Database: Failed to connect', { error: err.message });
    logger.error('Ensure MySQL is running and DATABASE_URL in .env is correct.');
    process.exit(1);
  }

  warnAboutProductionSettings();

  // Background job processing (jobs are stored in MySQL)
  startSyncWorker();
  startAnalysisWorker();
  startReportWorker();

  // Initialize automated background sync scheduler
  await syncSchedulerService.initScheduler();

  const server = app.listen(env.PORT, () => {
    logger.info(`
╔════════════════════════════════════════════════════╗
║       Missive SEO Intelligence Platform            ║
║       Backend API Server                           ║
╠════════════════════════════════════════════════════╣
║  Status:   Running                                 ║
║  Port:     ${String(env.PORT).padEnd(40)}║
║  Mode:     ${env.NODE_ENV.padEnd(40)}║
║  API:      http://localhost:${env.PORT}/api/v1          ║
║  Health:   http://localhost:${env.PORT}/api/v1/health   ║
╚════════════════════════════════════════════════════╝
    `);
  });

  // Graceful shutdown (forced after 20 s so a redeploy never hangs)
  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received — shutting down gracefully`);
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
}

start();
