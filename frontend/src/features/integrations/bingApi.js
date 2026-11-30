// frontend/src/features/integrations/bingApi.js
// RTK Query endpoints for Bing Webmaster Tools: workspace accounts (API keys)
// and per-website connection. Keys are only ever sent in request bodies.

import { baseApi } from '../api/baseApi.js';

const base = (workspaceId, websiteId) => `/workspaces/${workspaceId}/websites/${websiteId}/integrations/bing`;
const accounts = (workspaceId) => `/workspaces/${workspaceId}/integrations/bing/accounts`;

export const bingApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    // ─── Accounts ───────────────────────────────────────────────────────
    getBingAccounts: builder.query({
      query: (workspaceId) => accounts(workspaceId),
      providesTags: ['BingAccounts'],
    }),
    createBingAccount: builder.mutation({
      query: ({ workspaceId, name, apiKey }) => ({ url: accounts(workspaceId), method: 'POST', body: { name, apiKey } }),
      invalidatesTags: ['BingAccounts'],
    }),
    updateBingAccount: builder.mutation({
      query: ({ workspaceId, accountId, name, apiKey }) => ({
        url: `${accounts(workspaceId)}/${accountId}`,
        method: 'PATCH',
        body: { name, apiKey },
      }),
      invalidatesTags: ['BingAccounts', 'Websites'],
    }),
    deleteBingAccount: builder.mutation({
      query: ({ workspaceId, accountId }) => ({ url: `${accounts(workspaceId)}/${accountId}`, method: 'DELETE' }),
      invalidatesTags: ['BingAccounts', 'Websites', 'WebsiteIntegrations', 'SyncSchedules'],
    }),

    // ─── Website connection ─────────────────────────────────────────────
    getBingStatus: builder.query({
      query: ({ workspaceId, websiteId }) => base(workspaceId, websiteId),
      providesTags: ['WebsiteIntegrations'],
    }),
    listBingSites: builder.mutation({
      query: ({ workspaceId, websiteId, accountId, apiKey }) => ({
        url: `${base(workspaceId, websiteId)}/sites`,
        method: 'POST',
        body: { accountId, apiKey },
      }),
    }),
    connectBing: builder.mutation({
      query: ({ workspaceId, websiteId, accountId, apiKey, accountName, siteUrl }) => ({
        url: `${base(workspaceId, websiteId)}/connect`,
        method: 'POST',
        body: { accountId, apiKey, accountName, siteUrl },
      }),
      invalidatesTags: ['WebsiteIntegrations', 'Website', 'Websites', 'BingAccounts', 'SyncStatus', 'SyncSchedules'],
    }),
    importBing: builder.mutation({
      query: ({ workspaceId, websiteId }) => ({ url: `${base(workspaceId, websiteId)}/import`, method: 'POST' }),
      invalidatesTags: ['SyncStatus', 'SyncJobs'],
    }),
    disconnectBing: builder.mutation({
      query: ({ workspaceId, websiteId }) => ({ url: base(workspaceId, websiteId), method: 'DELETE' }),
      invalidatesTags: ['WebsiteIntegrations', 'Website', 'Websites', 'BingAccounts', 'SyncStatus', 'SyncSchedules'],
    }),
  }),
  overrideExisting: false,
});

export const {
  useGetBingAccountsQuery,
  useCreateBingAccountMutation,
  useUpdateBingAccountMutation,
  useDeleteBingAccountMutation,
  useGetBingStatusQuery,
  useListBingSitesMutation,
  useConnectBingMutation,
  useImportBingMutation,
  useDisconnectBingMutation,
} = bingApi;
