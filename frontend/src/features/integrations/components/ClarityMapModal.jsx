// frontend/src/features/integrations/components/ClarityMapModal.jsx
// Link a website to a Microsoft Clarity project. Each Clarity project has its
// own API token, so a new website usually needs its own project: pick a saved
// one, or add the new project's ID + token right here.

import React, { useState, useEffect } from 'react';
import Modal from '../../../components/common/Modal.jsx';
import { useGetClarityConnectionsQuery, useMapWebsiteToClarityMutation, useConnectClarityProjectMutation } from '../integrationsApi.js';
import { RefreshCw, Link2, ExternalLink, AlertTriangle, AlertCircle, Key, ShieldCheck } from 'lucide-react';

const NEW = '__new__';
const errorText = (e) => e?.data?.error?.message || e?.data?.message || e?.message || 'Something went wrong.';
const bare = (s) => String(s || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/.]/)[0];

export default function ClarityMapModal({ isOpen, onClose, workspaceId, website }) {
  const { data: connectionsData, isLoading } = useGetClarityConnectionsQuery(workspaceId, { skip: !isOpen || !workspaceId });
  const [mapWebsite, { isLoading: isMapping }] = useMapWebsiteToClarityMutation();
  const [connectClarity, { isLoading: isConnecting }] = useConnectClarityProjectMutation();
  const connections = connectionsData?.data || [];

  const [selected, setSelected] = useState('');
  const [projectId, setProjectId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [apiToken, setApiToken] = useState('');
  const [error, setError] = useState(null);

  const siteKey = bare(website?.domain);
  const matches = (c) => siteKey && (bare(c.projectName).includes(siteKey) || String(c.projectName || '').toLowerCase().includes(siteKey));

  // Start on a project whose name matches this website, else "add a new project"
  useEffect(() => {
    if (!isOpen || isLoading) return;
    setError(null);
    setProjectId('');
    setApiToken('');
    setProjectName(website?.domain || '');
    setSelected(connections.find(matches)?.id || NEW);
  }, [isOpen, isLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  const isNew = selected === NEW;
  const chosen = connections.find((c) => c.id === selected);
  const mismatch = chosen && siteKey && !matches(chosen);
  const busy = isMapping || isConnecting;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      let connectionId = selected;
      if (isNew) {
        const res = await connectClarity({
          workspaceId,
          projectId: projectId.trim(),
          projectName: projectName.trim() || undefined,
          apiToken: apiToken.trim(),
        }).unwrap();
        connectionId = res?.data?.id || res?.data?.connection?.id;
        if (!connectionId) throw new Error('The project was saved, but could not be linked. Pick it from the list and save again.');
      }
      await mapWebsite({ workspaceId, websiteId: website.id, clarityConnectionId: connectionId }).unwrap();
      onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const canSave = !busy && (isNew ? projectId.trim() && apiToken.trim() : !!selected);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Connect Microsoft Clarity${website?.domain ? ` · ${website.domain}` : ''}`}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <label className="block">
          <span className="label">Clarity project</span>
          {isLoading ? (
            <div className="text-xs text-surface-400 py-2">Loading saved projects…</div>
          ) : (
            <select value={selected} onChange={(e) => setSelected(e.target.value)} className="input text-sm w-full">
              {connections.map((c) => {
                const linked = c.connectedWebsitesCount || 0;
                return (
                  <option key={c.id} value={c.id}>
                    {c.projectName || c.projectId} ({c.projectId}){matches(c) ? ' ★ matches this website' : ''}
                    {linked ? ` · linked to ${linked} website${linked === 1 ? '' : 's'}` : ''}
                  </option>
                );
              })}
              <option value={NEW}>+ Add a new Clarity project for {website?.domain || 'this website'}</option>
            </select>
          )}
          <span className="block text-2xs text-surface-500 mt-1">
            Each Clarity project has its own API token, so every website normally gets its own project.
          </span>
        </label>

        {mismatch && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <span>
              <strong>{chosen.projectName || chosen.projectId}</strong> doesn&apos;t look like the Clarity project for <strong>{website.domain}</strong>.
              Linking it would show that project&apos;s visitor behaviour under {website.domain}. If {website.domain} has its own Clarity project,
              choose <strong>+ Add a new Clarity project</strong> instead.
            </span>
          </div>
        )}

        {isNew && (
          <div className="space-y-3 p-3.5 rounded-xl border border-surface-200 bg-surface-50">
            <div className="text-xs text-surface-600 space-y-1">
              <p className="flex items-center gap-1.5 font-semibold text-surface-900">
                <Key className="w-4 h-4 text-brand-600" /> Get the project ID and API token
              </p>
              <ol className="list-decimal list-inside space-y-0.5 pl-1">
                <li>
                  Open{' '}
                  <a href="https://clarity.microsoft.com" target="_blank" rel="noreferrer" className="text-brand-600 underline inline-flex items-center gap-0.5">
                    Microsoft Clarity <ExternalLink className="w-3 h-3" />
                  </a>{' '}
                  and pick the <strong>{website?.domain || 'website'}</strong> project (create one if it has none).
                </li>
                <li>
                  The project ID is in the address bar: clarity.microsoft.com/projects/view/<strong>project-id</strong>/…
                </li>
                <li>
                  <strong>Settings → Data Export → Generate new API token</strong>, then copy it.
                </li>
              </ol>
            </div>
            <label className="block">
              <span className="block text-xs font-medium text-surface-700 mb-1">Project ID</span>
              <input className="input w-full text-sm font-mono" value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="e.g. r94ggytg7o" />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-surface-700 mb-1">Name</span>
              <input className="input w-full text-sm" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. Tragofone" />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-surface-700 mb-1">Data Export API token</span>
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                className="input w-full text-sm font-mono"
                value={apiToken}
                onChange={(e) => setApiToken(e.target.value)}
                placeholder="Paste the API token"
              />
              <span className="mt-1 flex items-center gap-1 text-2xs text-surface-400">
                <ShieldCheck className="w-3 h-3 text-emerald-600" /> Stored encrypted (AES-256-GCM).
              </span>
            </label>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            {error}
          </div>
        )}

        <div className="flex justify-end gap-3 pt-3 border-t border-surface-100">
          <button type="button" onClick={onClose} className="btn-secondary">
            Cancel
          </button>
          <button type="submit" disabled={!canSave} className="btn-primary inline-flex items-center gap-2">
            {busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
            <span>{isNew ? 'Save project & link' : 'Link project'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
