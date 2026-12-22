// backend/src/modules/email/email.service.js
// Workspace-scoped & environment-fallback SMTP email service using Nodemailer.
// Passwords are stored encrypted at rest using AES-256-GCM.

import nodemailer from 'nodemailer';
import prisma from '../../config/database.js';
import { env } from '../../config/environment.js';
import { encrypt, decrypt } from '../../utils/encryption.js';
import { BadRequestError } from '../../middleware/errorHandler.js';
import { safeAuditLog } from '../../utils/safeAuditLog.js';
import logger from '../../utils/logger.js';
import { EMAIL_BRAND } from './emailTheme.js';

const SMTP_TIMEOUT_MS = 15000;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatSmtpError(err) {
  const msg = String(err?.message || 'SMTP connection failed');
  const code = err?.code || '';

  if (code === 'EAUTH' || /535|Invalid login|Username and Password not accepted/i.test(msg)) {
    return 'SMTP authentication failed. Check your username and password (for Gmail/Google Workspace, use an App Password rather than your regular password).';
  }
  if (code === 'ECONNECTION' || code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ESOCKET') {
    return `Could not reach SMTP server (${code}). Check the host, port, and TLS/SSL setting.`;
  }
  if (code === 'ENOTFOUND') {
    return 'SMTP hostname could not be resolved. Check the SMTP host address.';
  }
  return msg;
}

function createTransporter(cfg) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: Number(cfg.port) || 587,
    secure: Boolean(cfg.secure),
    auth: {
      user: cfg.username,
      pass: cfg.password,
    },
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
  });
}

function getEnvSmtpConfig() {
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS) {
    return null;
  }
  return {
    source: 'env',
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT) || 587,
    secure: Boolean(env.SMTP_SECURE),
    username: env.SMTP_USER,
    password: env.SMTP_PASS,
    fromName: env.SMTP_FROM_NAME || 'Missive SEO Intelligence',
    fromEmail: env.SMTP_FROM_EMAIL || env.SMTP_USER,
  };
}

function formatFromHeader(fromName, fromEmail) {
  const safeName = String(fromName || 'Missive SEO Intelligence').replace(/["\r\n]/g, '').trim();
  return safeName ? `"${safeName}" <${fromEmail}>` : fromEmail;
}

export class EmailService {
  /**
   * Resolve the active SMTP config for a workspace (workspace DB config takes priority over .env defaults).
   */
  async resolveActiveConfig(workspaceId) {
    if (workspaceId) {
      const record = await prisma.workspaceEmailConfig.findUnique({
        where: { workspaceId },
      });

      if (record && record.isEnabled) {
        return {
          id: record.id,
          source: 'workspace',
          host: record.host,
          port: record.port,
          secure: record.secure,
          username: record.username,
          password: decrypt(record.encryptedPassword),
          fromName: record.fromName,
          fromEmail: record.fromEmail,
        };
      }
    }

    return getEnvSmtpConfig();
  }

  /**
   * Public/redacted SMTP configuration status for UI display (never exposes passwords).
   */
  async getConfig(workspaceId) {
    const record = await prisma.workspaceEmailConfig.findUnique({
      where: { workspaceId },
    });
    const envCfg = getEnvSmtpConfig();

    const activeSource = record?.isEnabled ? 'workspace' : envCfg ? 'env' : null;

    return {
      configured: Boolean(activeSource),
      source: activeSource,
      hasWorkspaceConfig: Boolean(record),
      hasEnvFallback: Boolean(envCfg),
      workspaceConfig: record
        ? {
            id: record.id,
            provider: record.provider,
            host: record.host,
            port: record.port,
            secure: record.secure,
            username: record.username,
            hasPassword: Boolean(record.encryptedPassword),
            fromName: record.fromName,
            fromEmail: record.fromEmail,
            isEnabled: record.isEnabled,
            lastVerifiedAt: record.lastVerifiedAt,
            lastError: record.lastError,
            updatedAt: record.updatedAt,
          }
        : null,
      envConfig: envCfg
        ? {
            host: envCfg.host,
            port: envCfg.port,
            secure: envCfg.secure,
            username: envCfg.username,
            fromName: envCfg.fromName,
            fromEmail: envCfg.fromEmail,
          }
        : null,
    };
  }

  /**
   * Verify and save workspace SMTP configuration (password encrypted with AES-256-GCM).
   */
  async saveConfig(workspaceId, data, user) {
    const existing = await prisma.workspaceEmailConfig.findUnique({
      where: { workspaceId },
    });

    const plainPassword = data.password?.trim()
      ? data.password
      : existing?.encryptedPassword
      ? decrypt(existing.encryptedPassword)
      : '';

    if (!plainPassword) {
      throw new BadRequestError('SMTP password or app password is required.');
    }

    const transporter = createTransporter({
      host: data.host,
      port: data.port,
      secure: data.secure,
      username: data.username,
      password: plainPassword,
    });

    try {
      await transporter.verify();
    } catch (err) {
      throw new BadRequestError(formatSmtpError(err));
    } finally {
      transporter.close();
    }

    const encryptedPassword = encrypt(plainPassword);
    const now = new Date();

    const saved = await prisma.workspaceEmailConfig.upsert({
      where: { workspaceId },
      update: {
        host: data.host,
        port: data.port,
        secure: Boolean(data.secure),
        username: data.username,
        encryptedPassword,
        fromName: data.fromName,
        fromEmail: data.fromEmail,
        isEnabled: Boolean(data.isEnabled),
        lastVerifiedAt: now,
        lastError: null,
      },
      create: {
        workspaceId,
        provider: 'SMTP',
        host: data.host,
        port: data.port,
        secure: Boolean(data.secure),
        username: data.username,
        encryptedPassword,
        fromName: data.fromName,
        fromEmail: data.fromEmail,
        isEnabled: Boolean(data.isEnabled),
        lastVerifiedAt: now,
        lastError: null,
      },
    });

    await safeAuditLog({
      workspaceId,
      userId: user?.id || null,
      action: 'email.config_updated',
      entityType: 'WorkspaceEmailConfig',
      entityId: saved.id,
      metadata: {
        host: saved.host,
        port: saved.port,
        secure: saved.secure,
        fromEmail: saved.fromEmail,
        isEnabled: saved.isEnabled,
      },
    });

    return this.getConfig(workspaceId);
  }

  /**
   * Remove workspace-level SMTP configuration (reverts to .env fallback if configured).
   */
  async deleteConfig(workspaceId, user) {
    const existing = await prisma.workspaceEmailConfig.findUnique({
      where: { workspaceId },
    });

    if (existing) {
      await prisma.workspaceEmailConfig.delete({
        where: { workspaceId },
      });

      await safeAuditLog({
        workspaceId,
        userId: user?.id || null,
        action: 'email.config_deleted',
        entityType: 'WorkspaceEmailConfig',
        entityId: existing.id,
      });
    }

    return this.getConfig(workspaceId);
  }

  /**
   * Send a test email using the active SMTP config to verify end-to-end delivery.
   */
  async sendTestEmail(workspaceId, toEmail, user) {
    const cfg = await this.resolveActiveConfig(workspaceId);
    if (!cfg) {
      throw new BadRequestError('SMTP email is not configured yet. Save your SMTP settings first.');
    }

    const recipient = toEmail || user?.email;
    if (!recipient) {
      throw new BadRequestError('A recipient email address is required to send a test email.');
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { name: true },
    });

    const transporter = createTransporter(cfg);
    try {
      await transporter.verify();
      const info = await transporter.sendMail({
        from: formatFromHeader(cfg.fromName, cfg.fromEmail),
        to: recipient,
        subject: `SMTP Test — ${workspace?.name || 'Missive SEO Intelligence'}`,
        text: `Your SMTP email integration for ${workspace?.name || 'Missive SEO Intelligence'} is working correctly.\n\nTeam member invitations will now be delivered automatically from ${cfg.fromEmail}.`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #1e293b;">
            <h2 style="margin: 0 0 12px; color: #0f172a;">SMTP Email Integration Connected</h2>
            <p style="margin: 0 0 12px; line-height: 1.5;">
              Your email configuration for <strong>${escapeHtml(workspace?.name || 'Missive SEO Intelligence')}</strong> is verified and active.
            </p>
            <p style="margin: 0; font-size: 13px; color: #64748b;">
              Sender: ${escapeHtml(cfg.fromName)} &lt;${escapeHtml(cfg.fromEmail)}&gt; (${escapeHtml(cfg.host)}:${cfg.port})
            </p>
          </div>
        `,
      });

      if (cfg.source === 'workspace' && cfg.id) {
        await prisma.workspaceEmailConfig.update({
          where: { id: cfg.id },
          data: { lastVerifiedAt: new Date(), lastError: null },
        });
      }

      return {
        sent: true,
        recipient,
        messageId: info.messageId,
        source: cfg.source,
      };
    } catch (err) {
      const reason = formatSmtpError(err);
      if (cfg.source === 'workspace' && cfg.id) {
        await prisma.workspaceEmailConfig.update({
          where: { id: cfg.id },
          data: { lastError: reason },
        }).catch(() => {});
      }
      throw new BadRequestError(reason);
    } finally {
      transporter.close();
    }
  }

  /**
   * Send a workspace team-member invitation email.
   * Never throws if SMTP is unconfigured or transiently fails — returns delivery status
   * so callers can surface the fallback link or warning cleanly.
   */
  async sendInvitationEmail({
    workspaceId,
    workspaceName,
    inviterName,
    inviterEmail,
    recipientEmail,
    roleName,
    invitationLink,
    expiresAt,
  }) {
    const cfg = await this.resolveActiveConfig(workspaceId);
    if (!cfg) {
      return {
        sent: false,
        configured: false,
        reason: 'SMTP email is not configured. Share the invite link manually or configure Email Integration.',
      };
    }

    const expiryText = expiresAt
      ? new Date(expiresAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
      : '7 days';

    const subject = `You're invited to join ${workspaceName} on Missive SEO Intelligence`;
    const text = [
      `Hello,`,
      ``,
      `${inviterName} has invited you to join the "${workspaceName}" workspace on Missive SEO Intelligence as "${roleName}".`,
      ``,
      `Accept your invitation and set up your account here:`,
      invitationLink,
      ``,
      `This invitation expires on ${expiryText}.`,
      `If you were not expecting this invitation, you can safely ignore this email.`,
    ].join('\n');

    const html = `
      <div style="background-color: #f8fafc; padding: 32px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
        <div style="max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
          <div style="background: ${EMAIL_BRAND}; padding: 20px 28px; color: #ffffff;">
            <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; opacity: 0.85;">Missive SEO Intelligence</div>
            <h1 style="margin: 6px 0 0; font-size: 20px; font-weight: 700;">Workspace Invitation</h1>
          </div>
          <div style="padding: 28px; color: #1e293b;">
            <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.6;">
              <strong>${escapeHtml(inviterName)}</strong>${inviterEmail ? ` (${escapeHtml(inviterEmail)})` : ''} invited you to join
              <strong>${escapeHtml(workspaceName)}</strong> with the <strong>${escapeHtml(roleName)}</strong> role.
            </p>
            <div style="margin: 24px 0;">
              <a href="${escapeHtml(invitationLink)}"
                 style="display: inline-block; background: ${EMAIL_BRAND}; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 24px; border-radius: 8px;">
                Accept Invitation &amp; Join
              </a>
            </div>
            <p style="margin: 0 0 8px; font-size: 12px; color: #64748b;">
              Or copy and paste this link into your browser:
            </p>
            <p style="margin: 0 0 20px; font-size: 12px; color: #334155; word-break: break-all; background: #f1f5f9; padding: 10px 12px; border-radius: 6px; font-family: monospace;">
              ${escapeHtml(invitationLink)}
            </p>
            <p style="margin: 0; font-size: 12px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 16px;">
              This invitation expires on <strong>${escapeHtml(expiryText)}</strong>. If you weren't expecting this invite, you can ignore this email.
            </p>
          </div>
        </div>
      </div>
    `;

    const transporter = createTransporter(cfg);
    try {
      const info = await transporter.sendMail({
        from: formatFromHeader(cfg.fromName, cfg.fromEmail),
        to: recipientEmail,
        replyTo: inviterEmail || cfg.fromEmail,
        subject,
        text,
        html,
      });

      if (cfg.source === 'workspace' && cfg.id) {
        await prisma.workspaceEmailConfig.update({
          where: { id: cfg.id },
          data: { lastVerifiedAt: new Date(), lastError: null },
        }).catch(() => {});
      }

      logger.info(`Invitation email sent to ${recipientEmail} via ${cfg.source} SMTP (${info.messageId})`);

      return {
        sent: true,
        configured: true,
        source: cfg.source,
        fromEmail: cfg.fromEmail,
        recipient: recipientEmail,
        messageId: info.messageId,
      };
    } catch (err) {
      const reason = formatSmtpError(err);
      logger.warn(`Failed to send invitation email to ${recipientEmail}: ${reason}`);

      if (cfg.source === 'workspace' && cfg.id) {
        await prisma.workspaceEmailConfig.update({
          where: { id: cfg.id },
          data: { lastError: reason },
        }).catch(() => {});
      }

      return {
        sent: false,
        configured: true,
        source: cfg.source,
        reason,
      };
    } finally {
      transporter.close();
    }
  }
}

/**
 * Sign-in details email for an account an admin created: address, temporary
 * password and the login link. The password must be changed at first login.
 */
EmailService.prototype.sendCredentialsEmail = async function sendCredentialsEmail({
  workspaceId,
  workspaceName,
  senderName,
  senderEmail,
  recipientName,
  recipientEmail,
  roleName,
  loginUrl,
  temporaryPassword,
}) {
  const cfg = await this.resolveActiveConfig(workspaceId);
  if (!cfg) {
    return {
      sent: false,
      configured: false,
      reason: 'SMTP email is not configured. Share the sign-in details manually or configure Email Integration.',
    };
  }

  const subject = `Your Missive SEO Intelligence account for ${workspaceName}`;
  const text = [
    `Hello ${recipientName || ''},`.trim(),
    ``,
    `${senderName} created an account for you in the "${workspaceName}" workspace on Missive SEO Intelligence, with the "${roleName}" role.`,
    ``,
    `Sign in here: ${loginUrl}`,
    `Email: ${recipientEmail}`,
    `Temporary password: ${temporaryPassword}`,
    ``,
    `You will be asked to choose your own password the first time you sign in.`,
    `If you were not expecting this, you can ignore this email.`,
  ].join('\n');

  const row = (label, value, mono = false) => `
    <tr>
      <td style="padding: 8px 0; font-size: 13px; color: #64748b; width: 150px;">${label}</td>
      <td style="padding: 8px 0; font-size: 14px; color: #0f172a; ${mono ? "font-family: monospace; font-size: 15px; letter-spacing: 0.04em; background: #f1f5f9; padding: 8px 12px; border-radius: 6px;" : ''}">${escapeHtml(value)}</td>
    </tr>`;

  const html = `
    <div style="background-color: #f8fafc; padding: 32px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
      <div style="max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
        <div style="background: ${EMAIL_BRAND}; padding: 20px 28px; color: #ffffff;">
          <div style="font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; opacity: 0.85;">Missive SEO Intelligence</div>
          <h1 style="margin: 6px 0 0; font-size: 20px; font-weight: 700;">Your account is ready</h1>
        </div>
        <div style="padding: 28px; color: #1e293b;">
          <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.6;">
            Hello ${escapeHtml(recipientName || '')},<br/>
            <strong>${escapeHtml(senderName)}</strong>${senderEmail ? ` (${escapeHtml(senderEmail)})` : ''} created an account for you in
            <strong>${escapeHtml(workspaceName)}</strong> with the <strong>${escapeHtml(roleName)}</strong> role.
          </p>
          <table style="border-collapse: collapse; margin: 8px 0 20px;">
            ${row('Email', recipientEmail)}
            ${row('Temporary password', temporaryPassword, true)}
          </table>
          <div style="margin: 8px 0 24px;">
            <a href="${escapeHtml(loginUrl)}"
               style="display: inline-block; background: ${EMAIL_BRAND}; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 24px; border-radius: 8px;">
              Sign in
            </a>
          </div>
          <p style="margin: 0; font-size: 12px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 16px;">
            You'll choose your own password the first time you sign in. If you weren't expecting this email, you can ignore it.
          </p>
        </div>
      </div>
    </div>
  `;

  const transporter = createTransporter(cfg);
  try {
    const info = await transporter.sendMail({
      from: formatFromHeader(cfg.fromName, cfg.fromEmail),
      to: recipientEmail,
      replyTo: senderEmail || cfg.fromEmail,
      subject,
      text,
      html,
    });
    logger.info(`Credentials email sent to ${recipientEmail} via ${cfg.source} SMTP (${info.messageId})`);
    return { sent: true, configured: true, source: cfg.source, recipient: recipientEmail, messageId: info.messageId };
  } catch (err) {
    const reason = formatSmtpError(err);
    logger.warn(`Failed to send credentials email to ${recipientEmail}: ${reason}`);
    return { sent: false, configured: true, source: cfg.source, reason };
  } finally {
    transporter.close();
  }
};

/**
 * Send a ready-made HTML email (reports, alerts) with the workspace's SMTP settings.
 */
EmailService.prototype.sendHtmlEmail = async function sendHtmlEmail({ workspaceId, to, subject, html, text }) {
  const cfg = await this.resolveActiveConfig(workspaceId);
  if (!cfg) return { sent: false, configured: false, reason: 'SMTP email is not configured.' };
  const transporter = createTransporter(cfg);
  try {
    const info = await transporter.sendMail({ from: formatFromHeader(cfg.fromName, cfg.fromEmail), to, subject, html, text });
    return { sent: true, configured: true, recipient: to, messageId: info.messageId };
  } catch (err) {
    const reason = formatSmtpError(err);
    logger.warn(`Failed to send "${subject}" to ${to}: ${reason}`);
    return { sent: false, configured: true, reason };
  } finally {
    transporter.close();
  }
};

export { escapeHtml };
export const emailService = new EmailService();
export default emailService;
