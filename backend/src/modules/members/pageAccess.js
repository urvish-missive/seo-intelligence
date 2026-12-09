// backend/src/modules/members/pageAccess.js
// App pages a member can be limited to. Keys match the frontend's page list.

export const APP_PAGES = [
  'overview', 'charts', 'insights', 'tracker', 'clients', 'websites',
  'ai-assistant', 'reports', 'integrations', 'members',
];

// Stored as JSON text; null means "every page the role allows"
export function parseAllowedPages(raw) {
  if (!raw) return null;
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((p) => APP_PAGES.includes(p)) : null;
  } catch {
    return null;
  }
}

export function serializeAllowedPages(list) {
  if (!Array.isArray(list)) return null;
  const clean = [...new Set(list)].filter((p) => APP_PAGES.includes(p));
  return clean.length === APP_PAGES.length ? null : JSON.stringify(clean);
}
