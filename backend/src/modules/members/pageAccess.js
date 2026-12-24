// backend/src/modules/members/pageAccess.js
// App pages a member can be limited to. Keys match the frontend's page list.

export const APP_PAGES = [
  'overview', 'charts', 'insights', 'ai-search', 'tracker', 'selected-pages', 'blog', 'site-tracking', 'clients', 'websites',
  'ai-assistant', 'reports', 'integrations', 'members',
];

// Stored as JSON text; null means "every page the role allows"
export function parseAllowedPages(raw) {
  if (!raw) return null;
  try {
    const list = JSON.parse(raw);
    // "own-analytics" was merged into Own Tracking ("site-tracking")
    return Array.isArray(list) ? [...new Set(list.map((p) => (p === 'own-analytics' ? 'site-tracking' : p)))].filter((p) => APP_PAGES.includes(p)) : null;
  } catch {
    return null;
  }
}

export function serializeAllowedPages(list) {
  if (!Array.isArray(list)) return null;
  const clean = [...new Set(list.map((p) => (p === 'own-analytics' ? 'site-tracking' : p)))].filter((p) => APP_PAGES.includes(p));
  return clean.length === APP_PAGES.length ? null : JSON.stringify(clean);
}

// ── Account types: Super Admin, or Member (access = assigned clients + allowed pages) ──

export const MEMBER_ROLE_SLUG = 'member';

// Everything a Member could ever need; trimmed to their allowed pages at sign-in
export const MEMBER_PERMISSIONS = [
  'workspace.view', 'clients.view', 'websites.view', 'seo.view', 'seo.analyse',
  'reports.view', 'reports.create', 'reports.export', 'reports.schedule',
  'ai.chat', 'ai.analyse', 'integrations.view', 'integrations.sync', 'members.view',
];

const DATA = ['workspace.view', 'clients.view', 'websites.view', 'seo.view', 'seo.analyse'];
const PAGE_PERMISSIONS = {
  overview: DATA,
  charts: DATA,
  insights: DATA,
  'ai-search': DATA,
  'selected-pages': DATA,
  tracker: DATA,
  blog: DATA,
  'site-tracking': DATA,
  clients: DATA,
  websites: DATA,
  reports: [...DATA, 'reports.view', 'reports.create', 'reports.export', 'reports.schedule'],
  'ai-assistant': [...DATA, 'ai.chat', 'ai.analyse'],
  integrations: ['workspace.view', 'clients.view', 'websites.view', 'integrations.view', 'integrations.sync'],
  members: ['workspace.view', 'members.view'],
};

export const isSuperAdminSlug = (slug) => slug === 'super_admin' || slug === 'SUPER_ADMIN';

// A member's real permissions: what their role grants, limited to what their pages need.
// Super Admins keep everything.
export function effectivePermissions(rolePermissions, allowedPages, roleSlug) {
  if (isSuperAdminSlug(roleSlug) || !Array.isArray(allowedPages)) return rolePermissions;
  const allowed = new Set(['workspace.view']);
  for (const page of allowedPages) for (const p of PAGE_PERMISSIONS[page] || []) allowed.add(p);
  return rolePermissions.filter((p) => allowed.has(p));
}

/**
 * Website pages a member may see: { [websiteId]: ['https://site.com/page', ...] }.
 * A website missing from the map (or null overall) = every page of that website.
 */
export function parseAllowedUrls(raw) {
  if (!raw) return null;
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out = {};
    for (const [websiteId, urls] of Object.entries(v)) {
      if (Array.isArray(urls) && urls.length) out[websiteId] = urls.map(String);
    }
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

export function serializeAllowedUrls(map) {
  const clean = parseAllowedUrls(map);
  return clean ? JSON.stringify(clean) : null;
}
