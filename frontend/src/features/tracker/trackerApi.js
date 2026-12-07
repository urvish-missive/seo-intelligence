// frontend/src/features/tracker/trackerApi.js
// Content tracker: tracked pages per website and their weekly Search Console numbers.

import { baseApi } from '../api/baseApi.js';

const base = (workspaceId, websiteId) => `/workspaces/${workspaceId}/websites/${websiteId}/tracker`;

export const trackerApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getTracker: builder.query({
      query: ({ workspaceId, websiteId, weeks, refresh }) => ({ url: base(workspaceId, websiteId), params: { weeks, ...(refresh ? { refresh: '1' } : {}) } }),
      providesTags: ['Tracker'],
    }),
    addTrackedPage: builder.mutation({
      query: ({ workspaceId, websiteId, ...body }) => ({ url: `${base(workspaceId, websiteId)}/pages`, method: 'POST', body }),
      invalidatesTags: ['Tracker'],
    }),
    updateTrackedPage: builder.mutation({
      query: ({ workspaceId, websiteId, pageId, ...body }) => ({ url: `${base(workspaceId, websiteId)}/pages/${pageId}`, method: 'PATCH', body }),
      invalidatesTags: ['Tracker'],
    }),
    deleteTrackedPage: builder.mutation({
      query: ({ workspaceId, websiteId, pageId }) => ({ url: `${base(workspaceId, websiteId)}/pages/${pageId}`, method: 'DELETE' }),
      invalidatesTags: ['Tracker'],
    }),
    importTrackedPages: builder.mutation({
      query: ({ workspaceId, websiteId, file, dryRun }) => ({
        url: `${base(workspaceId, websiteId)}/import`,
        method: 'POST',
        params: dryRun ? { dryRun: '1' } : {},
        body: { file },
      }),
      invalidatesTags: (r, e, { dryRun }) => (dryRun ? [] : ['Tracker']),
    }),
  }),
  overrideExisting: false,
});

export const {
  useGetTrackerQuery,
  useAddTrackedPageMutation,
  useUpdateTrackedPageMutation,
  useDeleteTrackedPageMutation,
  useImportTrackedPagesMutation,
} = trackerApi;
