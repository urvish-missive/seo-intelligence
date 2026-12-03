// frontend/src/features/integrations/components/AccountsTab.jsx
// Every connected account in one place: Google (GA4 + Search Console),
// Microsoft Clarity projects and Bing Webmaster Tools accounts. Add as many
// as you like; each website then picks which one each tool uses.

import React, { useState } from 'react';
import { Plus, Unlink, Pencil, KeyRound, Loader2 } from 'lucide-react';
import { useLazyGetGoogleAuthUrlQuery, useDisconnectGoogleAccountMutation, useDisconnectClarityProjectMutation, useReplaceClarityTokenMutation } from '../integrationsApi.js';
import { useCreateBingAccountMutation, useUpdateBingAccountMutation, useDeleteBingAccountMutation } from '../bingApi.js';
import { useConfirm } from '../../../components/common/ConfirmDialog.jsx';
import ConnectClarityModal from './ConnectClarityModal.jsx';
import EmailSmtpModal from './EmailSmtpModal.jsx';
import { StatusPill, ToolIcon, UsedBy, AccountFormDialog, errorText, timeAgo } from './integrationUi.jsx';

function Section({ type, title, subtitle, addLabel, onAdd, adding, children, count }) {
  return (
    <section className="card">
      <div className="px-5 py-4 border-b border-surface-100 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <ToolIcon type={type} size="w-9 h-9" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-surface-900">
              {title} <span className="text-surface-400 font-normal">({count})</span>
            </h2>
            <p className="text-xs text-surface-500">{subtitle}</p>
          </div>
        </div>
        <button type="button" className="btn-secondary btn-sm" onClick={onAdd} disabled={adding}>
          {adding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          {addLabel}
        </button>
      </div>
      {children}
    </section>
  );
}

function Row({ title, meta, status, usedBy, actions }) {
  return (
    <li className="px-5 py-3.5 flex flex-col lg:flex-row lg:items-center gap-3">
      <div className="min-w-0 lg:w-72 flex-shrink-0">
        <p className="text-sm font-medium text-surface-900 truncate">{title}</p>
        <p className="text-xs text-surface-500 truncate">{meta}</p>
      </div>
      <div className="flex-1 min-w-0">
        <UsedBy items={usedBy} />
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">
        {status}
        {actions}
      </div>
    </li>
  );
}

const Empty = ({ text }) => <p className="px-5 py-6 text-center text-sm text-surface-500">{text}</p>;

export default function AccountsTab({ workspaceId, websites, googleAccounts, clarityConnections, bingAccounts, emailConfig, defaultUserEmail, loading, onNotice, onGoogleSetupNeeded }) {
  const confirm = useConfirm();
  const [triggerAuthUrl, { isFetching: startingGoogle }] = useLazyGetGoogleAuthUrlQuery();
  const [disconnectGoogle] = useDisconnectGoogleAccountMutation();
  const [disconnectClarity] = useDisconnectClarityProjectMutation();
  const [replaceClarityToken] = useReplaceClarityTokenMutation();
  const [createBing] = useCreateBingAccountMutation();
  const [updateBing] = useUpdateBingAccountMutation();
  const [deleteBing] = useDeleteBingAccountMutation();
  const [clarityAddOpen, setClarityAddOpen] = useState(false);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [dialog, setDialog] = useState(null); // AccountFormDialog props

  // Which websites (and tools) use each Google account / Clarity project
  const usage = (field, id) =>
    websites.flatMap((w) =>
      (w.integrations || [])
        .filter((i) => i[field] === id && i.status !== 'NOT_CONNECTED')
        .map((i) => ({ websiteId: w.id, domain: w.domain, tool: i.integrationType === 'GSC' ? 'Search Console' : i.integrationType === 'GA4' ? 'GA4' : null }))
    );

  const addGoogle = async () => {
    try {
      const res = await triggerAuthUrl(workspaceId).unwrap();
      if (res?.data?.authUrl) window.location.href = res.data.authUrl;
    } catch (err) {
      const msg = errorText(err);
      if (msg.includes('Google OAuth credentials missing') || msg.includes('GOOGLE_CLIENT_ID')) onGoogleSetupNeeded();
      else onNotice({ tone: 'bad', text: `Couldn't start Google sign-in: ${msg}` });
    }
  };

  const removeGoogle = async (acc) => {
    const used = usage('googleAccountId', acc.id).length;
    if (
      !(await confirm({
        title: `Remove ${acc.email}?`,
        message: `${used ? `${used} website connection${used === 1 ? '' : 's'} using it will pause until you pick another account. ` : ''}Data already imported stays.`,
        confirmText: 'Remove account',
        tone: 'danger',
      }))
    )
      return;
    try {
      await disconnectGoogle({ workspaceId, accountId: acc.id }).unwrap();
      onNotice({ tone: 'good', text: `${acc.email} removed.` });
    } catch (err) {
      onNotice({ tone: 'bad', text: `Couldn't remove the account: ${errorText(err)}` });
    }
  };

  const removeClarity = async (conn) => {
    const used = usage('clarityConnectionId', conn.id).length;
    if (
      !(await confirm({
        title: `Remove ${conn.projectName || conn.projectId}?`,
        message: `${used ? `${used} website${used === 1 ? '' : 's'} using it will be unlinked. ` : ''}Data already imported stays.`,
        confirmText: 'Remove project',
        tone: 'danger',
      }))
    )
      return;
    try {
      await disconnectClarity({ workspaceId, connectionId: conn.id }).unwrap();
      onNotice({ tone: 'good', text: 'Clarity project removed.' });
    } catch (err) {
      onNotice({ tone: 'bad', text: `Couldn't remove the project: ${errorText(err)}` });
    }
  };

  const removeBing = async (acc) => {
    if (
      !(await confirm({
        title: `Remove ${acc.name}?`,
        message: `${acc.websites.length ? `${acc.websites.length} website${acc.websites.length === 1 ? '' : 's'} using it will be disconnected from Bing. ` : ''}The saved API key is deleted. Data already imported stays.`,
        confirmText: 'Remove account',
        tone: 'danger',
      }))
    )
      return;
    try {
      await deleteBing({ workspaceId, accountId: acc.id }).unwrap();
      onNotice({ tone: 'good', text: `${acc.name} removed.` });
    } catch (err) {
      onNotice({ tone: 'bad', text: `Couldn't remove the account: ${errorText(err)}` });
    }
  };

  const iconBtn = 'btn-ghost btn-sm px-2';

  return (
    <div className="space-y-4">
      <p className="text-sm text-surface-600">
        Add every account you use, as many as you need. Each website then picks which account each tool reads from, in the{' '}
        <strong>Clients &amp; websites</strong> tab.
      </p>

      {/* Google */}
      <Section
        type="GA4"
        title="Google accounts"
        subtitle="Used for Google Analytics 4 and Search Console"
        addLabel="Add Google account"
        onAdd={addGoogle}
        adding={startingGoogle}
        count={googleAccounts.length}
      >
        {loading ? (
          <Empty text="Loading…" />
        ) : googleAccounts.length === 0 ? (
          <Empty text="No Google account yet. Add one to connect GA4 and Search Console." />
        ) : (
          <ul className="divide-y divide-surface-100">
            {googleAccounts.map((acc) => (
              <Row
                key={acc.id}
                title={acc.displayName || acc.email}
                meta={acc.email}
                usedBy={usage('googleAccountId', acc.id)}
                status={<StatusPill connected={acc.status === 'CONNECTED'} tone={acc.status === 'CONNECTED' ? 'good' : 'bad'} label={acc.status === 'CONNECTED' ? 'Active' : 'Needs sign-in'} />}
                actions={
                  <>
                    {acc.status !== 'CONNECTED' && (
                      <button type="button" className="btn-secondary btn-sm" onClick={addGoogle}>
                        Sign in again
                      </button>
                    )}
                    <button type="button" className={`${iconBtn} text-rose-600`} title="Remove account" onClick={() => removeGoogle(acc)}>
                      <Unlink className="w-4 h-4" />
                    </button>
                  </>
                }
              />
            ))}
          </ul>
        )}
      </Section>

      {/* Clarity */}
      <Section
        type="CLARITY"
        title="Microsoft Clarity projects"
        subtitle="One Data Export API token per Clarity project"
        addLabel="Add Clarity project"
        onAdd={() => setClarityAddOpen(true)}
        count={clarityConnections.length}
      >
        {loading ? (
          <Empty text="Loading…" />
        ) : clarityConnections.length === 0 ? (
          <Empty text="No Clarity project yet. Add one with its Data Export API token." />
        ) : (
          <ul className="divide-y divide-surface-100">
            {clarityConnections.map((conn) => (
              <Row
                key={conn.id}
                title={conn.projectName || conn.projectId}
                meta={`Project ${conn.projectId} · ${conn.apiCallsToday}/10 API calls today`}
                usedBy={usage('clarityConnectionId', conn.id)}
                status={<StatusPill connected={conn.status === 'CONNECTED'} tone={conn.status === 'CONNECTED' ? 'good' : 'bad'} label={conn.status === 'CONNECTED' ? 'Active' : conn.status} />}
                actions={
                  <>
                    <button
                      type="button"
                      className={iconBtn}
                      title="Rename or replace token"
                      onClick={() =>
                        setDialog({
                          title: `Edit ${conn.projectName || conn.projectId}`,
                          note: 'Clarity checks the token when you save. Paste a new token to replace the saved one.',
                          fields: [
                            { name: 'projectName', label: 'Name', initial: conn.projectName || '' },
                            { name: 'apiToken', label: 'API token', secret: true, required: true, placeholder: 'Paste the Clarity Data Export token' },
                          ],
                          submitText: 'Save',
                          onSubmit: (v) => replaceClarityToken({ workspaceId, connectionId: conn.id, apiToken: v.apiToken.trim(), projectName: v.projectName.trim() || undefined }).unwrap(),
                        })
                      }
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button type="button" className={`${iconBtn} text-rose-600`} title="Remove project" onClick={() => removeClarity(conn)}>
                      <Unlink className="w-4 h-4" />
                    </button>
                  </>
                }
              />
            ))}
          </ul>
        )}
      </Section>

      {/* Bing */}
      <Section
        type="BING"
        title="Bing Webmaster Tools accounts"
        subtitle="One API key per Bing account (Settings → API access → API key)"
        addLabel="Add Bing account"
        onAdd={() =>
          setDialog({
            title: 'Add Bing account',
            note: 'The key is checked with Bing and stored encrypted.',
            fields: [
              { name: 'name', label: 'Account name', placeholder: 'e.g. Agency Bing account' },
              { name: 'apiKey', label: 'API key', secret: true, required: true, placeholder: 'Paste the Bing API key', help: 'Bing Webmaster Tools → Settings → API access → API key' },
            ],
            submitText: 'Add account',
            onSubmit: async (v) => {
              await createBing({ workspaceId, name: v.name.trim(), apiKey: v.apiKey.trim() }).unwrap();
              onNotice({ tone: 'good', text: 'Bing account added. Connect it to a website in the Clients & websites tab.' });
            },
          })
        }
        count={bingAccounts.length}
      >
        {loading ? (
          <Empty text="Loading…" />
        ) : bingAccounts.length === 0 ? (
          <Empty text="No Bing account yet. Add one with its Bing Webmaster Tools API key." />
        ) : (
          <ul className="divide-y divide-surface-100">
            {bingAccounts.map((acc) => (
              <Row
                key={acc.id}
                title={acc.name}
                meta={`${acc.siteCount} site${acc.siteCount === 1 ? '' : 's'} in Bing${acc.lastValidatedAt ? ` · checked ${timeAgo(acc.lastValidatedAt)}` : ''}`}
                usedBy={acc.websites.map((w) => ({ websiteId: w.websiteId, domain: w.domain, tool: null }))}
                status={<StatusPill connected={acc.status === 'CONNECTED'} tone={acc.lastError ? 'warn' : acc.status === 'CONNECTED' ? 'good' : 'bad'} label={acc.lastError ? 'Check key' : 'Active'} />}
                actions={
                  <>
                    <button
                      type="button"
                      className={iconBtn}
                      title="Rename"
                      onClick={() =>
                        setDialog({
                          title: 'Rename Bing account',
                          fields: [{ name: 'name', label: 'Account name', initial: acc.name, required: true }],
                          submitText: 'Save',
                          onSubmit: (v) => updateBing({ workspaceId, accountId: acc.id, name: v.name.trim() }).unwrap(),
                        })
                      }
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      className={iconBtn}
                      title="Replace API key"
                      onClick={() =>
                        setDialog({
                          title: `Replace key · ${acc.name}`,
                          note: 'Websites using this account keep their connection and use the new key from the next sync.',
                          fields: [{ name: 'apiKey', label: 'New API key', secret: true, required: true, placeholder: 'Paste the new Bing API key' }],
                          submitText: 'Replace key',
                          onSubmit: (v) => updateBing({ workspaceId, accountId: acc.id, apiKey: v.apiKey.trim() }).unwrap(),
                        })
                      }
                    >
                      <KeyRound className="w-4 h-4" />
                    </button>
                    <button type="button" className={`${iconBtn} text-rose-600`} title="Remove account" onClick={() => removeBing(acc)}>
                      <Unlink className="w-4 h-4" />
                    </button>
                  </>
                }
              />
            ))}
          </ul>
        )}
      </Section>

      <ConnectClarityModal isOpen={clarityAddOpen} onClose={() => setClarityAddOpen(false)} workspaceId={workspaceId} />

      {/* Email / SMTP */}
      <Section
        type="EMAIL"
        title="Email integration (SMTP)"
        subtitle="Outgoing mail server for automatic team member invitations"
        addLabel={emailConfig?.hasWorkspaceConfig ? 'Edit SMTP' : 'Configure SMTP'}
        onAdd={() => setEmailModalOpen(true)}
        count={emailConfig?.configured ? 1 : 0}
      >
        {loading ? (
          <Empty text="Loading…" />
        ) : !emailConfig?.configured && !emailConfig?.hasWorkspaceConfig ? (
          <Empty text="No SMTP server configured yet. Configure Gmail, Outlook, or custom SMTP to send team invitations by email." />
        ) : (
          <ul className="divide-y divide-surface-100">
            {(() => {
              const activeCfg = emailConfig.workspaceConfig || emailConfig.envConfig;
              const isWorkspace = Boolean(emailConfig.workspaceConfig);
              const isActive = emailConfig.configured;
              return (
                <Row
                  title={`${activeCfg.fromName} <${activeCfg.fromEmail}>`}
                  meta={`${activeCfg.host}:${activeCfg.port} · ${isWorkspace ? 'Workspace config' : '.env fallback'}${activeCfg.lastVerifiedAt ? ` · verified ${timeAgo(activeCfg.lastVerifiedAt)}` : ''}`}
                  usedBy={[{ websiteId: 'members', domain: 'Team Invitations', tool: isWorkspace ? 'Encrypted SMTP' : 'Server .env' }]}
                  status={
                    <StatusPill
                      connected={isActive}
                      tone={activeCfg.lastError ? 'warn' : isActive ? 'good' : 'off'}
                      label={activeCfg.lastError ? 'Check SMTP' : isActive ? 'Active' : 'Disabled'}
                    />
                  }
                  actions={
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => setEmailModalOpen(true)}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Manage</span>
                    </button>
                  }
                />
              );
            })()}
          </ul>
        )}
      </Section>

      <EmailSmtpModal
        isOpen={emailModalOpen}
        onClose={() => setEmailModalOpen(false)}
        workspaceId={workspaceId}
        emailConfig={emailConfig}
        defaultUserEmail={defaultUserEmail}
        onNotice={onNotice}
      />
      <AccountFormDialog open={!!dialog} {...(dialog || { fields: [] })} onClose={() => setDialog(null)} />
    </div>
  );
}
