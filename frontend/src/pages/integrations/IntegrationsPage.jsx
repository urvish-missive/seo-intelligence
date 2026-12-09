// frontend/src/pages/integrations/IntegrationsPage.jsx
// Integrations, in two tabs:
//   Accounts          every Google account, Clarity project and Bing account,
//                     with what uses each one (add, rename, replace key, remove)
//   Clients & websites clients, their websites, and which account each tool uses
//                     per website (connect, change account, import, disconnect)

import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { CheckCircle2, AlertTriangle, ExternalLink, ShieldCheck, RefreshCw, X, KeyRound, Building2 } from 'lucide-react';
import { selectActiveWorkspace, selectCurrentUser } from '../../features/auth/authSlice.js';
import { useGetGoogleAccountsQuery, useGetClarityConnectionsQuery } from '../../features/integrations/integrationsApi.js';
import { useGetBingAccountsQuery } from '../../features/integrations/bingApi.js';
import { useGetEmailConfigQuery } from '../../features/integrations/emailApi.js';
import { useGetWebsitesQuery } from '../../features/websites/websitesApi.js';
import Modal from '../../components/common/Modal.jsx';
import AccountsTab from '../../features/integrations/components/AccountsTab.jsx';
import ClientsWebsitesTab from '../../features/integrations/components/ClientsWebsitesTab.jsx';

const TABS = [
  { id: 'accounts', label: 'Accounts', icon: KeyRound },
  { id: 'websites', label: 'Clients & websites', icon: Building2 },
];

export default function IntegrationsPage() {
  const workspace = useSelector(selectActiveWorkspace);
  const currentUser = useSelector(selectCurrentUser);
  const workspaceId = workspace?.id;
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'websites' ? 'websites' : 'accounts';
  const [notice, setNotice] = useState(null); // { tone: 'good'|'bad', text }
  const [googleSetupOpen, setGoogleSetupOpen] = useState(false);

  const googleConnected = searchParams.get('google_connected');
  const googleError = searchParams.get('error');

  const skip = { skip: !workspaceId };
  const websitesQ = useGetWebsitesQuery({ workspaceId }, skip);
  const googleQ = useGetGoogleAccountsQuery(workspaceId, skip);
  const clarityQ = useGetClarityConnectionsQuery(workspaceId, skip);
  const bingQ = useGetBingAccountsQuery(workspaceId, skip);
  const emailQ = useGetEmailConfigQuery(workspaceId, skip);

  const websites = websitesQ.data?.data || [];
  const googleAccounts = googleQ.data?.data || [];
  const clarityConnections = clarityQ.data?.data || [];
  const bingAccounts = bingQ.data?.data || [];
  const emailConfig = emailQ.data?.data || null;

  const refreshAll = () => {
    websitesQ.refetch();
    googleQ.refetch();
    clarityQ.refetch();
    bingQ.refetch();
    emailQ.refetch();
  };
  const setTab = (id) => setSearchParams(id === 'accounts' ? {} : { tab: id });
  const clearGoogleParams = () => setSearchParams(tab === 'accounts' ? {} : { tab });

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {googleConnected && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-between gap-3">
          <span className="flex items-center gap-3 text-sm font-medium">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
            Google account connected. Link it to a website in the Clients &amp; websites tab.
          </span>
          <button onClick={clearGoogleParams} className="btn-ghost btn-sm text-emerald-700">
            Dismiss
          </button>
        </div>
      )}
      {googleError && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center justify-between gap-3">
          <span className="flex items-center gap-3 text-sm font-medium">
            <AlertTriangle className="w-5 h-5 text-rose-600 flex-shrink-0" />
            Google sign-in problem: {decodeURIComponent(googleError)}
          </span>
          <button onClick={clearGoogleParams} className="btn-ghost btn-sm text-rose-700">
            Dismiss
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-surface-900 tracking-tight">Integrations</h1>
          <p className="text-sm text-surface-500 mt-1">Your connected accounts, and which account each website uses for each tool.</p>
        </div>
        <button type="button" onClick={refreshAll} className="btn-secondary btn-sm self-start sm:self-auto">
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-surface-200">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${tab === id ? 'border-brand-600 text-brand-700' : 'border-transparent text-surface-500 hover:text-surface-800'
              }`}
          >
            <Icon className="w-4 h-4" />
            {label}
            <span className={`text-2xs px-1.5 py-0.5 rounded-full ${tab === id ? 'bg-brand-50 text-brand-700' : 'bg-surface-100 text-surface-500'}`}>
              {id === 'accounts'
                ? googleAccounts.length + clarityConnections.length + bingAccounts.length + (emailConfig?.configured ? 1 : 0)
                : websites.length}
            </span>
          </button>
        ))}
      </div>

      {notice && (
        <div
          className={`p-3 rounded-lg border text-sm flex items-start justify-between gap-3 ${notice.tone === 'good' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
        >
          <span className="flex items-start gap-2">
            {notice.tone === 'good' ? <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" /> : <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />}
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="p-0.5 opacity-60 hover:opacity-100" aria-label="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {tab === 'accounts' ? (
        <AccountsTab
          workspaceId={workspaceId}
          websites={websites}
          googleAccounts={googleAccounts}
          clarityConnections={clarityConnections}
          bingAccounts={bingAccounts}
          emailConfig={emailConfig}
          defaultUserEmail={currentUser?.email}
          loading={googleQ.isLoading || clarityQ.isLoading || bingQ.isLoading || emailQ.isLoading}
          onNotice={setNotice}
          onGoogleSetupNeeded={() => setGoogleSetupOpen(true)}
        />
      ) : (
        <ClientsWebsitesTab
          workspaceId={workspaceId}
          websites={websites}
          refetchWebsites={() => {
            websitesQ.refetch();
            bingQ.refetch();
          }}
          onNotice={setNotice}
        />
      )}

      <p className="flex items-center gap-2 text-xs text-surface-500">
        <ShieldCheck className="w-4 h-4 text-brand-600" />
        Tokens and API keys are stored encrypted (AES-256-GCM) on your server and only used to read your own data.
      </p>

      <Modal isOpen={googleSetupOpen} onClose={() => setGoogleSetupOpen(false)} title="Google OAuth setup required" maxWidth="max-w-xl">
        <div className="space-y-4 text-xs text-surface-600">
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900">
            <p className="font-semibold">Google OAuth credentials are missing</p>
            <p className="mt-1 text-2xs text-amber-800">
              To connect GA4 or Search Console, add your OAuth 2.0 credentials to the backend <code className="bg-amber-100 px-1 py-0.5 rounded font-mono">.env</code> file.
            </p>
          </div>
          <ol className="list-decimal pl-4 space-y-2 text-surface-700">
            <li>
              Open the{' '}
              <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" className="font-medium underline inline-flex items-center gap-0.5">
                Google Cloud Console <ExternalLink className="w-3 h-3" />
              </a>
              .
            </li>
            <li>
              Enable the <strong>Google Analytics Data API</strong> and the <strong>Google Search Console API</strong>.
            </li>
            <li>
              Create an <strong>OAuth 2.0 Client ID</strong> (type: Web application).
            </li>
            <li>
              Add the authorised redirect URI:
              <div className="mt-1 bg-surface-100 p-2 rounded border border-surface-200 font-mono text-2xs text-surface-800 select-all">
                https://seoapi.missive.digital/api/v1/integrations/google/callback
              </div>
            </li>
            <li>
              Put the Client ID and Secret in <code className="font-mono bg-surface-100 px-1 py-0.5 rounded">backend/.env</code>:
              <pre className="mt-1.5 bg-surface-900 text-surface-100 p-2.5 rounded font-mono text-2xs overflow-x-auto whitespace-pre">
                {`GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
GOOGLE_REDIRECT_URI=https://seoapi.missive.digital/api/v1/integrations/google/callback`}
              </pre>
            </li>
            <li>Restart the backend (Ctrl + C, then npm run dev).</li>
          </ol>
          <div className="flex justify-end pt-2">
            <button onClick={() => setGoogleSetupOpen(false)} className="btn-primary btn-sm">
              Got it
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
