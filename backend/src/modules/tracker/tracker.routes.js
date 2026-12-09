// backend/src/modules/tracker/tracker.routes.js
// Content tracker: tracked pages per website and their weekly Search Console numbers.

import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireWorkspaceAccess } from '../../middleware/tenantIsolation.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { trackerService } from './tracker.service.js';

const router = Router();
const base = '/workspaces/:workspaceId/websites/:websiteId/tracker';
const wrap = (fn) => async (req, res, next) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (err) {
    next(err);
  }
};
const ids = (req) => [req.params.workspaceId, req.params.websiteId];
const only = (req) => (req.memberPageUrls ? { onlyUrls: req.memberPageUrls } : {});
const view = [authenticate, requireWorkspaceAccess, requirePermission('websites.view')];
const edit = [authenticate, requireWorkspaceAccess, requirePermission('websites.update')];

router.get(base, ...view, wrap((req) => trackerService.list(...ids(req), { weeks: req.query.weeks, refresh: req.query.refresh === '1', show: req.query.show, ...only(req) })));
router.post(`${base}/pages`, ...edit, wrap((req) => trackerService.create(...ids(req), req.body || {})));
router.patch(`${base}/pages/:pageId`, ...edit, wrap((req) => trackerService.update(...ids(req), req.params.pageId, req.body || {})));
router.delete(`${base}/pages/:pageId`, ...edit, wrap((req) => trackerService.remove(...ids(req), req.params.pageId)));
router.post(`${base}/import`, ...edit, wrap((req) => trackerService.import(...ids(req), req.body?.file, { dryRun: req.query.dryRun === '1' })));

// Excel in the original sheet's layout. GET = everything shown; POST { keys } = selected pages only.
const sendXlsx = (pick) => async (req, res, next) => {
  try {
    const { buffer, filename } = await trackerService.exportXlsx(...ids(req), { ...pick(req), ...only(req) });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
};
router.get(`${base}/export.xlsx`, ...view, sendXlsx((req) => ({ weeks: req.query.weeks, show: req.query.show })));
router.post(
  `${base}/export.xlsx`,
  ...view,
  sendXlsx((req) => ({ weeks: req.body?.weeks, show: req.body?.show, keys: Array.isArray(req.body?.keys) ? req.body.keys.slice(0, 5000).map(String) : undefined }))
);

export default router;
