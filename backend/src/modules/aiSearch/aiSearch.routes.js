// backend/src/modules/aiSearch/aiSearch.routes.js
// AI Search: all websites of a workspace compared, month by month.

import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireWorkspaceAccess } from '../../middleware/tenantIsolation.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { BadRequestError } from '../../middleware/errorHandler.js';
import { aiSearchService } from './aiSearch.service.js';

const router = Router();
const base = '/workspaces/:workspaceId/ai-search';
const wrap = (fn) => async (req, res, next) => {
  try {
    res.json({ success: true, data: (await fn(req)) ?? null });
  } catch (err) {
    next(err);
  }
};
const who = (req) => [req.params.workspaceId, req.user];
const view = [authenticate, requireWorkspaceAccess, requirePermission('websites.view')];
const edit = [authenticate, requireWorkspaceAccess, requirePermission('websites.update')];

router.get(base, ...view, wrap((req) => aiSearchService.overview(...who(req), req.query.month)));
router.get(`${base}/live`, ...view, wrap(async (req) => {
  const { full, period, ...data } = await aiSearchService.live(...who(req), req.query.month);
  return data;
}));
router.put(`${base}/:month/note`, ...edit, wrap((req) => {
  if (typeof req.body?.note !== 'string') throw new BadRequestError('Write a comment first.');
  return aiSearchService.saveNote(...who(req), req.params.month, req.body.note);
}));
router.post(`${base}/:month/summary`, ...edit, wrap((req) => aiSearchService.writeSummary(...who(req), req.params.month)));

export default router;
