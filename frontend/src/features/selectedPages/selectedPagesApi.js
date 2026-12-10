// frontend/src/features/selectedPages/selectedPagesApi.js
import { baseApi } from '../api/baseApi.js';

const base = (workspaceId, websiteId) => `/workspaces/${workspaceId}/websites/${websiteId}/selected-pages`;

export const selectedPagesApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getPageChoices: builder.query({
      query: ({ workspaceId, websiteId, search }) => ({ url: `${base(workspaceId, websiteId)}/pages`, params: search ? { search } : undefined }),
    }),
    getSelectedPagesReport: builder.query({
      query: ({ workspaceId, websiteId, urls, startDate, endDate }) => ({ url: base(workspaceId, websiteId), method: 'POST', body: { urls, startDate, endDate } }),
    }),
  }),
});

export const { useGetPageChoicesQuery, useGetSelectedPagesReportQuery } = selectedPagesApi;
