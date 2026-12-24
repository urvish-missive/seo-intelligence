// frontend/src/features/auth/pageAccess.js
// App pages a member can be limited to (keys match the backend's list).

export const APP_PAGES = [
  { key: 'overview', label: 'Overview', href: '/' },
  { key: 'charts', label: 'Compare Tool', href: '/charts' },
  { key: 'insights', label: 'Insights', href: '/insights' },
  { key: 'ai-search', label: 'AI Search', href: '/ai-search' },
  { key: 'tracker', label: 'Content tracker', href: '/tracker' },
  { key: 'blog', label: 'Blog Studio', href: '/blog' },
  { key: 'site-tracking', label: 'Own Tracking', href: '/site-tracking' },
  { key: 'clients', label: 'Clients', href: '/clients' },
  { key: 'websites', label: 'Websites', href: '/websites' },
  { key: 'ai-assistant', label: 'AI Assistant', href: '/ai-assistant' },
  { key: 'reports', label: 'Reports', href: '/reports' },
  { key: 'integrations', label: 'Integrations', href: '/settings/integrations' },
  { key: 'members', label: 'Team Members', href: '/members' },
];

// Which page a URL belongs to (null for pages that aren't limited, e.g. Roles)
export function pageKeyForPath(pathname) {
  if (pathname === '/' || pathname === '') return 'overview';
  const first = pathname.split('/')[1];
  if (first === 'settings') return pathname.startsWith('/settings/integrations') ? 'integrations' : null;
  if (first === 'integrations') return 'integrations';
  return APP_PAGES.some((p) => p.key === first) ? first : null;
}

// allowedPages null/undefined = every page
export function canOpenPage(allowedPages, key) {
  if (!key || !Array.isArray(allowedPages)) return true;
  return allowedPages.includes(key);
}

export function firstAllowedHref(allowedPages) {
  if (!Array.isArray(allowedPages)) return '/';
  return APP_PAGES.find((p) => allowedPages.includes(p.key))?.href || null;
}
