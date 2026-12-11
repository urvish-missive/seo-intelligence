// frontend/src/features/auth/useEffectivePages.js
// Pages this person may open. A member whose every website is limited to specific
// pages only has the Content tracker (where single pages' data is shown, including
// its Selected pages section).

import { useSelector } from 'react-redux';
import { selectActiveWorkspace, selectAllowedPages } from './authSlice.js';
import { usePageLimitedOnly } from '../clients/clientFilterSlice.js';

export function useEffectivePages() {
  const allowedPages = useSelector(selectAllowedPages);
  const workspace = useSelector(selectActiveWorkspace);
  const pageLimitedOnly = usePageLimitedOnly(workspace?.id);
  if (pageLimitedOnly) return ['tracker'];
  // Selected Pages used to be its own page; it now lives in the Content tracker,
  // so members given the old page keep access through the tracker.
  if (Array.isArray(allowedPages) && allowedPages.includes('selected-pages') && !allowedPages.includes('tracker')) {
    return [...allowedPages, 'tracker'];
  }
  return allowedPages;
}
