// backend/src/services/sync/syncLock.service.js
// Lock that stops the same website + provider from syncing twice at once.
// Stored in MySQL (table app_locks) with an expiry, so a crash mid-sync never
// blocks that website for longer than the lock's lifetime.

import prisma from '../../config/database.js';
import logger from '../../utils/logger.js';

const DEFAULT_LOCK_TTL_SECONDS = 300; // 5 minutes max lock duration

const keyFor = (websiteId, provider) => `lock:sync:${websiteId}:${String(provider).toUpperCase()}`;

async function setConnectionStatus(websiteId, provider, from, to) {
  await prisma.integrationConnection
    .updateMany({ where: { websiteId, integrationType: String(provider).toUpperCase(), ...(from ? { status: from } : {}) }, data: { status: to } })
    .catch((err) => logger.warn(`Could not set ${provider} connection status to ${to}: ${err.message}`));
}

export class SyncLockService {
  /**
   * Try to take the lock for a website and provider.
   * @returns {Promise<{ acquired: boolean, lockKey: string, lockId: string|null, source: 'database' }>}
   */
  async acquireLock(websiteId, provider, ttlSeconds = DEFAULT_LOCK_TTL_SECONDS) {
    const lockKey = keyFor(websiteId, provider);
    const lockId = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

    // Take it if free or expired, in one statement so two workers can't both win
    const taken = await prisma.$executeRaw`
      INSERT INTO app_locks (\`key\`, owner, expires_at) VALUES (${lockKey}, ${lockId}, ${expiresAt})
      ON DUPLICATE KEY UPDATE
        owner = IF(expires_at < NOW(3), VALUES(owner), owner),
        expires_at = IF(expires_at < NOW(3), VALUES(expires_at), expires_at)`;
    const row = taken ? await prisma.appLock.findUnique({ where: { key: lockKey } }) : null;
    if (row?.owner !== lockId) return { acquired: false, lockKey, lockId: null, source: 'database' };

    await setConnectionStatus(websiteId, provider, null, 'SYNCING');
    return { acquired: true, lockKey, lockId, source: 'database' };
  }

  /** Release the lock (only if we still own it) and mark the connection connected again. */
  async releaseLock(websiteId, provider, lockId) {
    const lockKey = keyFor(websiteId, provider);
    await prisma.appLock
      .deleteMany({ where: { key: lockKey, ...(lockId ? { owner: lockId } : {}) } })
      .catch((err) => logger.warn(`Failed to release sync lock: ${err.message}`));
    await setConnectionStatus(websiteId, provider, 'SYNCING', 'CONNECTED');
  }
}

export const syncLockService = new SyncLockService();
export default syncLockService;
