// frontend/src/features/siteTracking/siteTrackingApi.js
// Own tracking: install code per website, and the reports from what it collects.

import { baseApi } from '../api/baseApi.js';

const base = (workspaceId, websiteId) => `/workspaces/${workspaceId}/websites/${websiteId}/site-tracking`;

export const siteTrackingApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getSiteTrackingStatus: builder.query({
      query: (workspaceId) => `/workspaces/${workspaceId}/site-tracking/status`,
      providesTags: ['WebsiteAnalytics'],
    }),
    getSiteTrackingSetup: builder.query({
      query: ({ workspaceId, websiteId }) => `${base(workspaceId, websiteId)}/setup`,
      providesTags: ['WebsiteAnalytics'],
    }),
    updateSiteTrackingSetup: builder.mutation({
      query: ({ workspaceId, websiteId, ...body }) => ({ url: `${base(workspaceId, websiteId)}/setup`, method: 'PATCH', body }),
      invalidatesTags: ['WebsiteAnalytics'],
    }),
    getSiteTrackingReport: builder.query({
      // Optional: interval (day | week | month) and filters (channel, device, page…) as extra params
      query: ({ workspaceId, websiteId, ...params }) => ({ url: `${base(workspaceId, websiteId)}/report`, params }),
      providesTags: ['WebsiteAnalytics'],
    }),
    getSiteTrackingFilters: builder.query({
      query: ({ workspaceId, websiteId, startDate, endDate }) => ({ url: `${base(workspaceId, websiteId)}/filters`, params: { startDate, endDate } }),
      providesTags: ['WebsiteAnalytics'],
    }),
    getSiteTrackingLive: builder.query({
      query: ({ workspaceId, websiteId }) => `${base(workspaceId, websiteId)}/live`,
    }),
  }),
  overrideExisting: false,
});

export const {
  useGetSiteTrackingStatusQuery,
  useGetSiteTrackingSetupQuery,
  useUpdateSiteTrackingSetupMutation,
  useGetSiteTrackingReportQuery,
  useGetSiteTrackingLiveQuery,
  useGetSiteTrackingFiltersQuery,
} = siteTrackingApi;

export const pluginZipUrl = (workspaceId, websiteId) => `${base(workspaceId, websiteId)}/wordpress-plugin.zip`;
