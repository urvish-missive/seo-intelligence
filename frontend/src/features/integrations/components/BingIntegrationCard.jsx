// frontend/src/features/integrations/components/BingIntegrationCard.jsx
// Bing Webmaster Tools card for a website's Analytics Integrations tab:
// connect with an API key, choose the site, import, change or unlink.

import React, { useEffect, useRef, useState } from 'react';
import { Link2, RefreshCw, Unlink, CheckCircle2, AlertCircle } from 'lucide-react';
import BingConnectModal from './BingConnectModal.jsx';
import {
  useGetBingStatusQuery,
  useImportBingMutation,
  useDisconnectBingMutation,
} from '../bingApi.js';
import { useConfirm } from '../../../components/common/ConfirmDialog.jsx';

const errorText = (e) => e?.data?.error?.message || e?.data?.message || e?.message || 'Something went wrong.';
const fmtDate = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export default function BingIntegrationCard({ workspaceId, websiteId, websiteDomain }) {
  const confirm = useConfirm();
  const statusQuery = useGetBingStatusQuery({ workspaceId, websiteId }, { skip: !workspaceId || !websiteId });
  const status = statusQuery.data?.data;
  const [importBing] = useImportBingMutation();
  const [disconnectBing, { isLoading: unlinking }] = useDisconnectBingMutation();
  const [modalOpen, setModalOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState(null);
  const pollRef = useRef(null);

  useEffect(() => () => clearInterval(pollRef.current), []);

  // Imports run in the background sync queue: watch the status until lastSyncAt moves on
  async function startImport() {
    setMessage(null);
    setImporting(true);
    const before = status?.lastSyncAt;
    try {
      await importBing({ workspaceId, websiteId }).unwrap();
    } catch (e) {
      setImporting(false);
      setMessage({ tone: 'bad', text: errorText(e) });
      return;
    }
    let tries = 0;
    clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      tries += 1;
      const res = await statusQuery.refetch();
      const s = res.data?.data;
      const done = s && s.lastSyncAt && s.lastSyncAt !== before && s.status !== 'SYNCING';
      if (done || tries > 40) {
        clearInterval(pollRef.current);
        setImporting(false);
        if (s?.lastSyncStatus === 'FAILED') setMessage({ tone: 'bad', text: s.lastError || 'Import failed.' });
        else if (done) setMessage({ tone: 'good', text: `Imported ${s.data.days} days of Bing data (${fmtDate(s.data.from)} – ${fmtDate(s.data.to)}).` });
        else setMessage({ tone: 'info', text: 'Still importing in the background. Check back in a minute.' });
      }
    }, 3000);
  }

  async function unlink() {
    if (
      !(await confirm({
        title: 'Unlink Bing Webmaster Tools?',
        message: 'Automatic sync stops and the saved API key is removed. Data already imported stays.',
        confirmText: 'Unlink',
        tone: 'danger',
      }))
    )
      return;
    try {
      await disconnectBing({ workspaceId, websiteId }).unwrap();
      setMessage(null);
    } catch (e) {
      setMessage({ tone: 'bad', text: errorText(e) });
    }
  }

  const connected = !!status?.connected;

  return (
    <div className="p-4 rounded-xl border border-surface-200 bg-surface-50/50 space-y-3">
      <div className="flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-semibold text-sm text-surface-900">Bing Webmaster Tools</span>
          <span className="text-2xs bg-surface-200 text-surface-700 px-1.5 py-0.5 rounded font-mono">BING</span>
          <span
            className={`text-2xs px-2 py-0.5 rounded-full font-semibold ${
              connected ? 'bg-emerald-100 text-emerald-800' : 'bg-surface-200 text-surface-600'
            }`}
          >
            {importing ? 'SYNCING' : status?.status || 'NOT_CONNECTED'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {connected ? (
            <>
              <button onClick={startImport} disabled={importing} className="btn-secondary btn-sm inline-flex items-center gap-1 text-xs">
                <RefreshCw className={`w-3.5 h-3.5 ${importing ? 'animate-spin' : ''}`} />
                <span>{importing ? 'Importing…' : 'Import Data'}</span>
              </button>
              <button onClick={() => setModalOpen(true)} className="btn-secondary btn-sm text-xs">
                Change
              </button>
              <button onClick={unlink} disabled={unlinking} className="text-xs text-rose-600 hover:underline p-1" title="Unlink Bing Webmaster Tools">
                <Unlink className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <button onClick={() => setModalOpen(true)} className="btn-primary btn-sm inline-flex items-center gap-1.5 text-xs">
              <Link2 className="w-3.5 h-3.5" />
              <span>Connect Bing</span>
            </button>
          )}
        </div>
      </div>

      <p className="text-xs text-surface-500">
        Bing search clicks, impressions, CTR, top queries and pages, with average positions. Syncs automatically every 12 hours.
      </p>

      {connected && (
        <div className="p-2.5 rounded-lg bg-surface-100 text-xs text-surface-700 flex flex-wrap items-center gap-4">
          {status.account && (
            <div>
              Account: <strong>{status.account.name}</strong>
            </div>
          )}
          <div>
            Site: <strong>{status.siteUrl}</strong>
          </div>
          {status.data.days > 0 && (
            <div>
              Data: <strong>{status.data.days} days</strong> ({fmtDate(status.data.from)} – {fmtDate(status.data.to)})
            </div>
          )}
          {status.lastSyncAt && <div className="text-surface-500">Last synced: {new Date(status.lastSyncAt).toLocaleString()}</div>}
          {status.lastSyncStatus === 'FAILED' && status.lastError && <div className="text-rose-600">Last sync failed: {status.lastError}</div>}
        </div>
      )}

      {message && (
        <div
          className={`p-2.5 rounded-lg text-xs flex gap-2 ${
            message.tone === 'good'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : message.tone === 'bad'
                ? 'bg-rose-50 border border-rose-200 text-rose-700'
                : 'bg-surface-100 text-surface-700'
          }`}
        >
          {message.tone === 'good' ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" /> : <AlertCircle className="w-4 h-4 flex-shrink-0" />}
          {message.text}
        </div>
      )}

      <BingConnectModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        workspaceId={workspaceId}
        websiteId={websiteId}
        websiteDomain={websiteDomain}
        currentAccountId={status?.account?.id}
        currentSite={status?.siteUrl}
        onConnected={() => startImport()}
      />
    </div>
  );
}
