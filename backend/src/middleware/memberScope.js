// backend/src/middleware/memberScope.js
// What a Member may see: only websites of their assigned clients, and — where a
// Super Admin chose specific pages — only those pages of that website.
// Super Admins see everything.

import prisma from '../config/database.js';
import { verifyAccessToken } from '../modules/auth/auth.utils.js';
import { ForbiddenError } from './errorHandler.js';
import { isSuperAdminSlug, parseAllowedUrls } from '../modules/members/pageAccess.js';

class PageRestrictedError extends ForbiddenError {
  constructor() {
    super('You have access to specific pages of this website only. Open Selected Pages or Content tracker to see them.');
    this.code = 'PAGE_RESTRICTED';
    this.errors = { code: 'PAGE_RESTRICTED' };
  }
}

function readToken(req) {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.split(' ')[1];
  return req.cookies?.access_token || req.query?.token || null;
}

/** Websites (ids) a user may see in a workspace and their page limits; null ids = all. */
export async function memberVisibility(userId, role, workspaceId) {
  if (isSuperAdminSlug(role)) return { all: true, websiteIds: null, allowedUrls: null };
  const [assignments, membership] = await Promise.all([
    prisma.clientMember.findMany({ where: { userId, client: { workspaceId } }, select: { clientId: true } }),
    prisma.membership.findFirst({ where: { userId, workspaceId }, select: { allowedUrls: true } }),
  ]);
  const websites = await prisma.website.findMany({
    where: { workspaceId, clientId: { in: assignments.map((a) => a.clientId) } },
    select: { id: true },
  });
  return { all: false, websiteIds: websites.map((w) => w.id), allowedUrls: parseAllowedUrls(membership?.allowedUrls) || {} };
}

// Website routes a page-limited member may still use (path after /websites/:websiteId)
const PAGE_LIMITED_ROUTES = [
  { method: 'GET', re: /^\/?$/ }, // the website itself (name, domain)
  { method: 'GET', re: /^\/tracker\/?$/ },
  { method: 'GET', re: /^\/tracker\/export\.xlsx$/ },
  { method: 'POST', re: /^\/tracker\/export\.xlsx$/ },
  { method: 'GET', re: /^\/selected-pages\/pages\/?$/ },
  { method: 'POST', re: /^\/selected-pages\/?$/ },
];

/**
 * Mounted on /api/v1/workspaces/:workspaceId/websites/:websiteId. Blocks members from
 * websites of clients they aren't assigned to, and from site-wide data where they only
 * have specific pages. Sets req.memberPageUrls for routes that filter by page.
 * Requests without a valid token pass through; the route's own auth rejects them.
 */
export async function memberWebsiteScope(req, res, next) {
  return scopeWebsite(req, next, req.params.websiteId, true);
}

/**
 * For routes that take the website in the body or query string (reports, AI chat):
 * the same rules, but there are no page-level views there, so a page-limited website
 * is refused.
 */
export async function memberWebsiteFromRequest(req, res, next) {
  const websiteId = req.body?.websiteId || req.query?.websiteId;
  if (!websiteId) return next();
  return scopeWebsite(req, next, String(websiteId), false);
}

async function scopeWebsite(req, next, websiteId, pageRoutesAllowed) {
  try {
    const token = readToken(req);
    if (!token) return next();
    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch {
      return next();
    }
    if (isSuperAdminSlug(decoded.role)) return next();

    const workspaceId = req.params.workspaceId || decoded.workspaceId;
    const website = await prisma.website.findFirst({ where: { id: websiteId, workspaceId }, select: { clientId: true } });
    if (!website) return next(); // the route answers 404

    const assigned = await prisma.clientMember.findUnique({
      where: { clientId_userId: { clientId: website.clientId, userId: decoded.userId } },
      select: { id: true },
    });
    if (!assigned) return next(new ForbiddenError("Access denied: you are not assigned to this website's client"));

    const membership = await prisma.membership.findFirst({ where: { userId: decoded.userId, workspaceId }, select: { allowedUrls: true } });
    const urls = parseAllowedUrls(membership?.allowedUrls)?.[websiteId];
    if (urls) {
      const ok = pageRoutesAllowed && PAGE_LIMITED_ROUTES.some((r) => r.method === req.method && r.re.test(req.path));
      if (!ok) return next(new PageRestrictedError());
      req.memberPageUrls = urls;
    }
    next();
  } catch (err) {
    next(err);
  }
}
