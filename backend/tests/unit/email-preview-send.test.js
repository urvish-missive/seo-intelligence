// backend/tests/unit/email-preview-send.test.js
// Preview keeps the last generated email; sending with previewId sends exactly that one.
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import prisma from '../../src/config/database.js';
import { emailService } from '../../src/modules/email/email.service.js';
import { notificationService as svc } from '../../src/modules/notifications/notification.service.js';

const client = { id: 'c1', name: 'Example Ltd', timezone: 'UTC', workspaceId: 'w1', status: 'ACTIVE' };
let send;
let builds;

beforeEach(() => {
  for (const m of ['findFirst', 'findUnique']) jest.spyOn(prisma.client, m).mockResolvedValue(client);
  builds = jest.spyOn(prisma.website, 'findMany').mockResolvedValue([]);
  jest.spyOn(prisma.clientNotificationSetting, 'findUnique').mockResolvedValue({ recipients: '["saved@example.com"]' });
  send = jest.spyOn(emailService, 'sendHtmlEmail').mockResolvedValue({ sent: true });
});
afterEach(() => jest.restoreAllMocks());

describe('Email preview and send', () => {
  it('reuses the last generated email until Regenerate is used', async () => {
    const first = await svc.preview('w1', 'c1', 'weekly', { refresh: true });
    expect((await svc.preview('w1', 'c1', 'weekly')).previewId).toBe(first.previewId);
    expect(builds).toHaveBeenCalledTimes(1);
    expect((await svc.preview('w1', 'c1', 'weekly', { refresh: true })).previewId).not.toBe(first.previewId);
    expect(builds).toHaveBeenCalledTimes(2);
  });

  it('sends exactly the previewed email to the typed addresses only', async () => {
    const p = await svc.preview('w1', 'c1', 'weekly', { refresh: true });
    const res = await svc.sendNow('w1', 'c1', 'weekly', ['Me@example.com', 'me@example.com', 'b@example.com'], p.previewId);
    expect(res.recipients).toEqual(['me@example.com', 'b@example.com']);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'me@example.com, b@example.com', html: p.html, subject: p.subject }));
    expect(builds).toHaveBeenCalledTimes(1);
  });

  it('refuses an old preview, or one from another client or period', async () => {
    const old = await svc.preview('w1', 'c1', 'weekly', { refresh: true });
    await expect(svc.sendNow('w1', 'c1', 'daily', ['a@example.com'], old.previewId)).rejects.toThrow('no longer available');
    await svc.preview('w1', 'c1', 'weekly', { refresh: true });
    await expect(svc.sendNow('w1', 'c1', 'weekly', ['a@example.com'], old.previewId)).rejects.toThrow('no longer available');
    expect(send).not.toHaveBeenCalled();
  });

  it('still sends a new report to the saved recipients without a preview', async () => {
    expect((await svc.sendNow('w1', 'c1', 'weekly')).recipients).toEqual(['saved@example.com']);
  });
});
