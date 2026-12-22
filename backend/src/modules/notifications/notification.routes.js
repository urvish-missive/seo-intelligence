// backend/src/modules/notifications/notification.routes.js
// Per-client email reports and alerts. Settings are managed by Super Admins
// (anyone with clients.update).

import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { requireWorkspaceAccess, requireClientAccess } from '../../middleware/tenantIsolation.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validateRequest.js';
import { notificationService, ALERT_TYPES } from './notification.service.js';

const router = Router();
const base = '/workspaces/:workspaceId/clients/:clientId/notifications';
const guard = [authenticate, requireWorkspaceAccess, requireClientAccess, requirePermission('clients.update')];
const wrap = (fn) => async (req, res, next) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (err) {
    next(err);
  }
};

const settingsSchema = z.object({
  recipients: z.array(z.string().trim().email('Enter valid email addresses')).max(25, 'Up to 25 recipients'),
  dailyReport: z.boolean().default(false),
  weeklyReport: z.boolean().default(false),
  monthlyReport: z.boolean().default(false),
  alertsEnabled: z.boolean().default(false),
  alertTypes: z.array(z.enum(ALERT_TYPES)).default(ALERT_TYPES),
});
const emailAddress = z.string().trim().email('Enter valid email addresses');
const periodSchema = z.object({
  period: z.enum(['daily', 'weekly', 'monthly']),
  to: z.union([emailAddress, z.array(emailAddress).min(1).max(25, 'Up to 25 recipients')]).optional(),
  previewId: z.string().uuid().optional(), // send exactly this previewed email
});

router.get(base, ...guard, wrap((req) => notificationService.getSettings(req.params.workspaceId, req.params.clientId)));
router.put(base, ...guard, validateBody(settingsSchema), wrap((req) => notificationService.updateSettings(req.params.workspaceId, req.params.clientId, req.body)));
router.get(`${base}/preview`, ...guard, async (req, res, next) => {
  try {
    const { period } = periodSchema.pick({ period: true }).parse({ period: req.query.period || 'weekly' });
    const p = await notificationService.preview(req.params.workspaceId, req.params.clientId, period, { refresh: req.query.refresh === 'true' });
    res.json({ success: true, data: p });
  } catch (err) {
    next(err);
  }
});
router.post(`${base}/send`, ...guard, validateBody(periodSchema), wrap((req) => notificationService.sendNow(req.params.workspaceId, req.params.clientId, req.body.period, req.body.to, req.body.previewId)));
router.get(`${base}/alerts/check`, ...guard, wrap((req) => notificationService.checkAlertsNow(req.params.workspaceId, req.params.clientId)));

export default router;
