// frontend/src/features/blog/blogApi.js
// Blog Studio: topics → outlines → full blog. AI steps answer at once and run in the
// background; the page asks again until the status changes.

import { baseApi } from '../api/baseApi.js';

const base = ({ workspaceId, websiteId }) => `/workspaces/${workspaceId}/websites/${websiteId}/blog`;
const post = (a) => `${base(a)}/${a.postId}`;

export const blogApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getBlogPosts: builder.query({ query: (a) => ({ url: base(a) }), providesTags: ['Blog'] }),
    getBlogPost: builder.query({ query: (a) => ({ url: post(a) }), providesTags: ['Blog'] }),
    findBlogTopics: builder.mutation({ query: (a) => ({ url: `${base(a)}/topics`, method: 'POST' }), invalidatesTags: ['Blog'] }),
    makeBlogOutlines: builder.mutation({ query: (a) => ({ url: `${post(a)}/outlines`, method: 'POST' }), invalidatesTags: ['Blog'] }),
    writeBlog: builder.mutation({ query: ({ outline, ...a }) => ({ url: `${post(a)}/write`, method: 'POST', body: { outline } }), invalidatesTags: ['Blog'] }),
    checkBlogGoogle: builder.mutation({ query: (a) => ({ url: `${post(a)}/google`, method: 'POST' }), invalidatesTags: ['Blog'] }),
    updateBlogPost: builder.mutation({ query: ({ workspaceId, websiteId, postId, ...body }) => ({ url: post({ workspaceId, websiteId, postId }), method: 'PATCH', body }), invalidatesTags: ['Blog'] }),
    changeBlogOutline: builder.mutation({ query: ({ index, was, outline, ...a }) => ({ url: `${post(a)}/outlines/${index}`, method: 'PUT', body: { was, outline } }), invalidatesTags: ['Blog'] }),
    deleteBlogPost: builder.mutation({ query: (a) => ({ url: post(a), method: 'DELETE' }), invalidatesTags: ['Blog'] }),
  }),
  overrideExisting: false,
});

export const {
  useGetBlogPostsQuery,
  useGetBlogPostQuery,
  useFindBlogTopicsMutation,
  useMakeBlogOutlinesMutation,
  useWriteBlogMutation,
  useCheckBlogGoogleMutation,
  useUpdateBlogPostMutation,
  useChangeBlogOutlineMutation,
  useDeleteBlogPostMutation,
} = blogApi;
