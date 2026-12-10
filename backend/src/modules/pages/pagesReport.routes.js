// backend/src/modules/pages/pagesReport.routes.js
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireWorkspaceAccess } from '../../middleware/tenantIsolation.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { pagesReportService } from './pagesReport.service.js';

const router = Router();
const base = '/workspaces/:workspaceId/websites/:websiteId/selected-pages';
const guard = [authenticate, requireWorkspaceAccess, requirePermission('seo.view')];
const wrap = (fn) => async (req, res, next) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (err) {
    next(err);
  }
};
// req.memberPageUrls is set by memberWebsiteScope for members limited to specific pages
router.get(`${base}/pages`, ...guard, wrap((req) => pagesReportService.listPages(req.params.workspaceId, req.params.websiteId, { onlyUrls: req.memberPageUrls || null, search: req.query.search })));
router.post(
  base,
  ...guard,
  wrap((req) =>
    pagesReportService.report(req.params.workspaceId, req.params.websiteId, {
      urls: req.body?.urls,
      startDate: req.body?.startDate,
      endDate: req.body?.endDate,
      onlyUrls: req.memberPageUrls || null,
    })
  )
);
export default router;
