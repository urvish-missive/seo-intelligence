// frontend/src/features/aiSearch/aiSearchApi.js
// AI Search: all websites ranked by Google clicks, Google's AI answers and AI visits.
// "live" asks Google while you wait, so it is separate from the quick stored numbers.

import { baseApi } from '../api/baseApi.js';

const base = (workspaceId) => `/workspaces/${workspaceId}/ai-search`;
const params = (month) => (month ? { month } : {});

export const aiSearchApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getAiSearch: builder.query({ query: ({ workspaceId, month }) => ({ url: base(workspaceId), params: params(month) }) }),
    getAiSearchLive: builder.query({ query: ({ workspaceId, month }) => ({ url: `${base(workspaceId)}/live`, params: params(month) }), providesTags: ['AiSearch'] }),
    saveAiSearchNote: builder.mutation({ query: ({ workspaceId, month, note }) => ({ url: `${base(workspaceId)}/${month}/note`, method: 'PUT', body: { note } }), invalidatesTags: ['AiSearch'] }),
    writeAiSearchSummary: builder.mutation({ query: ({ workspaceId, month }) => ({ url: `${base(workspaceId)}/${month}/summary`, method: 'POST' }), invalidatesTags: ['AiSearch'] }),
  }),
  overrideExisting: false,
});

export const { useGetAiSearchQuery, useGetAiSearchLiveQuery, useSaveAiSearchNoteMutation, useWriteAiSearchSummaryMutation } = aiSearchApi;
