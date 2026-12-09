// backend/src/modules/members/member.service.js
// Member and Invitation management service.

import prisma from '../../config/database.js';
import {
  generateRandomToken,
  hashToken,
  hashPassword,
  generateTemporaryPassword,
} from '../auth/auth.utils.js';
import {
  NotFoundError,
  ForbiddenError,
  ConflictError,
  AppError,
} from '../../middleware/errorHandler.js';
import { emailService } from '../email/email.service.js';
import { APP_PAGES, parseAllowedPages, serializeAllowedPages, MEMBER_ROLE_SLUG, parseAllowedUrls, serializeAllowedUrls } from './pageAccess.js';

const isSuperAdmin = (roleSlug) => roleSlug === 'super_admin' || roleSlug === 'SUPER_ADMIN';
// These roles see every client in the workspace, so client assignment doesn't limit them
const SEES_ALL_CLIENTS = ['super_admin', 'SUPER_ADMIN'];

// Every account that isn't a Super Admin uses the Member role
async function getMemberRole() {
  const role = await prisma.role.findFirst({ where: { slug: MEMBER_ROLE_SLUG, workspaceId: null } });
  if (!role) throw new AppError('The Member role is missing. Restart the server to create it.', 500);
  return role;
}

export class MemberService {
  /**
   * Build the onboarding URL and send the invitation email via configured SMTP.
   */
  async _deliverInvitationEmail({ workspaceId, invitation, rawToken, actorUserId }) {
    const baseUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
    const invitationLink = `${baseUrl}/accept-invitation?token=${rawToken}`;

    let inviter = invitation.invitedBy;
    if (actorUserId && (!inviter || inviter.id !== actorUserId)) {
      inviter = await prisma.user.findUnique({
        where: { id: actorUserId },
        select: { id: true, name: true, email: true },
      });
    }

    const emailDelivery = await emailService.sendInvitationEmail({
      workspaceId,
      workspaceName: invitation.workspace?.name || 'Workspace',
      inviterName: inviter?.name || 'An administrator',
      inviterEmail: inviter?.email || undefined,
      recipientEmail: invitation.email,
      roleName: invitation.role?.name || 'Member',
      invitationLink,
      expiresAt: invitation.expiresAt,
    });

    return { invitationLink, emailDelivery };
  }
  /**
   * List members of a workspace
   */
  async listMembers(workspaceId) {
    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { ownerId: true },
    });

    if (!workspace) throw new NotFoundError('Workspace');

    const members = await prisma.membership.findMany({
      where: { workspaceId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            avatar: true,
            status: true,
            lastLoginAt: true,
            mustChangePassword: true,
          },
        },
        role: {
          select: {
            id: true,
            name: true,
            slug: true,
            description: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    const assignments = await prisma.clientMember.groupBy({
      by: ['userId'],
      where: { client: { workspaceId }, userId: { in: members.map((m) => m.userId) } },
      _count: { _all: true },
    });
    const assignedByUser = new Map(assignments.map((a) => [a.userId, a._count._all]));

    return members.map(m => ({
      id: m.id,
      userId: m.user.id,
      name: m.user.name,
      email: m.user.email,
      avatar: m.user.avatar,
      userStatus: m.user.status,
      membershipStatus: m.status,
      role: m.role,
      isOwner: workspace.ownerId === m.user.id,
      // Still on a generated password: has not signed in and set their own yet
      awaitingFirstLogin: Boolean(m.user.mustChangePassword),
      allowedPages: parseAllowedPages(m.allowedPages),
      seesAllClients: SEES_ALL_CLIENTS.includes(m.role.slug),
      assignedClients: assignedByUser.get(m.user.id) || 0,
      lastLoginAt: m.user.lastLoginAt,
      joinedAt: m.joinedAt,
      invitedAt: m.invitedAt,
    }));
  }

  /**
   * Invite a new user to the workspace
   */
  async inviteMember(workspaceId, invitedById, currentUserRole, { email, roleId }) {
    // 1. Invited people join as Members unless a role is given
    const role = roleId
      ? await prisma.role.findFirst({ where: { id: roleId, OR: [{ workspaceId }, { workspaceId: null }] } })
      : await getMemberRole();

    if (!role) throw new NotFoundError('Role');

    // 2. Privilege Escalation Prevention: Only Super Admin can invite someone as Super Admin
    if (role.slug === 'super_admin' && currentUserRole !== 'super_admin' && currentUserRole !== 'SUPER_ADMIN') {
      throw new ForbiddenError('Only a Super Admin can invite members with the Super Admin role');
    }

    // 3. Check if user already exists and is already a member
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      const existingMembership = await prisma.membership.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId,
            userId: existingUser.id,
          },
        },
      });

      if (existingMembership) {
        throw new ConflictError('User is already a member of this workspace');
      }
    }

    // 4. Check for active pending invitation
    const existingInvite = await prisma.invitation.findFirst({
      where: {
        workspaceId,
        email,
        status: 'PENDING',
        expiresAt: { gt: new Date() },
      },
    });

    if (existingInvite) {
      throw new ConflictError('A pending invitation for this email address already exists');
    }

    // 5. Generate secure invitation token
    const rawToken = generateRandomToken(40);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    const invitation = await prisma.invitation.create({
      data: {
        workspaceId,
        email,
        roleId: role.id,
        invitedById,
        tokenHash,
        expiresAt,
        status: 'PENDING',
      },
      include: {
        workspace: { select: { name: true } },
        role: { select: { name: true } },
        invitedBy: { select: { id: true, name: true, email: true } },
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId: invitedById,
        action: 'member.invited',
        entityType: 'Invitation',
        entityId: invitation.id,
        metadata: { email, roleName: role.name },
      },
    });

    const isDev = process.env.NODE_ENV !== 'production';
    const { invitationLink, emailDelivery } = await this._deliverInvitationEmail({
      workspaceId,
      invitation,
      rawToken,
      actorUserId: invitedById,
    });

    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      emailDelivery,
      invitationLink: isDev || !emailDelivery.sent ? invitationLink : undefined,
      devToken: isDev ? rawToken : undefined,
    };
  }

  /**
   * List pending invitations in a workspace
   */
  async listInvitations(workspaceId) {
    return prisma.invitation.findMany({
      where: {
        workspaceId,
        status: 'PENDING',
      },
      include: {
        role: { select: { id: true, name: true, slug: true } },
        invitedBy: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Resend invitation
   */
  async resendInvitation(workspaceId, invitationId, userId) {
    const invitation = await prisma.invitation.findFirst({
      where: { id: invitationId, workspaceId, status: 'PENDING' },
      include: {
        workspace: { select: { name: true } },
        role: { select: { name: true } },
        invitedBy: { select: { id: true, name: true, email: true } },
      },
    });

    if (!invitation) throw new NotFoundError('Invitation');

    const rawToken = generateRandomToken(40);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const updated = await prisma.invitation.update({
      where: { id: invitationId },
      data: {
        tokenHash,
        expiresAt,
      },
      include: {
        workspace: { select: { name: true } },
        role: { select: { name: true } },
        invitedBy: { select: { id: true, name: true, email: true } },
      },
    });

    const isDev = process.env.NODE_ENV !== 'production';
    const { invitationLink, emailDelivery } = await this._deliverInvitationEmail({
      workspaceId,
      invitation: updated,
      rawToken,
      actorUserId: userId,
    });

    return {
      message: emailDelivery.sent
        ? `Invitation email sent to ${updated.email}`
        : 'Invitation regenerated (email not sent — share link manually)',
      emailDelivery,
      invitationLink: isDev || !emailDelivery.sent ? invitationLink : undefined,
      devToken: isDev ? rawToken : undefined,
    };
  }

  /**
   * Revoke an invitation
   */
  async revokeInvitation(workspaceId, invitationId, userId) {
    const invitation = await prisma.invitation.findFirst({
      where: { id: invitationId, workspaceId },
    });

    if (!invitation) throw new NotFoundError('Invitation');

    await prisma.invitation.update({
      where: { id: invitationId },
      data: { status: 'REVOKED' },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId,
        action: 'invitation.revoked',
        entityType: 'Invitation',
        entityId: invitationId,
      },
    });

    return { message: 'Invitation revoked successfully' };
  }

  /**
   * Accept an invitation
   */
  async acceptInvitation(token, { name, password }) {
    const tokenHash = hashToken(token);

    const invitation = await prisma.invitation.findUnique({
      where: { tokenHash },
      include: {
        workspace: true,
        role: true,
      },
    });

    if (!invitation || invitation.status !== 'PENDING') {
      throw new AppError('Invitation is invalid or has already been used', 400);
    }

    if (invitation.expiresAt < new Date()) {
      await prisma.invitation.update({
        where: { id: invitation.id },
        data: { status: 'EXPIRED' },
      });
      throw new AppError('Invitation has expired. Please request a new invitation.', 400);
    }

    let user = await prisma.user.findUnique({
      where: { email: invitation.email },
    });

    if (!user) {
      if (!password || !name) {
        throw new AppError('Name and password are required to register an account', 400);
      }
      const passwordHash = await hashPassword(password);
      user = await prisma.user.create({
        data: {
          name,
          email: invitation.email,
          passwordHash,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
        },
      });
    }

    // Create or reactivate membership
    await prisma.membership.upsert({
      where: {
        workspaceId_userId: {
          workspaceId: invitation.workspaceId,
          userId: user.id,
        },
      },
      update: {
        roleId: invitation.roleId,
        status: 'ACTIVE',
        joinedAt: new Date(),
      },
      create: {
        workspaceId: invitation.workspaceId,
        userId: user.id,
        roleId: invitation.roleId,
        status: 'ACTIVE',
        joinedAt: new Date(),
      },
    });

    // Mark invitation accepted
    await prisma.invitation.update({
      where: { id: invitation.id },
      data: {
        status: 'ACCEPTED',
        acceptedAt: new Date(),
      },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId: invitation.workspaceId,
        userId: user.id,
        action: 'invitation.accepted',
        entityType: 'User',
        entityId: user.id,
      },
    });

    return {
      message: 'Invitation accepted successfully. You may now log in.',
      workspaceName: invitation.workspace.name,
      email: user.email,
    };
  }

  /**
   * Update member role / status
   */
  async updateMember(workspaceId, memberId, currentUserId, currentUserRole, { roleId, status }) {
    const membership = await prisma.membership.findFirst({
      where: { id: memberId, workspaceId },
      include: { workspace: true, user: true, role: true },
    });

    if (!membership) throw new NotFoundError('Member');

    // Owner protection: cannot demote or suspend workspace owner
    if (membership.workspace.ownerId === membership.userId) {
      if (status && status !== 'ACTIVE') {
        throw new ForbiddenError('Cannot change the status of the workspace owner');
      }
    }

    // Privilege escalation check
    if (roleId) {
      const targetRole = await prisma.role.findFirst({
        where: { id: roleId, OR: [{ workspaceId }, { workspaceId: null }] },
      });
      if (!targetRole) throw new NotFoundError('Target role');

      if (targetRole.slug === 'super_admin' && currentUserRole !== 'super_admin' && currentUserRole !== 'SUPER_ADMIN') {
        throw new ForbiddenError('Only a Super Admin can promote a member to Super Admin');
      }
    }

    const updated = await prisma.membership.update({
      where: { id: memberId },
      data: {
        ...(roleId ? { roleId } : {}),
        ...(status ? { status } : {}),
      },
      include: { role: true, user: true },
    });

    await prisma.auditLog.create({
      data: {
        workspaceId,
        userId: currentUserId,
        action: 'member.updated',
        entityType: 'Membership',
        entityId: memberId,
        metadata: { roleId, status, targetUser: membership.user.email },
      },
    });

    return updated;
  }

  /**
   * Find a role usable in this workspace and block Super Admin unless the actor is one.
   */
  async _resolveAssignableRole(workspaceId, roleId, currentUserRole) {
    const role = await prisma.role.findFirst({
      where: { id: roleId, OR: [{ workspaceId }, { workspaceId: null }] },
    });
    if (!role) throw new NotFoundError('Role');
    if (role.slug === 'super_admin' && !isSuperAdmin(currentUserRole)) {
      throw new ForbiddenError('Only a Super Admin can give someone the Super Admin role');
    }
    return role;
  }

  /**
   * Email a member their sign-in address and temporary password.
   */
  async _deliverCredentialsEmail({ workspaceId, user, roleName, temporaryPassword, actorUserId }) {
    const [workspace, sender] = await Promise.all([
      prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
      prisma.user.findUnique({ where: { id: actorUserId }, select: { name: true, email: true } }),
    ]);
    const baseUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
    return emailService.sendCredentialsEmail({
      workspaceId,
      workspaceName: workspace?.name || 'Workspace',
      senderName: sender?.name || 'An administrator',
      senderEmail: sender?.email || undefined,
      recipientName: user.name,
      recipientEmail: user.email,
      roleName,
      loginUrl: `${baseUrl}/login`,
      temporaryPassword,
    });
  }

  /**
   * Create one or more accounts directly, each with a generated temporary password.
   * The user must set their own password at first login.
   * Each row succeeds or fails on its own; the results say which.
   * The temporary password is returned once, so the admin can share it if email fails.
   */
  async createAccounts(workspaceId, actorUserId, currentUserRole, { accounts, sendCredentials, clientIds, allowedPages }) {
    const results = [];
    const validClientIds = clientIds?.length
      ? (await prisma.client.findMany({ where: { workspaceId, id: { in: clientIds } }, select: { id: true } })).map((c) => c.id)
      : [];
    const pagesValue = serializeAllowedPages(allowedPages);

    const memberRole = await getMemberRole();
    for (const { name, email } of accounts) {
      try {
        const role = memberRole;

        const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
        if (existing) {
          const member = await prisma.membership.findUnique({
            where: { workspaceId_userId: { workspaceId, userId: existing.id } },
            select: { id: true },
          });
          throw new ConflictError(
            member
              ? 'Already a member of this workspace'
              : 'This email already has an account. Use "Invite by link" to add them to this workspace.'
          );
        }

        const temporaryPassword = generateTemporaryPassword();
        const passwordHash = await hashPassword(temporaryPassword);

        const { user, membership } = await prisma.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: { name, email, passwordHash, status: 'ACTIVE', mustChangePassword: true },
          });
          const membership = await tx.membership.create({
            data: { workspaceId, userId: user.id, roleId: role.id, status: 'ACTIVE', invitedBy: actorUserId, allowedPages: pagesValue },
          });
          if (validClientIds.length) {
            await tx.clientMember.createMany({
              data: validClientIds.map((clientId) => ({ clientId, userId: user.id, assignedById: actorUserId })),
              skipDuplicates: true,
            });
          }
          await tx.auditLog.create({
            data: {
              workspaceId,
              userId: actorUserId,
              action: 'member.account_created',
              entityType: 'Membership',
              entityId: membership.id,
              metadata: { email, roleName: role.name },
            },
          });
          return { user, membership };
        });

        const emailDelivery = sendCredentials
          ? await this._deliverCredentialsEmail({ workspaceId, user, roleName: role.name, temporaryPassword, actorUserId })
          : { sent: false, skipped: true };

        results.push({
          email,
          name,
          ok: true,
          memberId: membership.id,
          role: { id: role.id, name: role.name, slug: role.slug },
          temporaryPassword,
          emailDelivery,
        });
      } catch (err) {
        if (!err.isOperational) throw err;
        results.push({ email, name, ok: false, error: err.message });
      }
    }

    return {
      created: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    };
  }

  /**
   * Issue a fresh temporary password for a member and email it with their sign-in details.
   * Signs them out everywhere and asks for a new password at next login.
   */
  async sendCredentials(workspaceId, memberId, actorUserId, currentUserRole) {
    const membership = await prisma.membership.findFirst({
      where: { id: memberId, workspaceId },
      include: { workspace: { select: { ownerId: true } }, user: true, role: true },
    });
    if (!membership) throw new NotFoundError('Member');
    if (membership.userId === actorUserId) {
      throw new ForbiddenError('You cannot reset your own password here. Use Change password instead.');
    }
    if (membership.workspace.ownerId === membership.userId) {
      throw new ForbiddenError("The workspace owner's password cannot be reset by others");
    }
    if (membership.role.slug === 'super_admin' && !isSuperAdmin(currentUserRole)) {
      throw new ForbiddenError("Only a Super Admin can reset a Super Admin's password");
    }

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: membership.userId },
        data: { passwordHash, mustChangePassword: true },
      }),
      prisma.refreshToken.updateMany({
        where: { userId: membership.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      prisma.auditLog.create({
        data: {
          workspaceId,
          userId: actorUserId,
          action: 'member.credentials_sent',
          entityType: 'Membership',
          entityId: membership.id,
          metadata: { email: membership.user.email },
        },
      }),
    ]);

    const emailDelivery = await this._deliverCredentialsEmail({
      workspaceId,
      user: membership.user,
      roleName: membership.role.name,
      temporaryPassword,
      actorUserId,
    });

    return { email: membership.user.email, temporaryPassword, emailDelivery };
  }

  /**
   * Load a member and check the actor may change their access.
   */
  async _loadMemberForAccess(workspaceId, memberId, actorUserId, currentUserRole) {
    const membership = await prisma.membership.findFirst({
      where: { id: memberId, workspaceId },
      include: {
        workspace: { select: { ownerId: true } },
        user: { select: { id: true, name: true, email: true } },
        role: { select: { id: true, name: true, slug: true } },
      },
    });
    if (!membership) throw new NotFoundError('Member');
    return membership;
  }

  _assertCanEditAccess(membership, actorUserId, currentUserRole) {
    if (membership.userId === actorUserId) throw new ForbiddenError('You cannot change your own access');
    if (membership.workspace.ownerId === membership.userId) throw new ForbiddenError("The workspace owner's access cannot be limited");
    if (isSuperAdmin(membership.role.slug) && !isSuperAdmin(currentUserRole)) {
      throw new ForbiddenError("Only a Super Admin can change a Super Admin's access");
    }
  }

  /**
   * A member's client assignments and page access, with every client in the workspace to choose from.
   */
  async getMemberAccess(workspaceId, memberId, actorUserId, currentUserRole) {
    const membership = await this._loadMemberForAccess(workspaceId, memberId, actorUserId, currentUserRole);
    const [clients, assigned] = await Promise.all([
      prisma.client.findMany({
        where: { workspaceId, archivedAt: null },
        select: { id: true, name: true, websites: { where: { status: { not: 'ARCHIVED' } }, select: { id: true, name: true, domain: true }, orderBy: { name: 'asc' } } },
        orderBy: { name: 'asc' },
      }),
      prisma.clientMember.findMany({
        where: { userId: membership.userId, client: { workspaceId } },
        select: { clientId: true },
      }),
    ]);
    const assignedIds = new Set(assigned.map((a) => a.clientId));
    const isOwner = membership.workspace.ownerId === membership.userId;
    return {
      member: { id: membership.id, userId: membership.userId, name: membership.user.name, email: membership.user.email, role: membership.role, isOwner },
      seesAllClients: SEES_ALL_CLIENTS.includes(membership.role.slug),
      editable: !isOwner && membership.userId !== actorUserId && (!isSuperAdmin(membership.role.slug) || isSuperAdmin(currentUserRole)),
      clients: clients.map((c) => ({ id: c.id, name: c.name, websites: c.websites.length, websiteList: c.websites, assigned: assignedIds.has(c.id) })),
      pages: APP_PAGES,
      allowedPages: parseAllowedPages(membership.allowedPages),
      allowedUrls: parseAllowedUrls(membership.allowedUrls) || {},
    };
  }

  /**
   * Replace a member's client assignments and page access.
   * clientIds: the full set of clients they should be assigned to.
   * allowedPages: page keys, or null for every page their role allows.
   */
  async updateMemberAccess(workspaceId, memberId, actorUserId, currentUserRole, { clientIds, allowedPages, allowedUrls }) {
    const membership = await this._loadMemberForAccess(workspaceId, memberId, actorUserId, currentUserRole);
    this._assertCanEditAccess(membership, actorUserId, currentUserRole);

    const wanted = (await prisma.client.findMany({ where: { workspaceId, id: { in: clientIds } }, select: { id: true } })).map((c) => c.id);
    const pagesValue = serializeAllowedPages(allowedPages);
    // Page limits only for websites of their clients
    const ownSites = new Set(
      (await prisma.website.findMany({ where: { workspaceId, clientId: { in: wanted } }, select: { id: true } })).map((w) => w.id)
    );
    const urlsValue = serializeAllowedUrls(
      Object.fromEntries(Object.entries(allowedUrls || {}).filter(([websiteId]) => ownSites.has(websiteId)))
    );

    await prisma.$transaction([
      prisma.clientMember.deleteMany({
        where: { userId: membership.userId, client: { workspaceId }, clientId: { notIn: wanted } },
      }),
      prisma.clientMember.createMany({
        data: wanted.map((clientId) => ({ clientId, userId: membership.userId, assignedById: actorUserId })),
        skipDuplicates: true,
      }),
      prisma.membership.update({ where: { id: membership.id }, data: { allowedPages: pagesValue, allowedUrls: urlsValue } }),
      prisma.auditLog.create({
        data: {
          workspaceId,
          userId: actorUserId,
          action: 'member.access_updated',
          entityType: 'Membership',
          entityId: membership.id,
          metadata: { email: membership.user.email, clients: wanted.length, pages: parseAllowedPages(pagesValue) ?? 'all', limitedWebsites: Object.keys(parseAllowedUrls(urlsValue) || {}).length },
        },
      }),
    ]);

    return this.getMemberAccess(workspaceId, memberId, actorUserId, currentUserRole);
  }

  /**
   * Remove member from workspace
   */
  async removeMember(workspaceId, memberId, currentUserId) {
    const membership = await prisma.membership.findFirst({
      where: { id: memberId, workspaceId },
      include: { workspace: true, user: true },
    });

    if (!membership) throw new NotFoundError('Member');

    // Owner protection: owner CANNOT be removed!
    if (membership.workspace.ownerId === membership.userId) {
      throw new ForbiddenError('Cannot remove the workspace owner');
    }

    await prisma.$transaction([
      prisma.membership.delete({ where: { id: memberId } }),
      // Also unassign from any client memberships in this workspace
      prisma.clientMember.deleteMany({
        where: {
          userId: membership.userId,
          client: { workspaceId },
        },
      }),
      prisma.auditLog.create({
        data: {
          workspaceId,
          userId: currentUserId,
          action: 'member.removed',
          entityType: 'Membership',
          entityId: memberId,
          metadata: { removedUser: membership.user.email },
        },
      }),
    ]);

    return { message: 'Member removed from workspace successfully' };
  }
}

export const memberService = new MemberService();
export default memberService;
