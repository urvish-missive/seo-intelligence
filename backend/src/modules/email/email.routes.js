// backend/src/modules/email/email.routes.js
import { Router } from 'express';
import * as emailController from './email.controller.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requireWorkspaceAccess } from '../../middleware/tenantIsolation.js';
import { requireAnyPermission } from '../../middleware/requirePermission.js';
import { validateBody } from '../../middleware/validateRequest.js';
import { upsertEmailConfigSchema, testEmailSchema } from './email.validation.js';

const router = Router();
const base = '/workspaces/:workspaceId/integrations/email';

router.get(
  base,
  authenticate,
  requireWorkspaceAccess,
  requireAnyPermission(['integrations.view', 'members.invite', 'workspace.update']),
  emailController.getEmailConfig
);

router.put(
  base,
  authenticate,
  requireWorkspaceAccess,
  requireAnyPermission(['integrations.manage', 'workspace.update']),
  validateBody(upsertEmailConfigSchema),
  emailController.saveEmailConfig
);

router.delete(
  base,
  authenticate,
  requireWorkspaceAccess,
  requireAnyPermission(['integrations.manage', 'workspace.update']),
  emailController.deleteEmailConfig
);

router.post(
  `${base}/test`,
  authenticate,
  requireWorkspaceAccess,
  requireAnyPermission(['integrations.manage', 'workspace.update']),
  validateBody(testEmailSchema),
  emailController.sendTestEmail
);

export default router;
