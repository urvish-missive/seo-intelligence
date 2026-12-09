// backend/src/modules/members/member.validation.js
import { z } from 'zod';

export const inviteMemberSchema = z.object({
  email: z.string().trim().email('Invalid email address').toLowerCase(),
  // Optional: people join as Members by default
  roleId: z.string().uuid('Invalid role ID').optional(),
});

export const updateMemberRoleSchema = z.object({
  roleId: z.string().uuid('Invalid role ID'),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
});

export const acceptInvitationSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').optional(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(100)
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
    .regex(/[0-9]/, 'Password must contain at least one number')
    .optional(),
});

// Create accounts directly with generated passwords (up to 50 at once)
export const createAccountsSchema = z
  .object({
    accounts: z
      .array(
        z.object({
          name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
          email: z.string().trim().email('Invalid email address').toLowerCase(),
        })
      )
      .min(1, 'Add at least one account')
      .max(50, 'Add at most 50 accounts at a time'),
    sendCredentials: z.boolean().default(true),
    // Optional access for every account in this batch
    clientIds: z.array(z.string().uuid()).max(500).optional(),
    allowedPages: z
      .array(z.enum(['overview', 'charts', 'insights', 'tracker', 'clients', 'websites', 'ai-assistant', 'reports', 'integrations', 'members']))
      .min(1, 'Choose at least one page')
      .nullable()
      .optional(),
  })
  .refine((d) => new Set(d.accounts.map((a) => a.email)).size === d.accounts.length, {
    message: 'The same email is listed more than once',
    path: ['accounts'],
  });

const pageKeys = z.enum(['overview', 'charts', 'insights', 'tracker', 'clients', 'websites', 'ai-assistant', 'reports', 'integrations', 'members']);

// Which clients a member is assigned to and which pages they may open (null = all pages)
export const memberAccessSchema = z.object({
  clientIds: z.array(z.string().uuid()).max(500).default([]),
  allowedPages: z.array(pageKeys).nullable().default(null),
  // { websiteId: ['https://…', …] } — only these pages of that website; leave a website out for all pages
  allowedUrls: z
    .record(
      z.string().uuid(),
      z.array(z.string().trim().regex(/^https?:\/\/\S+$/i, 'Page addresses must start with https://').max(2048)).max(500)
    )
    .default({}),
});
