// frontend/src/features/clients/clientFilterSlice.js
// The client picked in the header ("All clients" or one client), remembered per
// workspace. Pages use it to narrow their website lists and tables.

import { createSlice } from '@reduxjs/toolkit';
import { useSelector } from 'react-redux';
import { useGetWebsitesQuery } from '../websites/websitesApi.js';

const STORAGE_KEY = 'missive.activeClient';

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

const clientFilterSlice = createSlice({
  name: 'clientFilter',
  initialState: { byWorkspace: load() }, // { [workspaceId]: clientId | '' }
  reducers: {
    setActiveClient(state, action) {
      const { workspaceId, clientId } = action.payload;
      if (!workspaceId) return;
      state.byWorkspace[workspaceId] = clientId || '';
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state.byWorkspace));
      } catch {
        /* storage full or private mode */
      }
    },
  },
});

export const { setActiveClient } = clientFilterSlice.actions;
export default clientFilterSlice.reducer;

/** '' means "All clients". */
export const selectActiveClientId = (state) => {
  const wsId = state.auth.workspace?.id;
  return (wsId && state.clientFilter.byWorkspace[wsId]) || '';
};

/**
 * Websites of the workspace, narrowed to the client picked in the header.
 * Websites where a member only has specific pages (pageLimited) are left out unless
 * includePageLimited — only Content tracker can show those.
 */
export function useClientWebsites(workspaceId, { includePageLimited = false } = {}) {
  const clientId = useSelector(selectActiveClientId);
  const query = useGetWebsitesQuery({ workspaceId }, { skip: !workspaceId });
  const all = (query.data?.data || []).filter((w) => includePageLimited || !w.pageLimited);
  const websites = clientId ? all.filter((w) => w.clientId === clientId) : all;
  return { ...query, websites, clientId };
}

/** True when every website this person can see is limited to specific pages. */
export function usePageLimitedOnly(workspaceId) {
  const query = useGetWebsitesQuery({ workspaceId }, { skip: !workspaceId });
  const all = query.data?.data || [];
  return all.length > 0 && all.every((w) => w.pageLimited);
}
