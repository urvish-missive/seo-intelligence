// frontend/src/features/integrations/components/ClientsWebsitesTab.jsx
// Clients and their websites, with each website's four tool connections.
// Click a tool to connect it (choosing which account), change account,
// import data or disconnect. Clients and websites can be added and edited here.

import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Pencil, Archive, ExternalLink, Download, RefreshCw, Unlink, Link2, Building2, Radar } from 'lucide-react';
import Modal from '../../../components/common/Modal.jsx';
import { useConfirm } from '../../../components/common/ConfirmDialog.jsx';
import { useGetClientsQuery, useCreateClientMutation } from '../../clients/clientsApi.js';
import { useCreateWebsiteMutation, useUpdateWebsiteMutation, useArchiveWebsiteMutation } from '../../websites/websitesApi.js';
import { useDisconnectWebsitePropertyMutation, useUnmapWebsiteFromClarityMutation } from '../integrationsApi.js';
import { useImportBingMutation, useDisconnectBingMutation } from '../bingApi.js';
import PropertySelectModal from './PropertySelectModal.jsx';
import ClarityMapModal from './ClarityMapModal.jsx';
import BingConnectModal from './BingConnectModal.jsx';
import ManualSyncModal from './ManualSyncModal.jsx';
import ClaritySyncModal from './ClaritySyncModal.jsx';
import { useGetSiteTrackingStatusQuery } from '../../siteTracking/siteTrackingApi.js';
import OwnTrackingConnectModal, { ownTrackingState } from '../../siteTracking/OwnTrackingConnectModal.jsx';
import { TOOLS, toolOf, isLive, timeAgo, accountLabel, StatusPill, ToolIcon, errorText } from './integrationUi.jsx';

// ─── Client / website forms ─────────────────────────────────────────────────

function FormDialog({ open, title, onClose, onSubmit, submitText, children, canSubmit }) {
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit();
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal isOpen onClose={onClose} title={title}>
      <form onSubmit={submit} className="space-y-4">
        {children}
        {error && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{error}</p>}
        <div className="flex justify-end gap-2 pt-2 border-t border-surface-100">
          <button type="button" className="btn-secondary btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary btn-sm" disabled={busy || !canSubmit}>
            {busy ? 'Saving…' : submitText}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const Field = ({ label, children, help }) => (
  <label className="block">
    <span className="block text-xs font-medium text-surface-700 mb-1">{label}</span>
    {children}
    {help && <span className="block text-2xs text-surface-400 mt-1">{help}</span>}
  </label>
);

// ─── Tool cell + manage dialog ──────────────────────────────────────────────

function ToolCell({ conn, onClick }) {
  const live = isLive(conn?.status);
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full text-left rounded-lg border px-2.5 py-2 transition-colors ${
        live ? 'border-surface-200 bg-white hover:border-brand-300 hover:bg-brand-50/40' : 'border-dashed border-surface-300 hover:border-brand-400 hover:bg-brand-50/40'
      }`}
    >
      {live ? (
        <>
          <span className="block text-xs font-medium text-surface-800 truncate" title={accountLabel(conn) || ''}>
            {accountLabel(conn) || 'Connected'}
          </span>
          <span className="block text-2xs text-surface-500 truncate">
            {conn.status === 'SYNCING' ? 'Syncing…' : conn.lastSyncAt ? `Synced ${timeAgo(conn.lastSyncAt)}` : 'Connected'}
          </span>
        </>
      ) : (
        <span className="flex items-center gap-1 text-xs font-medium text-brand-700">
          <Plus className="w-3.5 h-3.5" />
          Connect
        </span>
      )}
    </button>
  );
}

function ToolDialog({ website, type, onClose, onConnect, onImport, onDisconnect }) {
  if (!website) return null;
  const tool = toolOf(type);
  const conn = website.integrations?.find((i) => i.integrationType === type);
  const live = isLive(conn?.status);
  return (
    <Modal isOpen onClose={onClose} title={`${tool.name} · ${website.domain}`}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <ToolIcon type={type} size="w-10 h-10" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-surface-900">{tool.name}</p>
            <StatusPill connected={live} label={live ? (conn.status === 'SYNCING' ? 'Syncing' : 'Connected') : 'Not connected'} />
          </div>
        </div>
        {live ? (
          <dl className="grid grid-cols-3 gap-y-2 text-xs rounded-lg bg-surface-50 border border-surface-200 p-3">
            <dt className="text-surface-500">Account</dt>
            <dd className="col-span-2 font-medium text-surface-800 break-all">{accountLabel(conn) || '—'}</dd>
            <dt className="text-surface-500">{type === 'CLARITY' ? 'Project' : type === 'GA4' ? 'Property' : 'Site'}</dt>
            <dd className="col-span-2 text-surface-800 break-all">{conn.selectedPropertyName || conn.selectedProperty || '—'}</dd>
            <dt className="text-surface-500">Last sync</dt>
            <dd className="col-span-2 text-surface-800">
              {conn.lastSyncAt ? `${new Date(conn.lastSyncAt).toLocaleString()} (${timeAgo(conn.lastSyncAt)})` : 'Not yet'}
              {conn.lastSyncStatus === 'FAILED' && <span className="text-rose-600"> · last sync failed</span>}
            </dd>
          </dl>
        ) : (
          <p className="text-sm text-surface-600">
            Not connected yet. Choose which account to use and which {type === 'GA4' ? 'property' : type === 'CLARITY' ? 'project' : 'site'} belongs to{' '}
            {website.domain}.
          </p>
        )}
        <div className="flex flex-wrap justify-between gap-2 pt-3 border-t border-surface-100">
          <Link to={`/websites/${website.id}`} className="btn-ghost btn-sm">
            <ExternalLink className="w-3.5 h-3.5" />
            Website page
          </Link>
          <div className="flex flex-wrap gap-2">
            {live && (
              <button type="button" className="btn-ghost btn-sm text-rose-600" onClick={onDisconnect}>
                <Unlink className="w-3.5 h-3.5" />
                Disconnect
              </button>
            )}
            {live && (
              <button type="button" className="btn-secondary btn-sm" onClick={onImport}>
                <Download className="w-3.5 h-3.5" />
                Import data
              </button>
            )}
            <button type="button" className="btn-primary btn-sm" onClick={onConnect}>
              {live ? <RefreshCw className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
              {live ? 'Change account' : 'Connect'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// Own Tracking cell: our own script on the website (not an outside account)
function OwnTrackingCell({ status, onClick }) {
  const state = ownTrackingState(status);
  const styles = {
    live: 'border-surface-200 bg-white hover:border-brand-300 hover:bg-brand-50/40',
    stale: 'border-amber-200 bg-amber-50/50 hover:border-amber-300',
    paused: 'border-surface-200 bg-surface-50 hover:border-brand-300',
    none: 'border-dashed border-surface-300 hover:border-brand-400 hover:bg-brand-50/40',
  }[state];
  return (
    <button type="button" onClick={onClick} className={`w-full text-left rounded-lg border px-2.5 py-2 transition-colors ${styles}`}>
      {state === 'none' ? (
        <span className="flex items-center gap-1 text-xs font-medium text-brand-700">
          <Plus className="w-3.5 h-3.5" />
          Connect
        </span>
      ) : (
        <>
          <span className={`flex items-center gap-1.5 text-xs font-medium ${state === 'live' ? 'text-emerald-700' : state === 'stale' ? 'text-amber-800' : 'text-surface-600'}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${state === 'live' ? 'bg-emerald-500' : state === 'stale' ? 'bg-amber-500' : 'bg-surface-400'}`} />
            {state === 'live' ? 'Receiving data' : state === 'stale' ? 'No recent data' : 'Paused'}
          </span>
          <span className="block text-2xs text-surface-500 truncate">
            {state === 'live' ? `${status.pageviews24h.toLocaleString()} views · 24h` : `Last ${timeAgo(status.lastSeenAt)}`}
          </span>
        </>
      )}
    </button>
  );
}

// ─── Tab ────────────────────────────────────────────────────────────────────

export default function ClientsWebsitesTab({ workspaceId, websites, refetchWebsites, onNotice }) {
  const confirm = useConfirm();
  const { data: clientsData, isLoading: loadingClients } = useGetClientsQuery({ workspaceId }, { skip: !workspaceId });
  const [createClient] = useCreateClientMutation();
  const [createWebsite] = useCreateWebsiteMutation();
  const [updateWebsite] = useUpdateWebsiteMutation();
  const [archiveWebsite] = useArchiveWebsiteMutation();
  const [disconnectProperty] = useDisconnectWebsitePropertyMutation();
  const [unmapClarity] = useUnmapWebsiteFromClarityMutation();
  const [importBing] = useImportBingMutation();
  const [disconnectBing] = useDisconnectBingMutation();
  const ownStatusQ = useGetSiteTrackingStatusQuery(workspaceId, { skip: !workspaceId, pollingInterval: 30000 });
  const ownStatus = useMemo(() => new Map((ownStatusQ.data?.data || []).map((r) => [r.websiteId, r])), [ownStatusQ.data]);
  const [ownTarget, setOwnTarget] = useState(null); // website for the Own Tracking dialog

  const [search, setSearch] = useState('');
  const [toolTarget, setToolTarget] = useState(null); // { websiteId, type }
  const [step, setStep] = useState(null); // 'connect' | 'import' for the chosen tool
  const [clientForm, setClientForm] = useState(null); // { name }
  const [websiteForm, setWebsiteForm] = useState(null); // { id?, clientId, name, domain, url }

  const clients = clientsData?.data || [];
  const q = search.trim().toLowerCase();
  const groups = useMemo(() => {
    const byClient = new Map(clients.map((c) => [c.id, { client: c, websites: [] }]));
    for (const w of websites) {
      if (!byClient.has(w.client?.id)) byClient.set(w.client?.id, { client: w.client || { id: 'none', name: 'No client' }, websites: [] });
      byClient.get(w.client?.id).websites.push(w);
    }
    return [...byClient.values()]
      .map((g) => ({
        ...g,
        websites: g.websites.filter((w) => !q || w.domain.toLowerCase().includes(q) || w.name.toLowerCase().includes(q) || g.client.name.toLowerCase().includes(q)),
      }))
      .filter((g) => !q || g.websites.length || g.client.name.toLowerCase().includes(q))
      .sort((a, b) => a.client.name.localeCompare(b.client.name));
  }, [clients, websites, q]);

  const target = toolTarget && websites.find((w) => w.id === toolTarget.websiteId);
  const closeAll = () => {
    setStep(null);
    setToolTarget(null);
    refetchWebsites();
  };

  const disconnectTool = async () => {
    const { type } = toolTarget;
    const tool = toolOf(type);
    if (
      !(await confirm({
        title: `Disconnect ${tool.short} from ${target.domain}?`,
        message: 'Automatic sync stops for this tool. Data already imported stays, and the account stays available for other websites.',
        confirmText: 'Disconnect',
        tone: 'danger',
      }))
    )
      return;
    try {
      if (type === 'GA4' || type === 'GSC') await disconnectProperty({ workspaceId, websiteId: target.id, integrationType: type }).unwrap();
      else if (type === 'CLARITY') await unmapClarity({ workspaceId, websiteId: target.id }).unwrap();
      else await disconnectBing({ workspaceId, websiteId: target.id }).unwrap();
      onNotice({ tone: 'good', text: `${tool.short} disconnected from ${target.domain}.` });
      closeAll();
    } catch (err) {
      onNotice({ tone: 'bad', text: `Couldn't disconnect: ${errorText(err)}` });
    }
  };

  const importTool = async () => {
    if (toolTarget.type !== 'BING') return setStep('import');
    try {
      await importBing({ workspaceId, websiteId: target.id }).unwrap();
      onNotice({ tone: 'good', text: `Bing import started for ${target.domain}. It runs in the background and takes about a minute.` });
      closeAll();
      setTimeout(refetchWebsites, 15000);
    } catch (err) {
      onNotice({ tone: 'bad', text: `Bing import failed: ${errorText(err)}` });
    }
    return undefined;
  };

  const archive = async (w) => {
    if (
      !(await confirm({
        title: `Archive ${w.domain}?`,
        message: 'Archived websites stop syncing and are hidden from active lists. You can restore them from the Websites page.',
        confirmText: 'Archive',
      }))
    )
      return;
    try {
      await archiveWebsite({ workspaceId, websiteId: w.id }).unwrap();
      onNotice({ tone: 'good', text: `${w.domain} archived.` });
      refetchWebsites();
    } catch (err) {
      onNotice({ tone: 'bad', text: `Couldn't archive: ${errorText(err)}` });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-surface-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input className="input w-full pl-9" placeholder="Search clients or websites…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary btn-sm" onClick={() => setClientForm({ name: '' })}>
            <Building2 className="w-3.5 h-3.5" />
            Add client
          </button>
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={() => setWebsiteForm({ clientId: clients[0]?.id || '', name: '', domain: '', url: '' })}
            disabled={!clients.length}
            title={clients.length ? undefined : 'Add a client first'}
          >
            <Plus className="w-3.5 h-3.5" />
            Add website
          </button>
        </div>
      </div>

      {loadingClients ? (
        <div className="card p-8 text-center text-sm text-surface-400">Loading…</div>
      ) : groups.length === 0 ? (
        <div className="card p-8 text-center text-sm text-surface-500">
          {q ? 'Nothing matches that search.' : 'No clients yet. Add a client, then add its websites.'}
        </div>
      ) : (
        groups.map(({ client, websites: list }) => (
          <section key={client.id} className="card overflow-hidden">
            <div className="px-5 py-3 bg-surface-50 border-b border-surface-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Building2 className="w-4 h-4 text-surface-400 flex-shrink-0" />
                <h2 className="text-sm font-semibold text-surface-900 truncate">{client.name}</h2>
                <span className="text-xs text-surface-500 whitespace-nowrap">
                  {list.length} website{list.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="flex gap-2">
                {client.id !== 'none' && (
                  <Link to={`/clients/${client.id}`} className="btn-ghost btn-sm">
                    Client page
                  </Link>
                )}
                {client.id !== 'none' && (
                  <button type="button" className="btn-secondary btn-sm" onClick={() => setWebsiteForm({ clientId: client.id, name: '', domain: '', url: '' })}>
                    <Plus className="w-3.5 h-3.5" />
                    Website
                  </button>
                )}
              </div>
            </div>
            {list.length === 0 ? (
              <p className="px-5 py-4 text-sm text-surface-500">No websites for this client yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm table-fixed min-w-[760px]">
                  <colgroup>
                    <col className="w-[20%]" />
                    {TOOLS.map((t) => (
                      <col key={t.type} />
                    ))}
                    <col />
                    <col className="w-[10%]" />
                  </colgroup>
                  <thead className="text-2xs text-surface-500 uppercase tracking-wider">
                    <tr>
                      <th className="text-left font-semibold pl-5 pr-2 py-2">Website</th>
                      {TOOLS.map((t) => (
                        <th key={t.type} className="text-left font-semibold px-1.5 py-2 truncate">
                          {t.short}
                        </th>
                      ))}
                      <th className="text-left font-semibold px-1.5 py-2 truncate" title="Our own tracking script on the website">
                        <span className="inline-flex items-center gap-1">
                          <Radar className="w-3 h-3" />
                          Own Tracking
                        </span>
                      </th>
                      <th className="px-5 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-100">
                    {list.map((w) => (
                      <tr key={w.id}>
                        <td className="pl-5 pr-2 py-3 align-top">
                          <Link to={`/websites/${w.id}`} className="block truncate font-medium text-surface-900 hover:text-brand-700" title={w.domain}>
                            {w.domain}
                          </Link>
                          <p className="text-xs text-surface-500 truncate" title={w.name}>{w.name}</p>
                          {w.status !== 'ACTIVE' && <StatusPill tone="warn" label={w.status.toLowerCase()} />}
                        </td>
                        {TOOLS.map((t) => (
                          <td key={t.type} className="px-1.5 py-3 align-top">
                            <ToolCell
                              conn={w.integrations?.find((i) => i.integrationType === t.type)}
                              onClick={() => setToolTarget({ websiteId: w.id, type: t.type })}
                            />
                          </td>
                        ))}
                        <td className="px-1.5 py-3 align-top">
                          <OwnTrackingCell status={ownStatus.get(w.id)} onClick={() => setOwnTarget(w)} />
                        </td>
                        <td className="pl-2 pr-4 py-3 align-top text-right whitespace-nowrap">
                          <button
                            type="button"
                            className="btn-ghost btn-sm px-2"
                            title="Edit website"
                            onClick={() => setWebsiteForm({ id: w.id, clientId: w.client?.id, name: w.name, domain: w.domain, url: w.url || '' })}
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          {w.status === 'ACTIVE' && (
                            <button type="button" className="btn-ghost btn-sm px-2" title="Archive website" onClick={() => archive(w)}>
                              <Archive className="w-4 h-4" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ))
      )}

      {/* Tool: manage → connect / import */}
      {!step && toolTarget && target && (
        <ToolDialog
          website={target}
          type={toolTarget.type}
          onClose={closeAll}
          onConnect={() => setStep('connect')}
          onImport={importTool}
          onDisconnect={disconnectTool}
        />
      )}
      {step === 'connect' && target && (toolTarget.type === 'GA4' || toolTarget.type === 'GSC') && (
        <PropertySelectModal isOpen onClose={closeAll} workspaceId={workspaceId} website={target} integrationType={toolTarget.type} />
      )}
      {step === 'connect' && target && toolTarget.type === 'CLARITY' && <ClarityMapModal isOpen onClose={closeAll} workspaceId={workspaceId} website={target} />}
      {step === 'connect' && target && toolTarget.type === 'BING' && (
        <BingConnectModal
          isOpen
          onClose={closeAll}
          workspaceId={workspaceId}
          websiteId={target.id}
          websiteDomain={target.domain}
          currentAccountId={target.integrations?.find((i) => i.integrationType === 'BING')?.bingAccountId}
          currentSite={target.integrations?.find((i) => i.integrationType === 'BING')?.selectedProperty}
          onConnected={async () => {
            try {
              await importBing({ workspaceId, websiteId: target.id }).unwrap();
              onNotice({ tone: 'good', text: `Bing connected for ${target.domain}. The first import is running in the background.` });
              setTimeout(refetchWebsites, 15000);
            } catch (err) {
              onNotice({ tone: 'bad', text: `Bing connected, but the import didn't start: ${errorText(err)}` });
            }
          }}
        />
      )}
      {step === 'import' && target && (toolTarget.type === 'GA4' || toolTarget.type === 'GSC') && (
        <ManualSyncModal isOpen onClose={closeAll} workspaceId={workspaceId} websiteId={target.id} integrationType={toolTarget.type} />
      )}
      {step === 'import' && target && toolTarget.type === 'CLARITY' && <ClaritySyncModal isOpen onClose={closeAll} workspaceId={workspaceId} websiteId={target.id} />}

      {/* Own Tracking: install steps with a live check */}
      {ownTarget && (
        <OwnTrackingConnectModal
          workspaceId={workspaceId}
          website={ownTarget}
          onClose={() => {
            setOwnTarget(null);
            ownStatusQ.refetch();
          }}
          onConnected={() => {
            ownStatusQ.refetch();
            onNotice({ tone: 'good', text: `Own Tracking is receiving data from ${ownTarget.domain}.` });
          }}
        />
      )}

      {/* Add client */}
      <FormDialog
        open={!!clientForm}
        title="Add client"
        submitText="Add client"
        canSubmit={(clientForm?.name || '').trim().length >= 2}
        onClose={() => setClientForm(null)}
        onSubmit={async () => {
          await createClient({ workspaceId, name: clientForm.name.trim() }).unwrap();
          onNotice({ tone: 'good', text: `${clientForm.name.trim()} added. Add its websites next.` });
        }}
      >
        <Field label="Client name">
          <input className="input w-full" value={clientForm?.name || ''} onChange={(e) => setClientForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Acme Jewellers" autoFocus />
        </Field>
      </FormDialog>

      {/* Add / edit website */}
      <FormDialog
        open={!!websiteForm}
        title={websiteForm?.id ? 'Edit website' : 'Add website'}
        submitText={websiteForm?.id ? 'Save' : 'Add website'}
        canSubmit={(websiteForm?.name || '').trim().length >= 2 && (websiteForm?.domain || '').trim().length >= 3 && !!websiteForm?.clientId}
        onClose={() => setWebsiteForm(null)}
        onSubmit={async () => {
          const body = {
            name: websiteForm.name.trim(),
            domain: websiteForm.domain.trim().replace(/^https?:\/\//, '').replace(/\/+$/, ''),
            ...(websiteForm.url.trim() ? { url: websiteForm.url.trim() } : {}),
          };
          if (websiteForm.id) await updateWebsite({ workspaceId, websiteId: websiteForm.id, ...body }).unwrap();
          else await createWebsite({ workspaceId, clientId: websiteForm.clientId, ...body }).unwrap();
          onNotice({ tone: 'good', text: websiteForm.id ? `${body.domain} saved.` : `${body.domain} added. Connect its tools below.` });
          refetchWebsites();
        }}
      >
        {!websiteForm?.id && (
          <Field label="Client">
            <select className="input w-full" value={websiteForm?.clientId || ''} onChange={(e) => setWebsiteForm((f) => ({ ...f, clientId: e.target.value }))}>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Website name">
          <input className="input w-full" value={websiteForm?.name || ''} onChange={(e) => setWebsiteForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Acme main site" />
        </Field>
        <Field label="Domain" help="Without https://, e.g. example.com">
          <input className="input w-full" value={websiteForm?.domain || ''} onChange={(e) => setWebsiteForm((f) => ({ ...f, domain: e.target.value }))} placeholder="example.com" />
        </Field>
        <Field label="Full URL (optional)">
          <input className="input w-full" value={websiteForm?.url || ''} onChange={(e) => setWebsiteForm((f) => ({ ...f, url: e.target.value }))} placeholder="https://example.com" />
        </Field>
      </FormDialog>
    </div>
  );
}
