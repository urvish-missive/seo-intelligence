// frontend/src/features/members/membersApi.js
import { baseApi } from '../api/baseApi.js';

export const membersApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getMembers: builder.query({
      query: (workspaceId) => `/workspaces/${workspaceId}/members`,
      providesTags: ['Members'],
    }),

    inviteMember: builder.mutation({
      query: ({ workspaceId, ...body }) => ({
        url: `/workspaces/${workspaceId}/invitations`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Invitations'],
    }),

    getInvitations: builder.query({
      query: (workspaceId) => `/workspaces/${workspaceId}/invitations`,
      providesTags: ['Invitations'],
    }),

    resendInvitation: builder.mutation({
      query: ({ workspaceId, invitationId }) => ({
        url: `/workspaces/${workspaceId}/invitations/${invitationId}/resend`,
        method: 'POST',
      }),
      invalidatesTags: ['Invitations'],
    }),

    revokeInvitation: builder.mutation({
      query: ({ workspaceId, invitationId }) => ({
        url: `/workspaces/${workspaceId}/invitations/${invitationId}`,
        method: 'DELETE',
      }),
      invalidatesTags: ['Invitations'],
    }),

    acceptInvitation: builder.mutation({
      query: ({ token, ...body }) => ({
        url: `/invitations/${token}/accept`,
        method: 'POST',
        body,
      }),
    }),

    updateMember: builder.mutation({
      query: ({ workspaceId, memberId, ...body }) => ({
        url: `/workspaces/${workspaceId}/members/${memberId}`,
        method: 'PATCH',
        body,
      }),
      invalidatesTags: ['Members'],
    }),

    // Create accounts with generated passwords (optionally emailing sign-in details)
    createAccounts: builder.mutation({
      query: ({ workspaceId, ...body }) => ({
        url: `/workspaces/${workspaceId}/members/accounts`,
        method: 'POST',
        body,
      }),
      invalidatesTags: ['Members', 'WorkspaceStats'],
    }),

    // New temporary password, emailed with the sign-in details
    sendCredentials: builder.mutation({
      query: ({ workspaceId, memberId }) => ({
        url: `/workspaces/${workspaceId}/members/${memberId}/send-credentials`,
        method: 'POST',
      }),
      invalidatesTags: ['Members'],
    }),

    // A member's client assignments and page access
    getMemberAccess: builder.query({
      query: ({ workspaceId, memberId }) => `/workspaces/${workspaceId}/members/${memberId}/access`,
      providesTags: (r, e, { memberId }) => [{ type: 'Members', id: `access-${memberId}` }],
    }),

    updateMemberAccess: builder.mutation({
      query: ({ workspaceId, memberId, ...body }) => ({
        url: `/workspaces/${workspaceId}/members/${memberId}/access`,
        method: 'PUT',
        body,
      }),
      invalidatesTags: (r, e, { memberId }) => ['Members', { type: 'Members', id: `access-${memberId}` }, { type: 'Clients', id: 'LIST' }],
    }),

    removeMember: builder.mutation({
      query: ({ workspaceId, memberId }) => ({
        url: `/workspaces/${workspaceId}/members/${memberId}`,
        method: 'DELETE',
      }),
      invalidatesTags: ['Members', 'WorkspaceStats'],
    }),
  }),
});

export const {
  useGetMembersQuery,
  useInviteMemberMutation,
  useGetInvitationsQuery,
  useResendInvitationMutation,
  useRevokeInvitationMutation,
  useAcceptInvitationMutation,
  useUpdateMemberMutation,
  useRemoveMemberMutation,
  useCreateAccountsMutation,
  useSendCredentialsMutation,
  useGetMemberAccessQuery,
  useUpdateMemberAccessMutation,
} = membersApi;
