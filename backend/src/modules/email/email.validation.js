// backend/src/modules/email/email.validation.js
import { z } from 'zod';

export const upsertEmailConfigSchema = z.object({
  host: z.string().trim().min(1, 'SMTP host is required').max(255),
  port: z.coerce.number().int().min(1, 'Port must be between 1 and 65535').max(65535).default(587),
  secure: z.boolean().default(false),
  username: z.string().trim().min(1, 'SMTP username is required').max(255),
  password: z.string().max(500).optional(),
  fromName: z.string().trim().min(1, 'Sender name is required').max(120).default('Missive SEO Intelligence'),
  fromEmail: z.string().trim().email('Valid sender email is required').max(255),
  isEnabled: z.boolean().default(true),
});

export const testEmailSchema = z.object({
  toEmail: z.string().trim().email('Valid recipient email is required').optional(),
});
