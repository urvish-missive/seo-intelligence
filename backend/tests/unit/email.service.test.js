// backend/tests/unit/email.service.test.js
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import nodemailer from 'nodemailer';
import prisma from '../../src/config/database.js';
import { encrypt } from '../../src/utils/encryption.js';
import { EmailService } from '../../src/modules/email/email.service.js';
import { upsertEmailConfigSchema, testEmailSchema } from '../../src/modules/email/email.validation.js';

describe('Email / SMTP Integration Unit Tests', () => {
  let emailService;

  beforeEach(() => {
    emailService = new EmailService();
    jest.restoreAllMocks();
  });

  describe('Validation schemas', () => {
    it('accepts valid SMTP settings with port coercion', () => {
      const parsed = upsertEmailConfigSchema.safeParse({
        host: 'smtp.gmail.com',
        port: '587',
        secure: false,
        username: 'invites@missive.com',
        password: 'abcd efgh ijkl mnop',
        fromName: 'Missive SEO',
        fromEmail: 'invites@missive.com',
        isEnabled: true,
      });
      expect(parsed.success).toBe(true);
      expect(parsed.data.port).toBe(587);
    });

    it('rejects invalid sender email and out-of-range port', () => {
      const bad = upsertEmailConfigSchema.safeParse({
        host: 'smtp.gmail.com',
        port: 99999,
        username: 'user',
        fromEmail: 'not-an-email',
      });
      expect(bad.success).toBe(false);
    });

    it('validates optional test email recipient', () => {
      expect(testEmailSchema.safeParse({}).success).toBe(true);
      expect(testEmailSchema.safeParse({ toEmail: 'qa@missive.com' }).success).toBe(true);
      expect(testEmailSchema.safeParse({ toEmail: 'invalid' }).success).toBe(false);
    });
  });

  describe('EmailService.getConfig', () => {
    it('never exposes encryptedPassword or plaintext password', async () => {
      const encrypted = encrypt('super-secret-app-password');
      jest.spyOn(prisma.workspaceEmailConfig, 'findUnique').mockResolvedValue({
        id: 'cfg-1',
        workspaceId: 'ws-1',
        provider: 'SMTP',
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
        username: 'team@agency.com',
        encryptedPassword: encrypted,
        fromName: 'Agency Team',
        fromEmail: 'team@agency.com',
        isEnabled: true,
        lastVerifiedAt: new Date('2026-12-01T10:00:00Z'),
        lastError: null,
        updatedAt: new Date('2026-12-01T10:00:00Z'),
      });

      const cfg = await emailService.getConfig('ws-1');
      expect(cfg.configured).toBe(true);
      expect(cfg.source).toBe('workspace');
      expect(cfg.workspaceConfig.hasPassword).toBe(true);
      expect(cfg.workspaceConfig.encryptedPassword).toBeUndefined();
      expect(cfg.workspaceConfig.password).toBeUndefined();
    });
  });

  describe('EmailService.sendInvitationEmail', () => {
    it('returns configured: false gracefully when no SMTP is configured', async () => {
      jest.spyOn(emailService, 'resolveActiveConfig').mockResolvedValue(null);

      const res = await emailService.sendInvitationEmail({
        workspaceId: 'ws-1',
        workspaceName: 'Missive',
        inviterName: 'Admin',
        recipientEmail: 'new@agency.com',
        roleName: 'SEO Manager',
        invitationLink: 'http://localhost:5173/accept-invitation?token=abc',
        expiresAt: new Date('2026-12-09T00:00:00Z'),
      });

      expect(res.sent).toBe(false);
      expect(res.configured).toBe(false);
    });

    it('sends HTML & text email with escaped workspace/inviter values and updates lastVerifiedAt', async () => {
      jest.spyOn(emailService, 'resolveActiveConfig').mockResolvedValue({
        id: 'cfg-1',
        source: 'workspace',
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
        username: 'team@agency.com',
        password: 'app-password',
        fromName: 'Missive SEO',
        fromEmail: 'team@agency.com',
      });

      const sendMailMock = jest.fn().mockResolvedValue({ messageId: '<msg-123@missive>' });
      const closeMock = jest.fn();
      jest.spyOn(nodemailer, 'createTransport').mockReturnValue({
        sendMail: sendMailMock,
        close: closeMock,
      });
      const updateSpy = jest.spyOn(prisma.workspaceEmailConfig, 'update').mockResolvedValue({});

      const res = await emailService.sendInvitationEmail({
        workspaceId: 'ws-1',
        workspaceName: 'Agency <Test>',
        inviterName: 'Alice & Bob',
        inviterEmail: 'alice@agency.com',
        recipientEmail: 'invitee@agency.com',
        roleName: 'Admin',
        invitationLink: 'http://localhost:5173/accept-invitation?token=tok123',
        expiresAt: new Date('2026-12-09T00:00:00Z'),
      });

      expect(res).toEqual({
        sent: true,
        configured: true,
        source: 'workspace',
        fromEmail: 'team@agency.com',
        recipient: 'invitee@agency.com',
        messageId: '<msg-123@missive>',
      });
      expect(sendMailMock).toHaveBeenCalledTimes(1);
      const mailArg = sendMailMock.mock.calls[0][0];
      expect(mailArg.to).toBe('invitee@agency.com');
      expect(mailArg.html).toContain('Agency &lt;Test&gt;');
      expect(mailArg.html).toContain('Alice &amp; Bob');
      expect(updateSpy).toHaveBeenCalledTimes(1);
      expect(closeMock).toHaveBeenCalledTimes(1);
    });

    it('returns sent: false and records lastError without throwing when SMTP fails', async () => {
      jest.spyOn(emailService, 'resolveActiveConfig').mockResolvedValue({
        id: 'cfg-1',
        source: 'workspace',
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
        username: 'team@agency.com',
        password: 'bad-password',
        fromName: 'Missive SEO',
        fromEmail: 'team@agency.com',
      });

      const authErr = Object.assign(new Error('535 Invalid login'), { code: 'EAUTH' });
      jest.spyOn(nodemailer, 'createTransport').mockReturnValue({
        sendMail: jest.fn().mockRejectedValue(authErr),
        close: jest.fn(),
      });
      const updateSpy = jest.spyOn(prisma.workspaceEmailConfig, 'update').mockResolvedValue({});

      const res = await emailService.sendInvitationEmail({
        workspaceId: 'ws-1',
        workspaceName: 'Missive',
        inviterName: 'Admin',
        recipientEmail: 'invitee@agency.com',
        roleName: 'Viewer',
        invitationLink: 'http://localhost:5173/accept-invitation?token=tok123',
      });

      expect(res.sent).toBe(false);
      expect(res.configured).toBe(true);
      expect(res.reason).toContain('App Password');
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });
  });
});
