// backend/src/modules/integrations/gsc/gscAi.routes.js
// Upload of Search Console's "Generative AI features" export (not in the API).

import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate.js';
import { requireWorkspaceAccess } from '../../../middleware/tenantIsolation.js';
import { requirePermission } from '../../../middleware/requirePermission.js';
import { gscAiImportService } from './gscAiImport.service.js';

const router = Router();
const base = '/workspaces/:workspaceId/websites/:websiteId/integrations/gsc/ai';
const wrap = (fn) => async (req, res, next) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (err) {
    next(err);
  }
};
const ids = (req) => [req.params.workspaceId, req.params.websiteId];

router.get(`${base}/status`, authenticate, requireWorkspaceAccess, requirePermission('websites.view'), wrap((req) => gscAiImportService.status(...ids(req))));
router.post(
  `${base}/preview`,
  authenticate,
  requireWorkspaceAccess,
  requirePermission('integrations.manage'),
  wrap((req) => gscAiImportService.preview(...ids(req), req.body?.files))
);
router.post(
  `${base}/import`,
  authenticate,
  requireWorkspaceAccess,
  requirePermission('integrations.manage'),
  wrap((req) => gscAiImportService.import(...ids(req), req.body?.files, req.user))
);
router.delete(`${base}`, authenticate, requireWorkspaceAccess, requirePermission('integrations.manage'), wrap((req) => gscAiImportService.clear(...ids(req))));

export default router;
