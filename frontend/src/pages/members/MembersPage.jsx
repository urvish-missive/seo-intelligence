// frontend/src/pages/members/MembersPage.jsx
import React, { useState } from 'react';
import { useSelector } from 'react-redux';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  selectActiveWorkspace,
  selectCurrentUser,
  selectCurrentRole,
  selectUserPermissions,
} from '../../features/auth/authSlice.js';
import {
  useGetMembersQuery,
  useInviteMemberMutation,
  useGetInvitationsQuery,
  useResendInvitationMutation,
  useRevokeInvitationMutation,
  useUpdateMemberMutation,
  useRemoveMemberMutation,
  useSendCredentialsMutation,
} from '../../features/members/membersApi.js';
import CreateAccountsModal from '../../features/members/components/CreateAccountsModal.jsx';
import MemberAccessModal from '../../features/members/components/MemberAccessModal.jsx';
import { useGetRolesQuery } from '../../features/roles/rolesApi.js';
import { useGetEmailConfigQuery } from '../../features/integrations/emailApi.js';
import EmailSmtpModal from '../../features/integrations/components/EmailSmtpModal.jsx';
import Modal from '../../components/common/Modal.jsx';
import StatusBadge from '../../components/common/StatusBadge.jsx';
import {
  Users,
  Plus,
  Mail,
  Shield,
  Trash2,
  Send,
  XCircle,
  Copy,
  Check,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  Settings,
  X,
  UserPlus,
  KeyRound,
  Clock,
  SlidersHorizontal,
} from 'lucide-react';
import { useConfirm } from '../../components/common/ConfirmDialog.jsx';

const inviteSchema = z.object({
  email: z.string().trim().email('Invalid email address'),
  roleId: z.string().uuid('Please select a role'),
});

export default function MembersPage() {
  const confirm = useConfirm();
  const workspace = useSelector(selectActiveWorkspace);
  const currentUser = useSelector(selectCurrentUser);
  const currentRole = useSelector(selectCurrentRole);
  const permissions = useSelector(selectUserPermissions);

  const canManageEmail =
    ['super_admin', 'admin'].includes(currentRole?.slug) ||
    permissions.includes('integrations.manage') ||
    permissions.includes('workspace.update');

  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [accessMember, setAccessMember] = useState(null);
  const canManageAccess = permissions.includes('members.update') && permissions.includes('clients.assign');
  const [sendingCredentialsFor, setSendingCredentialsFor] = useState(null);
  const [inviteOutcome, setInviteOutcome] = useState(null); // { email, invitationLink, emailDelivery }
  const [inviteError, setInviteError] = useState('');
  const [notice, setNotice] = useState(null); // { tone: 'good'|'warn'|'bad', text, link? }
  const [copied, setCopied] = useState(false);

  const { data: membersData, isLoading } = useGetMembersQuery(workspace?.id, {
    skip: !workspace?.id,
  });

  const { data: invitationsData } = useGetInvitationsQuery(workspace?.id, {
    skip: !workspace?.id,
  });

  const { data: rolesData } = useGetRolesQuery(workspace?.id, {
    skip: !workspace?.id,
  });

  const { data: emailConfigData } = useGetEmailConfigQuery(workspace?.id, {
    skip: !workspace?.id,
  });
  const emailConfig = emailConfigData?.data || null;

  const [inviteMember, { isLoading: isInviting }] = useInviteMemberMutation();
  const [resendInvitation, { isLoading: isResending }] = useResendInvitationMutation();
  const [revokeInvitation] = useRevokeInvitationMutation();
  const [updateMember] = useUpdateMemberMutation();
  const [removeMember] = useRemoveMemberMutation();
  const [sendCredentials] = useSendCredentialsMutation();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(inviteSchema),
  });

  const handleInvite = async (formData) => {
    setInviteError('');
    try {
      const res = await inviteMember({
        workspaceId: workspace.id,
        ...formData,
      }).unwrap();

      const data = res.data || {};
      setInviteOutcome({
        email: data.email || formData.email,
        invitationLink: data.invitationLink || '',
        emailDelivery: data.emailDelivery || null,
      });
    } catch (err) {
      setInviteError(err?.data?.message || err?.message || 'Failed to send invitation.');
    }
  };

  const handleResend = async (inv) => {
    try {
      const res = await resendInvitation({
        workspaceId: workspace.id,
        invitationId: inv.id,
      }).unwrap();
      const data = res.data || {};
      if (data.emailDelivery?.sent) {
        setNotice({ tone: 'good', text: `Invitation email resent to ${inv.email}.` });
      } else {
        setNotice({
          tone: 'warn',
          text: data.emailDelivery?.reason || `Invitation link regenerated for ${inv.email}, but email could not be sent.`,
          link: data.invitationLink || '',
        });
      }
    } catch (err) {
      setNotice({ tone: 'bad', text: err?.data?.message || 'Could not resend invitation.' });
    }
  };

  const handleRoleChange = async (memberId, newRoleId) => {
    try {
      await updateMember({
        workspaceId: workspace.id,
        memberId,
        roleId: newRoleId,
      }).unwrap();
    } catch (err) {
      console.error('Role update error:', err);
    }
  };

  // Email a fresh temporary password and the sign-in link to a member
  const handleSendCredentials = async (m) => {
    const replacing = !m.awaitingFirstLogin;
    const ok = await confirm({
      title: `Send sign-in details to ${m.name}?`,
      message: replacing
        ? `This creates a new temporary password for ${m.email} and emails it. Their current password stops working and they must choose a new one at next sign-in.`
        : `This emails ${m.email} a new temporary password and the sign-in link. Any earlier temporary password stops working.`,
      confirmText: 'Send credentials',
      tone: replacing ? 'danger' : undefined,
    });
    if (!ok) return;
    setSendingCredentialsFor(m.id);
    try {
      const res = await sendCredentials({ workspaceId: workspace.id, memberId: m.id }).unwrap();
      const d = res.data || {};
      if (d.emailDelivery?.sent) {
        setNotice({ tone: 'good', text: `Sign-in details emailed to ${d.email}.` });
      } else {
        setNotice({
          tone: 'warn',
          text: `New temporary password created for ${d.email}, but the email was not sent${d.emailDelivery?.reason ? `: ${d.emailDelivery.reason}` : '.'} Share these details yourself:`,
          link: `Email: ${d.email}  Temporary password: ${d.temporaryPassword}`,
          copyLabel: 'Copy details',
        });
      }
    } catch (err) {
      setNotice({ tone: 'bad', text: err?.data?.message || 'Could not send sign-in details.' });
    } finally {
      setSendingCredentialsFor(null);
    }
  };

  const handleRemove = async (memberId, memberName) => {
    if (await confirm({ title: `Remove ${memberName}?`, message: 'They will lose access to this workspace immediately.', confirmText: 'Remove', tone: 'danger' })) {
      await removeMember({ workspaceId: workspace.id, memberId });
    }
  };

  const members = membersData?.data || [];
  const invitations = invitationsData?.data || [];
  const roles = rolesData?.data || [];

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-surface-900 tracking-tight">Team Members</h1>
          <p className="text-sm text-surface-500 mt-1">
            Add team accounts with generated passwords, email their sign-in details, and set what each role can access.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canManageEmail && (
            <button onClick={() => setIsEmailModalOpen(true)} className="btn-secondary">
              <Mail className="w-4 h-4" />
              <span>{emailConfig?.configured ? 'Email Settings' : 'Configure Email (SMTP)'}</span>
            </button>
          )}
          {permissions.includes('members.invite') && (
            <button
              onClick={() => {
                setIsInviteOpen(true);
                setInviteOutcome(null);
                setInviteError('');
                reset();
              }}
              className="btn-secondary"
            >
              <Plus className="w-4 h-4" />
              <span>Invite by Link</span>
            </button>
          )}
          {permissions.includes('members.invite') && (
            <button onClick={() => setIsCreateOpen(true)} className="btn-primary">
              <UserPlus className="w-4 h-4" />
              <span>Add Accounts</span>
            </button>
          )}
        </div>
      </div>

      {/* Email Integration Status Banner */}
      {emailConfig && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            emailConfig.configured
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {emailConfig.configured ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
            )}
            <span>
              {emailConfig.configured ? (
                <>
                  <strong>Email invitations active:</strong> Invites are sent automatically from{' '}
                  <span className="font-mono">
                    {(emailConfig.workspaceConfig || emailConfig.envConfig)?.fromEmail}
                  </span>
                  .
                </>
              ) : (
                <>
                  <strong>Email delivery not configured:</strong> Invitations currently generate a manual link. Configure SMTP (e.g., Gmail, Outlook, or custom SMTP) to send invite emails automatically.
                </>
              )}
            </span>
          </div>
          {canManageEmail && (
            <button
              type="button"
              onClick={() => setIsEmailModalOpen(true)}
              className="btn-secondary btn-sm self-start sm:self-auto whitespace-nowrap"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>{emailConfig.configured ? 'Manage SMTP' : 'Setup SMTP'}</span>
            </button>
          )}
        </div>
      )}

      {notice && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-start justify-between gap-3 ${
            notice.tone === 'good'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : notice.tone === 'warn'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="space-y-2 flex-1 min-w-0">
            <p className="font-medium">{notice.text}</p>
            {notice.link && (
              <div className="flex items-center gap-2">
                <input type="text" readOnly value={notice.link} className="input font-mono text-2xs py-1 flex-1" />
                <button
                  type="button"
                  onClick={() => navigator.clipboard.writeText(notice.link)}
                  className="btn-secondary btn-sm whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{notice.copyLabel || 'Copy Link'}</span>
                </button>
              </div>
            )}
          </div>
          <button type="button" onClick={() => setNotice(null)} className="p-0.5 opacity-60 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Members Table */}
      <div className="card overflow-hidden">
        <div className="card-header border-b border-surface-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-surface-900">Active Members ({members.length})</h2>
          <span className="text-xs text-surface-400">Owner protection active</span>
        </div>
        {isLoading ? (
          <div className="p-12 text-center text-sm text-surface-400">Loading members…</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Email</th>
                <th>Role</th>
                <th>Access</th>
                <th>Status</th>
                <th>Joined</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const isSelf = m.userId === currentUser?.id;
                return (
                  <tr key={m.id}>
                    <td>
                      <div className="font-semibold text-surface-900 flex items-center gap-2">
                        <div className="w-7 h-7 rounded-full bg-brand-600 text-white flex items-center justify-center text-xs font-bold">
                          {m.name.charAt(0)}
                        </div>
                        <div>
                          <span>{m.name}</span>
                          {m.isOwner && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-2xs font-bold">
                              Owner
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="text-surface-600 text-xs">{m.email}</td>
                    <td>
                      {permissions.includes('members.update') && !m.isOwner ? (
                        <select
                          className="input py-1 text-xs w-36"
                          value={m.role.id}
                          onChange={(e) => handleRoleChange(m.id, e.target.value)}
                        >
                          {roles.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-surface-700">
                          <Shield className="w-3 h-3 text-brand-600" />
                          {m.role.name}
                        </span>
                      )}
                    </td>
                    <td className="text-xs text-surface-600 whitespace-nowrap">
                      {m.isOwner ? (
                        <span className="text-surface-400">Full access</span>
                      ) : (
                        <>
                          <div>{m.seesAllClients ? 'All clients' : `${m.assignedClients} client${m.assignedClients === 1 ? '' : 's'}`}</div>
                          <div className="text-2xs text-surface-400">{Array.isArray(m.allowedPages) ? `${m.allowedPages.length} pages` : 'All pages'}</div>
                        </>
                      )}
                    </td>
                    <td>
                      {m.awaitingFirstLogin ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-2xs font-semibold" title="Has not signed in and set their own password yet">
                          <Clock className="w-3 h-3" /> Awaiting first sign-in
                        </span>
                      ) : (
                        <StatusBadge status={m.membershipStatus} />
                      )}
                    </td>
                    <td className="text-xs text-surface-400">
                      {m.joinedAt ? new Date(m.joinedAt).toLocaleDateString() : 'Pending'}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      {canManageAccess && !m.isOwner && !isSelf && (
                        <button
                          onClick={() => setAccessMember(m)}
                          title="Choose clients and pages for this member"
                          className="btn-ghost btn-sm text-surface-600"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>Access</span>
                        </button>
                      )}
                      {permissions.includes('members.invite') && !m.isOwner && !isSelf && (
                        <button
                          onClick={() => handleSendCredentials(m)}
                          disabled={sendingCredentialsFor === m.id}
                          title={m.awaitingFirstLogin ? 'Email sign-in details (new temporary password)' : 'Reset password and email new sign-in details'}
                          className={`btn-ghost btn-sm ${m.awaitingFirstLogin ? 'text-brand-600' : 'text-surface-500'}`}
                        >
                          {m.awaitingFirstLogin ? <Send className="w-3.5 h-3.5" /> : <KeyRound className="w-3.5 h-3.5" />}
                          <span>{sendingCredentialsFor === m.id ? 'Sending…' : m.awaitingFirstLogin ? 'Send credentials' : 'Reset & send'}</span>
                        </button>
                      )}
                      {permissions.includes('members.remove') && !m.isOwner && !isSelf && (
                        <button
                          onClick={() => handleRemove(m.id, m.name)}
                          title="Remove Member"
                          className="p-1.5 text-surface-400 hover:text-danger-600 rounded transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pending Invitations Section */}
      {invitations.length > 0 && (
        <div className="card overflow-hidden">
          <div className="card-header border-b border-surface-100">
            <h2 className="text-sm font-semibold text-surface-900">
              Pending Invitations ({invitations.length})
            </h2>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>Invited Email</th>
                <th>Role</th>
                <th>Invited By</th>
                <th>Expires</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {invitations.map((inv) => (
                <tr key={inv.id}>
                  <td className="font-medium text-surface-900">{inv.email}</td>
                  <td>
                    <span className="text-xs text-surface-700 font-medium">{inv.role.name}</span>
                  </td>
                  <td className="text-xs text-surface-500">{inv.invitedBy?.name || 'Admin'}</td>
                  <td className="text-xs text-surface-400">
                    {new Date(inv.expiresAt).toLocaleDateString()}
                  </td>
                  <td className="text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => handleResend(inv)}
                        disabled={isResending}
                        title="Resend invitation email"
                        className="btn-ghost btn-sm text-brand-600"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Resend</span>
                      </button>
                      <button
                        onClick={() =>
                          revokeInvitation({ workspaceId: workspace.id, invitationId: inv.id })
                        }
                        title="Revoke invitation"
                        className="p-1 text-surface-400 hover:text-danger-600"
                      >
                        <XCircle className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Invite Member Modal */}
      <Modal isOpen={isInviteOpen} onClose={() => setIsInviteOpen(false)} title="Invite Team Member">
        {inviteOutcome ? (
          <div className="space-y-4">
            {inviteOutcome.emailDelivery?.sent ? (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-xs flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0" />
                <div>
                  <p className="font-semibold">Invitation email sent!</p>
                  <p className="mt-0.5">
                    We emailed the onboarding link to <strong>{inviteOutcome.email}</strong> from{' '}
                    <span className="font-mono">{inviteOutcome.emailDelivery.fromEmail}</span>.
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-xs flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 flex-shrink-0" />
                <div>
                  <p className="font-semibold">Invitation created, but email was not sent</p>
                  <p className="mt-0.5">
                    {inviteOutcome.emailDelivery?.reason || 'Configure SMTP email integration to send invitations automatically.'}
                  </p>
                </div>
              </div>
            )}

            {inviteOutcome.invitationLink && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-surface-600">
                  {inviteOutcome.emailDelivery?.sent ? 'Backup Invite Link' : 'Shareable Onboarding Link'}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={inviteOutcome.invitationLink}
                    className="input font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(inviteOutcome.invitationLink);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    }}
                    className="btn-secondary whitespace-nowrap"
                  >
                    {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                    <span>{copied ? 'Copied' : 'Copy Link'}</span>
                  </button>
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-surface-100">
              <button onClick={() => { setIsInviteOpen(false); setInviteOutcome(null); reset(); }} className="btn-primary">
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit(handleInvite)} className="space-y-4">
            {inviteError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                <span>{inviteError}</span>
              </div>
            )}

            <div>
              <label className="label">Specialist Email Address *</label>
              <input
                type="email"
                className={`input ${errors.email ? 'input-error' : ''}`}
                placeholder="colleague@agency.com"
                {...register('email')}
              />
              {errors.email && <p className="field-error">{errors.email.message}</p>}
            </div>

            <div>
              <label className="label">Assigned Role *</label>
              <select className={`input ${errors.roleId ? 'input-error' : ''}`} {...register('roleId')}>
                <option value="">Select an access role…</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} — {r.description}
                  </option>
                ))}
              </select>
              {errors.roleId && <p className="field-error">{errors.roleId.message}</p>}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-surface-100">
              <button type="button" onClick={() => setIsInviteOpen(false)} className="btn-secondary">
                Cancel
              </button>
              <button type="submit" disabled={isInviting} className="btn-primary">
                {isInviting
                  ? emailConfig?.configured
                    ? 'Sending Invitation Email…'
                    : 'Generating Invitation…'
                  : emailConfig?.configured
                  ? 'Send Email Invitation'
                  : 'Generate Invitation'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <MemberAccessModal
        member={accessMember}
        workspaceId={workspace?.id}
        onClose={() => setAccessMember(null)}
        onSaved={(text) => setNotice({ tone: 'good', text })}
      />

      <CreateAccountsModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        workspaceId={workspace?.id}
        roles={roles}
        emailConfigured={Boolean(emailConfig?.configured)}
      />

      <EmailSmtpModal
        isOpen={isEmailModalOpen}
        onClose={() => setIsEmailModalOpen(false)}
        workspaceId={workspace?.id}
        emailConfig={emailConfig}
        defaultUserEmail={currentUser?.email}
        onNotice={setNotice}
      />
    </div>
  );
}
