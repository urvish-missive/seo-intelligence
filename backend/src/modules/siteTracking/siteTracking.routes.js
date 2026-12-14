// backend/src/modules/siteTracking/siteTracking.routes.js
// Own tracking in the dashboard (signed-in users; members only for their websites).

import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireWorkspaceAccess } from '../../middleware/tenantIsolation.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { siteTrackingService, FILTER_KEYS } from './siteTracking.service.js';

const router = Router();
const base = '/workspaces/:workspaceId/websites/:websiteId/site-tracking';
const view = [authenticate, requireWorkspaceAccess, requirePermission('websites.view')];
const manage = [authenticate, requireWorkspaceAccess, requirePermission('integrations.view')];
const wrap = (fn) => async (req, res, next) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (err) {
    next(err);
  }
};
const p = (req) => [req.params.workspaceId, req.params.websiteId];

router.get('/workspaces/:workspaceId/site-tracking/status', ...view, wrap((req) => siteTrackingService.listStatus(req.params.workspaceId)));
router.get(`${base}/setup`, ...view, wrap((req) => siteTrackingService.getSetup(...p(req), req)));
router.patch(
  `${base}/setup`,
  ...manage,
  wrap((req) => siteTrackingService.updateSetup(...p(req), { enabled: req.body?.enabled, anyHost: req.body?.anyHost, regenerate: !!req.body?.regenerate }))
);
const filtersFrom = (q) => Object.fromEntries(FILTER_KEYS.filter((k) => typeof q[k] === 'string').map((k) => [k, q[k]]));
router.get(
  `${base}/report`,
  ...view,
  wrap((req) =>
    siteTrackingService.getReport(...p(req), { startDate: req.query.startDate, endDate: req.query.endDate, interval: req.query.interval, filters: filtersFrom(req.query) })
  )
);
router.get(`${base}/filters`, ...view, wrap((req) => siteTrackingService.getFilterOptions(...p(req), { startDate: req.query.startDate, endDate: req.query.endDate })));
router.get(`${base}/live`, ...view, wrap((req) => siteTrackingService.getLive(...p(req))));
router.get(`${base}/wordpress-plugin.zip`, ...view, async (req, res, next) => {
  try {
    const { buffer, fileName } = await siteTrackingService.pluginZip(...p(req), req);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

export default router;
