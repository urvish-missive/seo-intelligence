// backend/src/modules/integrations/bing/bing.routes.js
// Bing Webmaster Tools: workspace accounts (API keys), and per-website
// site selection, import and disconnect.

import { Router } from 'express';
import { authenticate } from '../../../middleware/authenticate.js';
import { requirePermission } from '../../../middleware/requirePermission.js';
import { requireWorkspaceAccess } from '../../../middleware/tenantIsolation.js';
import { bingService } from './bing.service.js';
import { syncOrchestratorService } from '../../../services/sync/syncOrchestrator.service.js';

const router = Router();
const accounts = '/workspaces/:workspaceId/integrations/bing/accounts';
const base = '/workspaces/:workspaceId/websites/:websiteId/integrations/bing';
const wrap = (fn) => async (req, res, next) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (err) {
    next(err);
  }
};
const guard = (permission) => [authenticate, requireWorkspaceAccess, requirePermission(permission)];

// ─── Accounts (keys travel in request bodies, never in URLs) ─────────────────
router.get(accounts, ...guard('integrations.view'), wrap((req) => bingService.listAccounts(req.params.workspaceId)));
router.post(accounts, ...guard('integrations.manage'), wrap((req) => bingService.createAccount(req.params.workspaceId, req.body || {}, req.user)));
router.patch(
  `${accounts}/:accountId`,
  ...guard('integrations.manage'),
  wrap((req) => bingService.updateAccount(req.params.workspaceId, req.params.accountId, req.body || {}, req.user))
);
router.delete(
  `${accounts}/:accountId`,
  ...guard('integrations.manage'),
  wrap((req) => bingService.deleteAccount(req.params.workspaceId, req.params.accountId, req.user))
);

// ─── Website connection ─────────────────────────────────────────────────────
router.get(base, ...guard('integrations.view'), wrap((req) => bingService.status(req.params.workspaceId, req.params.websiteId)));

// Sites a Bing account (or a new key) can access
router.post(
  `${base}/sites`,
  ...guard('integrations.manage'),
  wrap((req) => bingService.listSites(req.params.workspaceId, req.params.websiteId, { accountId: req.body?.accountId, apiKey: req.body?.apiKey }))
);

router.post(
  `${base}/connect`,
  ...guard('integrations.manage'),
  wrap((req) =>
    bingService.connect(
      req.params.workspaceId,
      req.params.websiteId,
      { accountId: req.body?.accountId, apiKey: req.body?.apiKey, accountName: req.body?.accountName, siteUrl: req.body?.siteUrl },
      req.user
    )
  )
);

// Import now, through the same sync queue as the other tools (locks, history, retries)
router.post(
  `${base}/import`,
  ...guard('integrations.manage'),
  wrap((req) =>
    syncOrchestratorService.triggerSync({
      workspaceId: req.params.workspaceId,
      websiteId: req.params.websiteId,
      provider: 'BING',
      jobType: 'MANUAL',
      user: req.user,
    })
  )
);

router.delete(base, ...guard('integrations.manage'), wrap((req) => bingService.disconnect(req.params.workspaceId, req.params.websiteId, req.user)));

export default router;
