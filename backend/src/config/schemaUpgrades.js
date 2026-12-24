// backend/src/config/schemaUpgrades.js
// Small, safe database changes applied automatically at startup, so a hosted
// database (where running `prisma db push` is awkward) gets new columns too.
// Each step checks first and only adds what is missing; nothing is dropped.

import prisma from './database.js';
import logger from '../utils/logger.js';
import { MEMBER_ROLE_SLUG, MEMBER_PERMISSIONS } from '../modules/members/pageAccess.js';

const COLUMNS = [
  { table: 'memberships', column: 'allowedPages', definition: 'TEXT NULL' },
  { table: 'memberships', column: 'allowedUrls', definition: 'TEXT NULL' },
  {
    table: 'users',
    column: 'mustChangePassword',
    definition: 'BOOLEAN NOT NULL DEFAULT false',
  },
  // Own tracking: visitor city and region (looked up from the IP, which is not stored)
  { table: 'site_pageviews', column: 'city', definition: 'VARCHAR(100) NULL' },
  { table: 'site_pageviews', column: 'region', definition: 'VARCHAR(100) NULL' },
  // Own tracking: each form submission once (browser and server reports merge), and how it was confirmed
  { table: 'site_events', column: 'submissionId', definition: 'VARCHAR(40) NULL' },
  { table: 'site_events', column: 'confirmedBy', definition: 'VARCHAR(10) NULL' },
];

// Indexes added after the table existed: { table, name, sql }
const INDEXES = [
  { table: 'site_events', name: 'site_events_site_submission_uq', sql: 'ADD UNIQUE INDEX site_events_site_submission_uq (websiteId, submissionId)' },
];

// New tables, matching prisma/schema.prisma; created only if missing
const TABLES = [
  `CREATE TABLE IF NOT EXISTS client_notification_settings (
    id VARCHAR(191) NOT NULL,
    clientId VARCHAR(191) NOT NULL,
    workspaceId VARCHAR(191) NOT NULL,
    recipients TEXT NOT NULL,
    dailyReport BOOLEAN NOT NULL DEFAULT false,
    weeklyReport BOOLEAN NOT NULL DEFAULT false,
    monthlyReport BOOLEAN NOT NULL DEFAULT false,
    alertsEnabled BOOLEAN NOT NULL DEFAULT false,
    alertTypes TEXT NULL,
    lastDailyFor VARCHAR(10) NULL,
    lastWeeklyFor VARCHAR(10) NULL,
    lastMonthlyFor VARCHAR(7) NULL,
    createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updatedAt DATETIME(3) NOT NULL,
    UNIQUE INDEX client_notification_settings_clientId_key (clientId),
    INDEX client_notification_settings_workspaceId_idx (workspaceId),
    PRIMARY KEY (id)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS alert_logs (
    id VARCHAR(191) NOT NULL,
    clientId VARCHAR(191) NOT NULL,
    websiteId VARCHAR(191) NULL,
    alertKey VARCHAR(255) NOT NULL,
    type VARCHAR(30) NOT NULL,
    message TEXT NOT NULL,
    sentAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX alert_logs_alertKey_key (alertKey),
    INDEX alert_logs_clientId_idx (clientId),
    PRIMARY KEY (id)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  // Own tracking (modules/siteTracking): one key per website, then page views and interactions
  `CREATE TABLE IF NOT EXISTS site_tracking_keys (
    websiteId VARCHAR(191) NOT NULL,
    siteKey VARCHAR(40) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT true,
    anyHost BOOLEAN NOT NULL DEFAULT false,
    createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    lastSeenAt DATETIME(3) NULL,
    UNIQUE INDEX site_tracking_keys_siteKey_key (siteKey),
    PRIMARY KEY (websiteId)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS site_pageviews (
    websiteId VARCHAR(191) NOT NULL,
    id VARCHAR(24) NOT NULL,
    date CHAR(10) NOT NULL,
    hour TINYINT NOT NULL,
    weekday TINYINT NOT NULL,
    ts DATETIME(3) NOT NULL,
    updatedAt DATETIME(3) NOT NULL,
    visitorId VARCHAR(24) NOT NULL,
    sessionId VARCHAR(24) NOT NULL,
    newVisitor BOOLEAN NOT NULL DEFAULT false,
    entry BOOLEAN NOT NULL DEFAULT false,
    seq SMALLINT NOT NULL DEFAULT 1,
    path VARCHAR(700) NOT NULL,
    title VARCHAR(300) NULL,
    refHost VARCHAR(255) NULL,
    referrer VARCHAR(700) NULL,
    channel VARCHAR(30) NOT NULL,
    source VARCHAR(255) NULL,
    medium VARCHAR(100) NULL,
    campaign VARCHAR(255) NULL,
    term VARCHAR(255) NULL,
    country CHAR(2) NULL,
    language VARCHAR(20) NULL,
    timezone VARCHAR(64) NULL,
    device VARCHAR(10) NULL,
    browser VARCHAR(30) NULL,
    os VARCHAR(30) NULL,
    screen VARCHAR(15) NULL,
    contentType VARCHAR(40) NULL,
    contentGroup VARCHAR(255) NULL,
    author VARCHAR(100) NULL,
    engagedMs INT NOT NULL DEFAULT 0,
    maxScroll TINYINT NOT NULL DEFAULT 0,
    clicks SMALLINT NOT NULL DEFAULT 0,
    rageClicks SMALLINT NOT NULL DEFAULT 0,
    deadClicks SMALLINT NOT NULL DEFAULT 0,
    errors SMALLINT NOT NULL DEFAULT 0,
    outbound SMALLINT NOT NULL DEFAULT 0,
    forms SMALLINT NOT NULL DEFAULT 0,
    downloads SMALLINT NOT NULL DEFAULT 0,
    contacts SMALLINT NOT NULL DEFAULT 0,
    copies SMALLINT NOT NULL DEFAULT 0,
    quickExit BOOLEAN NOT NULL DEFAULT false,
    ttfbMs INT NULL,
    fcpMs INT NULL,
    lcpMs INT NULL,
    inpMs INT NULL,
    cls DECIMAL(8,4) NULL,
    loadMs INT NULL,
    INDEX site_pageviews_site_date_idx (websiteId, date),
    INDEX site_pageviews_site_session_idx (websiteId, sessionId),
    INDEX site_pageviews_site_updated_idx (websiteId, updatedAt),
    PRIMARY KEY (websiteId, id)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS site_events (
    id BIGINT NOT NULL AUTO_INCREMENT,
    websiteId VARCHAR(191) NOT NULL,
    date CHAR(10) NOT NULL,
    ts DATETIME(3) NOT NULL,
    sessionId VARCHAR(24) NOT NULL,
    pageviewId VARCHAR(24) NOT NULL,
    path VARCHAR(700) NOT NULL,
    type VARCHAR(30) NOT NULL,
    label VARCHAR(500) NULL,
    target VARCHAR(500) NULL,
    value DECIMAL(14,2) NULL,
    INDEX site_events_site_date_type_idx (websiteId, date, type),
    INDEX site_events_site_ts_idx (websiteId, ts),
    PRIMARY KEY (id)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  // Blog Studio (modules/blog): a topic, its outlines and the finished blog
  `CREATE TABLE IF NOT EXISTS blog_posts (
    id VARCHAR(191) NOT NULL,
    workspaceId VARCHAR(191) NOT NULL,
    websiteId VARCHAR(191) NOT NULL,
    status VARCHAR(20) NOT NULL,
    title VARCHAR(300) NOT NULL DEFAULT '',
    keyword VARCHAR(300) NOT NULL DEFAULT '',
    reason TEXT NULL,
    evidence TEXT NULL,
    notes TEXT NULL,
    research MEDIUMTEXT NULL,
    outlines MEDIUMTEXT NULL,
    chosenOutline INT NULL,
    metaTitle VARCHAR(300) NULL,
    metaDescription VARCHAR(500) NULL,
    slug VARCHAR(300) NULL,
    article MEDIUMTEXT NULL,
    checks TEXT NULL,
    error TEXT NULL,
    jobToken VARCHAR(40) NULL,
    busySince DATETIME(3) NULL,
    model VARCHAR(100) NULL,
    inputTokens INT NOT NULL DEFAULT 0,
    outputTokens INT NOT NULL DEFAULT 0,
    costUsd DOUBLE NOT NULL DEFAULT 0,
    createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updatedAt DATETIME(3) NOT NULL,
    INDEX blog_posts_websiteId_status_idx (websiteId, status),
    PRIMARY KEY (id)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  // AI Search (modules/aiSearch): the monthly comment and AI-written summary
  `CREATE TABLE IF NOT EXISTS ai_search_months (
    workspaceId VARCHAR(191) NOT NULL,
    month CHAR(7) NOT NULL,
    note TEXT NULL,
    summary TEXT NULL,
    updatedAt DATETIME(3) NOT NULL,
    PRIMARY KEY (workspaceId, month)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  // Alerts: how each important page looked at the last check (modules/notifications/pageWatch.js)
  `CREATE TABLE IF NOT EXISTS page_watch (
    websiteId VARCHAR(191) NOT NULL,
    pageId CHAR(16) NOT NULL,
    url VARCHAR(2048) NOT NULL,
    snapshot TEXT NULL,
    state VARCHAR(20) NOT NULL DEFAULT 'ok',
    fails INT NOT NULL DEFAULT 0,
    updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (websiteId, pageId)
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
];

export async function applySchemaUpgrades() {
  for (const sql of TABLES) await prisma.$executeRawUnsafe(sql);

  for (const { table, column, definition } of COLUMNS) {
    const rows = await prisma.$queryRaw`
      SELECT COUNT(*) AS n FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${table} AND COLUMN_NAME = ${column}`;
    if (Number(rows[0]?.n) > 0) continue;

    // Identifiers come from the fixed list above, never from input
    await prisma.$executeRawUnsafe(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
    logger.info(`Database: added column ${table}.${column}`);
  }

  for (const { table, name, sql } of INDEXES) {
    const rows = await prisma.$queryRaw`
      SELECT COUNT(*) AS n FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${table} AND INDEX_NAME = ${name}`;
    if (Number(rows[0]?.n) > 0) continue;
    // Fixed list above, never from input
    await prisma.$executeRawUnsafe(`ALTER TABLE \`${table}\` ${sql}`);
    logger.info(`Database: added index ${table}.${name}`);
  }

  await applyMemberAccounts();
}

/**
 * Accounts are either Super Admin or Member. Make sure the Member role exists with its
 * permissions, and move every other account (and pending invitation) onto it.
 * Workspace owners are never changed. Safe to run on every start.
 */
async function applyMemberAccounts() {
  let role = await prisma.role.findFirst({ where: { slug: MEMBER_ROLE_SLUG, workspaceId: null } });
  if (!role) {
    role = await prisma.role.create({
      data: {
        name: 'Member',
        slug: MEMBER_ROLE_SLUG,
        description: 'Sees only the clients and pages a Super Admin assigns',
        isSystem: true,
        workspaceId: null,
      },
    });
    logger.info('Database: created the Member role');
  }

  const permissions = await prisma.permission.findMany({ where: { key: { in: MEMBER_PERMISSIONS } }, select: { id: true } });
  await prisma.rolePermission.createMany({
    data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })),
    skipDuplicates: true,
  });

  const otherRoles = (await prisma.role.findMany({
    where: { slug: { notIn: ['super_admin', 'SUPER_ADMIN', MEMBER_ROLE_SLUG] } },
    select: { id: true },
  })).map((r) => r.id);
  if (!otherRoles.length) return;

  const owners = (await prisma.workspace.findMany({ select: { ownerId: true } })).map((w) => w.ownerId);
  const moved = await prisma.membership.updateMany({
    where: { roleId: { in: otherRoles }, userId: { notIn: owners } },
    data: { roleId: role.id },
  });
  const invites = await prisma.invitation.updateMany({
    where: { roleId: { in: otherRoles } },
    data: { roleId: role.id },
  });
  if (moved.count || invites.count) {
    logger.info(`Accounts: moved ${moved.count} member(s) and ${invites.count} invitation(s) to the Member role`);
  }
}
