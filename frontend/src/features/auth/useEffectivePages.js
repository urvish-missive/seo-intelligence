// frontend/src/features/auth/useEffectivePages.js
// Pages this person may open. A member whose every website is limited to specific
// pages only has Content tracker (the one place that shows single pages' data).

import { useSelector } from 'react-redux';
import { selectActiveWorkspace, selectAllowedPages } from './authSlice.js';
import { usePageLimitedOnly } from '../clients/clientFilterSlice.js';

export function useEffectivePages() {
  const allowedPages = useSelector(selectAllowedPages);
  const workspace = useSelector(selectActiveWorkspace);
  const pageLimitedOnly = usePageLimitedOnly(workspace?.id);
  return pageLimitedOnly ? ['tracker'] : allowedPages;
}
