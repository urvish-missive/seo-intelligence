// frontend/src/features/api/baseApi.js
// RTK Query base API definition with automatic token refresh and tag invalidation.

import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import { setCredentials, clearCredentials, markPasswordChangeRequired } from '../auth/authSlice.js';

export function resolveApiBaseUrl(rawUrl, hostname = typeof window !== 'undefined' ? window.location.hostname : '') {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    // When hosted on Vercel with no separate backend deployed, target the user's local backend.
    if (/\.vercel\.app$/i.test(hostname)) return 'https://seoapi.missive.digital/api/v1';
    return '/api/v1';
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.pathname === '' || parsed.pathname === '/') {
        return `${trimmed}/api/v1`;
      }
    } catch {
      // Keep trimmed value if URL parsing fails
    }
  }
  return trimmed;
}

export const API_BASE_URL = resolveApiBaseUrl(import.meta.env?.VITE_API_BASE_URL);

// Backend reached through an ngrok tunnel (Vercel frontend, backend on your PC): without
// this header ngrok's free-plan warning page answers instead of the API.
export const API_EXTRA_HEADERS = API_BASE_URL.includes('ngrok') ? { 'ngrok-skip-browser-warning': '1' } : {};

const rawBaseQuery = fetchBaseQuery({
  baseUrl: API_BASE_URL,
  credentials: 'include',
  prepareHeaders: (headers, { getState }) => {
    for (const [k, v] of Object.entries(API_EXTRA_HEADERS)) headers.set(k, v);
    const token = getState().auth?.accessToken;
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return headers;
  },
});

let refreshPromise = null;

const baseQueryWithReauth = async (args, api, extraOptions) => {
  let result = await rawBaseQuery(args, api, extraOptions);

  const url = typeof args === 'string' ? args : args.url;
  const isAuthEndpoint =
    url?.includes('/auth/login') ||
    url?.includes('/auth/refresh') ||
    url?.includes('/auth/register');

  if (
    result.error &&
    (result.error.status === 401 || result.error.originalStatus === 401) &&
    !isAuthEndpoint
  ) {
    if (!refreshPromise) {
      refreshPromise = (async () => {
        try {
          return await rawBaseQuery(
            { url: '/auth/refresh', method: 'POST' },
            api,
            extraOptions
          );
        } finally {
          refreshPromise = null;
        }
      })();
    }

    const refreshResult = await refreshPromise;
    if (refreshResult?.data?.data) {
      api.dispatch(setCredentials(refreshResult.data.data));
      // Retry initial request with new access token
      result = await rawBaseQuery(args, api, extraOptions);
    } else {
      api.dispatch(clearCredentials());
    }
  }

  // Account still on a temporary password: the app routes to the set-password screen
  if (result.error?.status === 403 && result.error?.data?.errors?.code === 'PASSWORD_CHANGE_REQUIRED') {
    api.dispatch(markPasswordChangeRequired());
  }

  return result;
};

export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithReauth,
  tagTypes: [
    'AiSearch',
    'Auth',
    'User',
    'Workspace',
    'WorkspaceStats',
    'Members',
    'Invitations',
    'Roles',
    'Permissions',
    'Clients',
    'Client',
    'Websites',
    'Website',
    'Health',
    'GoogleAccounts',
    'WebsiteIntegrations',
    'WebsiteAnalytics',
    'ClarityConnections',
    'ClaritySnapshots',
    'ClarityCsvImports',
    'BingAccounts',
    'Tracker',
    'Blog',
    'EmailConfig',
    'SyncStatus',
    'SyncSchedules',
    'SyncJobs',
    'AIConversations',
    'AIConversation',
    'AIHealth',
    'AIConfig',
    'Reports',
    'ReportSchedules',
    'ReportBranding',
  ],
  endpoints: () => ({}),
});
