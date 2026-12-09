// backend/src/config/schemaUpgrades.js
// Small, safe database changes applied automatically at startup, so a hosted
// database (where running `prisma db push` is awkward) gets new columns too.
// Each step checks first and only adds what is missing; nothing is dropped.

import prisma from './database.js';
import logger from '../utils/logger.js';

const COLUMNS = [
  { table: 'memberships', column: 'allowedPages', definition: 'TEXT NULL' },
  {
    table: 'users',
    column: 'mustChangePassword',
    definition: 'BOOLEAN NOT NULL DEFAULT false',
  },
];

export async function applySchemaUpgrades() {
  for (const { table, column, definition } of COLUMNS) {
    const rows = await prisma.$queryRaw`
      SELECT COUNT(*) AS n FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${table} AND COLUMN_NAME = ${column}`;
    if (Number(rows[0]?.n) > 0) continue;

    // Identifiers come from the fixed list above, never from input
    await prisma.$executeRawUnsafe(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
    logger.info(`Database: added column ${table}.${column}`);
  }
}
