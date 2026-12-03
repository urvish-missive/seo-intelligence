// frontend/src/features/integrations/emailApi.js
// RTK Query endpoints for Workspace Email (SMTP) Integration.

import { baseApi } from '../api/baseApi.js';

const base = (workspaceId) => `/workspaces/${workspaceId}/integrations/email`;

export const emailApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getEmailConfig: builder.query({
      query: (workspaceId) => base(workspaceId),
      providesTags: ['EmailConfig'],
    }),
    saveEmailConfig: builder.mutation({
      query: ({ workspaceId, ...body }) => ({
        url: base(workspaceId),
        method: 'PUT',
        body,
      }),
      invalidatesTags: ['EmailConfig'],
    }),
    deleteEmailConfig: builder.mutation({
      query: (workspaceId) => ({
        url: base(workspaceId),
        method: 'DELETE',
      }),
      invalidatesTags: ['EmailConfig'],
    }),
    sendTestEmail: builder.mutation({
      query: ({ workspaceId, toEmail }) => ({
        url: `${base(workspaceId)}/test`,
        method: 'POST',
        body: toEmail ? { toEmail } : {},
      }),
      invalidatesTags: ['EmailConfig'],
    }),
  }),
  overrideExisting: false,
});

export const {
  useGetEmailConfigQuery,
  useSaveEmailConfigMutation,
  useDeleteEmailConfigMutation,
  useSendTestEmailMutation,
} = emailApi;
