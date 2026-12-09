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
