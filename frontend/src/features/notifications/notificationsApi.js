// frontend/src/features/notifications/notificationsApi.js
// Per-client email reports (daily / weekly / monthly) and alerts.
import { baseApi } from '../api/baseApi.js';

const base = ({ workspaceId, clientId }) => `/workspaces/${workspaceId}/clients/${clientId}/notifications`;

export const notificationsApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getClientNotifications: builder.query({
      query: (args) => base(args),
      providesTags: (r, e, { clientId }) => [{ type: 'Client', id: `notify-${clientId}` }],
    }),
    updateClientNotifications: builder.mutation({
      query: ({ workspaceId, clientId, ...body }) => ({ url: base({ workspaceId, clientId }), method: 'PUT', body }),
      invalidatesTags: (r, e, { clientId }) => [{ type: 'Client', id: `notify-${clientId}` }],
    }),
    previewClientReport: builder.query({
      query: ({ workspaceId, clientId, period }) => ({ url: `${base({ workspaceId, clientId })}/preview`, params: { period } }),
    }),
    sendClientReport: builder.mutation({
      query: ({ workspaceId, clientId, period, to }) => ({ url: `${base({ workspaceId, clientId })}/send`, method: 'POST', body: { period, to } }),
    }),
    checkClientAlerts: builder.query({
      query: (args) => `${base(args)}/alerts/check`,
    }),
  }),
});

export const {
  useGetClientNotificationsQuery,
  useUpdateClientNotificationsMutation,
  useLazyPreviewClientReportQuery,
  useSendClientReportMutation,
  useLazyCheckClientAlertsQuery,
} = notificationsApi;
