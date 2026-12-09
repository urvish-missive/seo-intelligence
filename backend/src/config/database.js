// backend/src/config/database.js
// Prisma Client singleton.

import { PrismaClient } from '@prisma/client';
import { env } from './environment.js';

// Pseudo-users for background work (scheduled syncs etc.). They are not rows in
// the users table, so audit entries made by them are saved with no user.
const SYSTEM_USER_IDS = new Set(['automated-scheduler', 'system-scheduler']);
const withoutSystemUser = (data) =>
  data && SYSTEM_USER_IDS.has(data.userId) ? { ...data, userId: null } : data;

function createClient() {
  return new PrismaClient({
    // Built from DB_* parts when those are used (see config/environment.js)
    datasources: { db: { url: env.DATABASE_URL } },
    log: ['warn', 'error'],
  }).$extends({
    query: {
      auditLog: {
        create({ args, query }) {
          return query({ ...args, data: withoutSystemUser(args.data) });
        },
        createMany({ args, query }) {
          const data = Array.isArray(args.data) ? args.data.map(withoutSystemUser) : withoutSystemUser(args.data);
          return query({ ...args, data });
        },
      },
    },
  });
}

const globalForPrisma = globalThis;

const prisma = globalForPrisma.prisma ?? createClient();

if (env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

export { prisma };
export default prisma;
