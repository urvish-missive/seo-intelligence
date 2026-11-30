// frontend/src/features/integrations/components/BingConnectModal.jsx
// Link a website to Bing Webmaster Tools: pick a saved Bing account (or add a
// new API key as an account), then pick which of its sites belongs to the website.

import React, { useEffect, useState } from 'react';
import { Link2, Loader2, AlertCircle, KeyRound, ExternalLink } from 'lucide-react';
import Modal from '../../../components/common/Modal.jsx';
import { useGetBingAccountsQuery, useListBingSitesMutation, useConnectBingMutation } from '../bingApi.js';

const NEW = '__new__';
const errorText = (e) => e?.data?.error?.message || e?.data?.message || e?.message || 'Something went wrong.';

export default function BingConnectModal({ isOpen, onClose, workspaceId, websiteId, websiteDomain, currentAccountId, currentSite, onConnected }) {
  const { data: accountsData, isLoading: loadingAccounts } = useGetBingAccountsQuery(workspaceId, { skip: !isOpen || !workspaceId });
  const accounts = accountsData?.data || [];
  const [accountId, setAccountId] = useState('');
  const [newName, setNewName] = useState('');
  const [newKey, setNewKey] = useState('');
  const [sites, setSites] = useState(null);
  const [siteUrl, setSiteUrl] = useState('');
  const [error, setError] = useState(null);
  const [listSites, { isLoading: loadingSites }] = useListBingSitesMutation();
  const [connectBing, { isLoading: connecting }] = useConnectBingMutation();

  // Start on the website's current account, else the first saved account, else "new key"
  useEffect(() => {
    if (!isOpen || loadingAccounts) return;
    setError(null);
    setSites(null);
    setSiteUrl('');
    setNewKey('');
    setNewName(websiteDomain ? `Bing · ${websiteDomain}` : '');
    setAccountId(currentAccountId || accounts[0]?.id || NEW);
  }, [isOpen, loadingAccounts]); // eslint-disable-line react-hooks/exhaustive-deps

  // Saved account chosen: load its sites straight away
  useEffect(() => {
    if (!isOpen || !accountId || accountId === NEW) return;
    loadSites({ accountId });
  }, [accountId, isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadSites(args) {
    setError(null);
    setSites(null);
    try {
      const res = await listSites({ workspaceId, websiteId, ...args }).unwrap();
      setSites(res.data.sites);
      setSiteUrl(currentSite && res.data.sites.some((s) => s.url === currentSite) ? currentSite : res.data.suggested || res.data.sites[0]?.url || '');
      if (!res.data.sites.length) setError('This account has no sites in Bing Webmaster Tools. Add and verify the site there first.');
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function connect() {
    setError(null);
    try {
      await connectBing({
        workspaceId,
        websiteId,
        siteUrl,
        ...(accountId === NEW ? { apiKey: newKey.trim(), accountName: newName.trim() } : { accountId }),
      }).unwrap();
      onConnected?.();
      onClose();
    } catch (e) {
      setError(errorText(e));
    }
  }

  const isNew = accountId === NEW;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Connect Bing Webmaster Tools${websiteDomain ? ` · ${websiteDomain}` : ''}`}>
      <div className="space-y-4">
        <label className="block">
          <span className="block text-xs font-medium text-surface-700 mb-1.5">Bing account</span>
          <select className="input w-full" value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={loadingAccounts}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.websites.length ? ` · used by ${a.websites.length} website${a.websites.length === 1 ? '' : 's'}` : ''}
              </option>
            ))}
            <option value={NEW}>+ Add a new API key</option>
          </select>
        </label>

        {isNew && (
          <div className="space-y-3 p-3 rounded-lg border border-surface-200 bg-surface-50">
            <p className="text-xs text-surface-600">
              In{' '}
              <a href="https://www.bing.com/webmasters" target="_blank" rel="noreferrer" className="underline inline-flex items-center gap-0.5">
                Bing Webmaster Tools <ExternalLink className="w-3 h-3" />
              </a>{' '}
              open <strong>Settings → API access → API key</strong>, then copy the key. It&apos;s saved as an account you can reuse for other websites.
            </p>
            <label className="block">
              <span className="block text-xs font-medium text-surface-700 mb-1">Account name</span>
              <input className="input w-full" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Agency Bing account" />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-surface-700 mb-1">API key</span>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <KeyRound className="w-4 h-4 text-surface-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    className="input w-full pl-8 font-mono text-xs"
                    placeholder="Paste the Bing API key"
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => loadSites({ apiKey: newKey.trim() })}
                  disabled={loadingSites || !newKey.trim()}
                >
                  {loadingSites && <Loader2 className="w-4 h-4 animate-spin" />}
                  Load sites
                </button>
              </div>
            </label>
          </div>
        )}

        {loadingSites && !isNew && (
          <p className="flex items-center gap-2 text-xs text-surface-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading this account&apos;s sites…
          </p>
        )}

        {sites && sites.length > 0 && (
          <div>
            <p className="text-xs font-medium text-surface-700 mb-1.5">Site for {websiteDomain || 'this website'}</p>
            <div className="max-h-56 overflow-y-auto border border-surface-200 rounded-lg divide-y divide-surface-100">
              {sites.map((s) => (
                <label key={s.url} className="flex items-center gap-2.5 px-3 py-2 text-sm cursor-pointer hover:bg-surface-50">
                  <input type="radio" name="bing-site" checked={siteUrl === s.url} onChange={() => setSiteUrl(s.url)} />
                  <span className="flex-1 break-all">{s.url}</span>
                  {s.verified === false && <span className="text-2xs text-amber-600">Not verified</span>}
                </label>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-surface-100">
          <button type="button" className="btn-secondary btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn-primary btn-sm" onClick={connect} disabled={!siteUrl || connecting || (isNew && !newKey.trim())}>
            {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
            Connect &amp; import
          </button>
        </div>
      </div>
    </Modal>
  );
}
