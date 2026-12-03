// backend/src/modules/email/email.controller.js
import { emailService } from './email.service.js';
import { successResponse } from '../../utils/apiResponse.js';

export async function getEmailConfig(req, res, next) {
  try {
    const config = await emailService.getConfig(req.params.workspaceId);
    return successResponse(res, config, 'Email configuration retrieved');
  } catch (err) {
    next(err);
  }
}

export async function saveEmailConfig(req, res, next) {
  try {
    const config = await emailService.saveConfig(req.params.workspaceId, req.body, req.user);
    return successResponse(res, config, 'Email SMTP configuration verified and saved');
  } catch (err) {
    next(err);
  }
}

export async function deleteEmailConfig(req, res, next) {
  try {
    const config = await emailService.deleteConfig(req.params.workspaceId, req.user);
    return successResponse(res, config, 'Workspace email configuration removed');
  } catch (err) {
    next(err);
  }
}

export async function sendTestEmail(req, res, next) {
  try {
    const result = await emailService.sendTestEmail(
      req.params.workspaceId,
      req.body?.toEmail,
      req.user
    );
    return successResponse(res, result, `Test email sent to ${result.recipient}`);
  } catch (err) {
    next(err);
  }
}
