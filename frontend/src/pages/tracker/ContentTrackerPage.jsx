// frontend/src/pages/tracker/ContentTrackerPage.jsx
// Content tracker: the pages you publish and their Search Console numbers
// week by week (Monday–Sunday), filled automatically. Replaces the
// hand-filled "Tracker" spreadsheet; it can import that sheet once and
// download Excel in the same layout. Below it, the Selected pages section
// adds up chosen pages for the same website.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import {
  ClipboardList,
  Loader2,
  AlertTriangle,
  Upload,
  Plus,
  Download,
  RefreshCw,
  Search,
  X,
  Pencil,
  Trash2,
  FileText,
  ExternalLink,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
} from 'lucide-react';
import { selectActiveWorkspace } from '../../features/auth/authSlice.js';
import { useClientWebsites } from '../../features/clients/clientFilterSlice.js';
import { API_BASE_URL, API_EXTRA_HEADERS } from '../../features/api/baseApi.js';
import Modal from '../../components/common/Modal.jsx';
import { useConfirm } from '../../components/common/ConfirmDialog.jsx';
import {
  useGetTrackerQuery,
  useAddTrackedPageMutation,
  useUpdateTrackedPageMutation,
  useDeleteTrackedPageMutation,
  useImportTrackedPagesMutation,
} from '../../features/tracker/trackerApi.js';
import SelectedPagesSection from '../../features/selectedPages/components/SelectedPagesSection.jsx';

const STORAGE_KEY = 'missive.tracker';
const WEEK_OPTIONS = [4, 8, 12, 26, 52, 70];
const METRICS = [
  { id: 'all', label: 'All 4' },
  { id: 'clicks', label: 'Clicks' },
  { id: 'impressions', label: 'Impressions' },
  { id: 'ctr', label: 'CTR' },
  { id: 'position', label: 'Position' },
];
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());
const fmt = {
  clicks: num,
  impressions: num,
  ctr: (v) => (v === null || v === undefined ? '—' : `${Number(v).toFixed(2)}%`),
  position: (v) => (v === null || v === undefined ? '—' : Number(v).toFixed(2)),
};
const day = (d) => (d ? `${Number(d.slice(8))} ${M[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : '—');
const pathOf = (u) => {
  try {
    const x = new URL(u);
    return decodeURIComponent(x.pathname) || '/';
  } catch {
    return u;
  }
};
const errorText = (e) => e?.data?.error?.message || e?.data?.message || e?.message || 'Something went wrong.';

function loadSaved() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

// ─── Add / edit a page ─────────────────────────────────────────────────────

function PageModal({ open, onClose, page, pageTypes, workspaceId, websiteId, domain }) {
  const [form, setForm] = useState({});
  const [error, setError] = useState(null);
  const [add, { isLoading: adding }] = useAddTrackedPageMutation();
  const [update, { isLoading: saving }] = useUpdateTrackedPageMutation();
  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm({
      url: page?.url || `https://${domain || ''}/`,
      pageType: page?.pageType || '',
      publishedOn: page?.publishedOn || '',
      updatedOn: page?.updatedOn || '',
      docLink: page?.docLink || '',
      notes: page?.notes || '',
    });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      if (page?.id) await update({ workspaceId, websiteId, pageId: page.id, ...form }).unwrap();
      else await add({ workspaceId, websiteId, ...form }).unwrap();
      onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };
  const field = (key, label, props = {}) => (
    <label className="block">
      <span className="block text-xs font-medium text-surface-700 mb-1">{label}</span>
      <input className="input w-full" value={form[key] || ''} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} {...props} />
    </label>
  );

  return (
    <Modal isOpen={open} onClose={onClose} title={page?.id ? 'Edit page details' : 'Add page details'}>
      <form onSubmit={save} className="space-y-3">
        {field('url', 'Page address', { placeholder: `https://${domain || 'example.com'}/blog/post`, required: true })}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block">
            <span className="block text-xs font-medium text-surface-700 mb-1">Page type</span>
            <input className="input w-full" list="tracker-page-types" value={form.pageType || ''} onChange={(e) => setForm((f) => ({ ...f, pageType: e.target.value }))} placeholder="Blog, Service…" />
            <datalist id="tracker-page-types">
              {['Blog', 'Service', 'Case study', 'Use case', 'Industry', 'Landing page', ...pageTypes].filter((v, i, a) => a.indexOf(v) === i).map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </label>
          {field('publishedOn', 'Published on', { type: 'date' })}
          {field('updatedOn', 'Updated on', { type: 'date' })}
        </div>
        {field('docLink', 'Doc link (brief or draft)', { placeholder: 'https://…' })}
        <label className="block">
          <span className="block text-xs font-medium text-surface-700 mb-1">Notes</span>
          <textarea className="input w-full min-h-[70px]" value={form.notes || ''} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
        </label>
        {error && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{error}</p>}
        <div className="flex justify-end gap-2 pt-2 border-t border-surface-100">
          <button type="button" className="btn-secondary btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary btn-sm" disabled={adding || saving}>
            {(adding || saving) && <Loader2 className="w-4 h-4 animate-spin" />}
            {page?.id ? 'Save' : 'Save details'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Import the old sheet ──────────────────────────────────────────────────

function ImportModal({ open, onClose, workspaceId, websiteId, domain }) {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);
  const [run, { isLoading }] = useImportTrackedPagesMutation();
  useEffect(() => {
    if (open) {
      setFile(null);
      setPreview(null);
      setDone(null);
      setError(null);
    }
  }, [open]);

  const pick = async (f) => {
    if (!f) return;
    setError(null);
    setPreview(null);
    try {
      let payload;
      if (/\.xlsx$/i.test(f.name)) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        payload = { name: f.name, base64: btoa(bin) };
      } else payload = { name: f.name, content: await f.text() };
      setFile(payload);
      const res = await run({ workspaceId, websiteId, file: payload, dryRun: true }).unwrap();
      setPreview(res.data);
    } catch (err) {
      setError(errorText(err));
    }
  };
  const save = async () => {
    try {
      const res = await run({ workspaceId, websiteId, file }).unwrap();
      setDone(res.data);
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Modal isOpen={open} onClose={onClose} title="Import pages from a sheet">
      <div className="space-y-4">
        <p className="text-sm text-surface-600">
          Upload your tracker sheet (.xlsx, or a .csv from Google Sheets: File → Download). The app reads each row&apos;s <strong>URL</strong>, <strong>Doc link</strong>,{' '}
          <strong>Page type</strong>, <strong>Published on</strong> and <strong>Updated on</strong>. Weekly numbers are not copied: they come fresh from Search Console.
        </p>
        {!done && (
          <button type="button" className="btn-secondary w-full justify-center" onClick={() => inputRef.current?.click()} disabled={isLoading}>
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {file ? file.name : 'Choose the .xlsx or .csv file'}
          </button>
        )}
        <input ref={inputRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
        {preview && !done && (
          <div className="rounded-xl border border-surface-200 p-4 text-sm space-y-1">
            {preview.sheet && <p className="text-xs text-surface-500">Read from the &ldquo;{preview.sheet}&rdquo; tab</p>}
            <p>
              <strong>{preview.found}</strong> pages found: <strong className="text-emerald-700">{preview.added} new</strong>,{' '}
              <strong>{preview.updated}</strong> already tracked (details will be updated)
              {preview.duplicates ? `, ${preview.duplicates} duplicates ignored` : ''}.
            </p>
            {preview.skippedCount > 0 && preview.added + preview.updated === 0 && preview.otherDomain ? (
              <div className="text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg p-3 mt-2 space-y-1.5">
                <p>
                  <strong>This sheet is for {preview.otherDomain}</strong>, but the tracker is showing <strong>{domain}</strong>. Nothing was imported.
                </p>
                <p className="text-xs">
                  Choose {preview.otherDomain} in the website list at the top and import again. If it isn&apos;t in the list, add it first in{' '}
                  <Link to="/settings/integrations?tab=websites" className="font-semibold underline">
                    Integrations → Clients &amp; websites
                  </Link>{' '}
                  and connect its Search Console.
                </p>
              </div>
            ) : (
              preview.skippedCount > 0 && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 mt-2">
                  {preview.skippedCount} skipped, for example: {preview.skipped[0].reason}
                </div>
              )
            )}
          </div>
        )}
        {done && (
          <div className="flex gap-2 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
            Imported: {done.added} new pages, {done.updated} updated. Their weekly numbers are being fetched from Search Console now.
          </div>
        )}
        {error && (
          <div className="flex gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            {error}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2 border-t border-surface-100">
          {done ? (
            <button type="button" className="btn-primary btn-sm" onClick={onClose}>
              Done
            </button>
          ) : (
            <>
              <button type="button" className="btn-secondary btn-sm" onClick={onClose}>
                Cancel
              </button>
              <button type="button" className="btn-primary btn-sm" disabled={!preview || isLoading || !(preview.added || preview.updated)} onClick={save}>
                Import {preview ? preview.added + preview.updated : ''} pages
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ─── Page ──────────────────────────────────────────────────────────────────

export default function ContentTrackerPage() {
  const workspace = useSelector(selectActiveWorkspace);
  const workspaceId = workspace?.id;
  const accessToken = useSelector((s) => s.auth?.accessToken);
  const confirm = useConfirm();
  const saved = useMemo(loadSaved, []);
  const [websiteId, setWebsiteId] = useState(saved.websiteId || '');
  const [weeks, setWeeks] = useState(saved.weeks || 12);
  const [metric, setMetric] = useState(saved.metric || 'all');
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const [show, setShow] = useState(saved.show || 'all'); // all pages from Search Console | tracked only
  const [sort, setSort] = useState({ key: 'total', dir: 'desc' });
  const [refreshKey, setRefreshKey] = useState(0);
  const [editing, setEditing] = useState(null); // page | 'new' | null
  const [importOpen, setImportOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [selected, setSelected] = useState(() => new Set()); // page keys ticked for download
  useEffect(() => setSelected(new Set()), [websiteId]);
  const [deletePage] = useDeleteTrackedPageMutation();

  const { websites } = useClientWebsites(workspaceId, { includePageLimited: true });
  useEffect(() => {
    if (websites.length && !websites.some((w) => w.id === websiteId)) setWebsiteId(websites[0].id);
  }, [websites, websiteId]);
  useEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify({ websiteId, weeks, metric, show })), [websiteId, weeks, metric, show]);
  const website = websites.find((w) => w.id === websiteId);

  const q = useGetTrackerQuery({ workspaceId, websiteId, weeks, show, refresh: refreshKey || undefined, nonce: refreshKey || undefined }, { skip: !workspaceId || !websiteId });
  const d = q.data?.data;

  const rows = useMemo(() => {
    if (!d) return [];
    const s = search.trim().toLowerCase();
    const list = d.pages.filter((p) => (!type || p.pageType === type) && (!s || p.url.toLowerCase().includes(s) || (p.notes || '').toLowerCase().includes(s)));
    const key = sort.key;
    const total = (p) => (metric === 'all' ? p.totals.clicks : p.totals[metric]);
    return [...list].sort((a, b) => {
      let c;
      if (key === 'url') c = a.url.localeCompare(b.url);
      else if (key === 'type') c = String(a.pageType || '').localeCompare(String(b.pageType || ''));
      else if (key === 'published') c = String(a.publishedOn || '').localeCompare(String(b.publishedOn || ''));
      else if (key === 'updated') c = String(a.updatedOn || '').localeCompare(String(b.updatedOn || ''));
      else c = (total(a) ?? -Infinity) - (total(b) ?? -Infinity);
      return sort.dir === 'asc' ? c : -c;
    });
  }, [d, type, search, sort, metric]);

  const sortBy = (key) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: key === 'url' || key === 'type' ? 'asc' : 'desc' }));
  const SortIcon = ({ k }) =>
    sort.key === k ? sort.dir === 'desc' ? <ArrowDown className="w-3 h-3 text-brand-600" /> : <ArrowUp className="w-3 h-3 text-brand-600" /> : <ArrowUpDown className="w-3 h-3 opacity-40" />;

  const download = async () => {
    setDownloading(true);
    try {
      const url = `${API_BASE_URL}/workspaces/${workspaceId}/websites/${websiteId}/tracker/export.xlsx`;
      const keys = rows.filter((p) => selected.has(p.key)).map((p) => p.key);
      const res = selected.size
        ? await fetch(url, {
            method: 'POST',
            headers: { ...API_EXTRA_HEADERS, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ weeks, show, keys: keys.length ? keys : [...selected] }),
          })
        : await fetch(`${url}?weeks=${weeks}&show=${show}`, { headers: { ...API_EXTRA_HEADERS, Authorization: `Bearer ${accessToken}` } });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const name = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'content-tracker.xlsx';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      alert(errorText(err));
    } finally {
      setDownloading(false);
    }
  };

  const remove = async (p) => {
    if (!(await confirm({ title: "Remove this page's details?", message: `The page type, dates and doc link for ${pathOf(p.url)} will be removed. The page and its weekly numbers stay under All pages.`, confirmText: 'Remove details', tone: 'danger' }))) return;
    try {
      await deletePage({ workspaceId, websiteId, pageId: p.id }).unwrap();
    } catch (err) {
      alert(errorText(err));
    }
  };

  const shownMetrics = metric === 'all' ? ['clicks', 'impressions', 'ctr', 'position'] : [metric];
  // Detail columns only appear when at least one page has that detail
  const has = {
    type: !!d?.pages.some((p) => p.pageType),
    published: !!d?.pages.some((p) => p.publishedOn),
    updated: !!d?.pages.some((p) => p.updatedOn),
    doc: !!d?.pages.some((p) => p.docLink),
  };
  const detailCols = ['type', 'published', 'updated', 'doc'].filter((k) => has[k]).length;
  const weekList = d?.weeks || [];
  const loading = q.isLoading || (q.isFetching && !d);

  return (
    <div className="space-y-5">
      {/* Header: the website applies to both sections below */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-surface-900 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-brand-600" />
            Content tracker
          </h1>
          <p className="text-sm text-surface-500 mt-1">
            Weekly Search Console numbers for every page, and a combined view of the pages you choose.{' '}
            <a href="#selected-pages" className="text-brand-600 hover:underline whitespace-nowrap">
              Jump to Selected pages ↓
            </a>
          </p>
        </div>
        <select className="input w-72" value={websiteId} onChange={(e) => setWebsiteId(e.target.value)} disabled={!websites.length} aria-label="Website">
          {!websites.length && <option value="">No websites yet</option>}
          {websites.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name} ({w.domain})
            </option>
          ))}
        </select>
      </div>

      {/* Weekly tracker section */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-surface-900">Weekly numbers</h2>
          <p className="text-sm text-surface-500">Every page's Google Search numbers week by week (Monday–Sunday), updated automatically. Add page types, dates and doc links to the ones you track.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary btn-sm" onClick={() => setImportOpen(true)} disabled={!websiteId}>
            <Upload className="w-4 h-4" /> Import sheet
          </button>
          <button
            type="button"
            className={selected.size ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'}
            onClick={download}
            disabled={!d?.pages.length || downloading}
            title={selected.size ? 'Download only the ticked pages' : 'Download every page shown (tick pages to download just those)'}
          >
            {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {selected.size ? `Download selected (${selected.size})` : 'Download Excel'}
          </button>
          {selected.size > 0 && (
            <button type="button" className="btn-ghost btn-sm" onClick={() => setSelected(new Set())}>
              <X className="w-4 h-4" /> Clear selection
            </button>
          )}
          <button type="button" className="btn-primary btn-sm" onClick={() => setEditing('new')} disabled={!websiteId}>
            <Plus className="w-4 h-4" /> Track a page
          </button>
        </div>
      </div>

      {/* Controls */}
      <div className="card p-4 flex flex-wrap items-center gap-3">
        <select className="input w-40" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} aria-label="Weeks">
          {WEEK_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {n === 70 ? 'All (16 months)' : `Last ${n} weeks`}
            </option>
          ))}
        </select>
        <div className="inline-flex rounded-lg border border-surface-200 p-0.5">
          {[
            ['all', `All pages${d ? ` (${num(d.totalPages)})` : ''}`],
            ['tracked', `Tracked${d ? ` (${num(d.trackedCount)})` : ''}`],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setShow(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${show === id ? 'bg-brand-50 text-brand-700 font-semibold' : 'text-surface-500 hover:text-surface-800'}`}
              title={id === 'all' ? 'Every page Google Search Console reported in these weeks' : 'Only pages you added or imported, with their details'}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-lg bg-surface-100 p-0.5">
          {METRICS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMetric(m.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${metric === m.id ? 'bg-white text-surface-900 shadow-sm' : 'text-surface-500 hover:text-surface-800'}`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-surface-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input className="input w-52 pl-8" placeholder="Find a page…" value={search} onChange={(e) => setSearch(e.target.value)} />
          {search && (
            <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-surface-400" onClick={() => setSearch('')}>
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          className="btn-ghost btn-sm ml-auto"
          onClick={() => setRefreshKey((k) => k + 1)}
          disabled={q.isFetching || !d?.gscConnected}
          title="Fetch the latest weeks from Search Console again"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${q.isFetching ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* Body */}
      {loading ? (
        <div className="card h-64 flex flex-col items-center justify-center gap-2 text-sm text-surface-500">
          <Loader2 className="w-6 h-6 animate-spin text-brand-600" />
          Fetching weekly numbers from Search Console…
          <span className="text-xs text-surface-400">The first time, each week is downloaded once (about a second per week). After that it&apos;s instant.</span>
        </div>
      ) : q.error ? (
        <div className="card p-5 flex items-center gap-2 text-sm text-rose-700">
          <AlertTriangle className="w-4 h-4" /> {errorText(q.error)}
        </div>
      ) : !d ? null : !d.pages.length ? (
        <div className="card p-10 text-center space-y-3">
          <ClipboardList className="w-8 h-8 text-surface-300 mx-auto" />
          <p className="text-sm text-surface-600">
            {!d.gscConnected ? (
              <>
                Search Console isn&apos;t connected for {website?.domain}.{' '}
                <Link to="/settings/integrations?tab=websites" className="font-semibold underline">
                  Connect it in Integrations
                </Link>{' '}
                and every page&apos;s weekly numbers appear here automatically.
              </>
            ) : show === 'tracked' ? (
              <>No pages with details yet. Switch to &ldquo;All pages&rdquo;, or import your sheet to add doc links, page types and dates.</>
            ) : (
              <>Search Console has no pages for {website?.domain} in these weeks.</>
            )}
          </p>
          <div className="flex justify-center gap-2">
            <button type="button" className="btn-secondary btn-sm" onClick={() => setImportOpen(true)}>
              <Upload className="w-4 h-4" /> Import your tracker sheet
            </button>
            <button type="button" className="btn-primary btn-sm" onClick={() => setEditing('new')}>
              <Plus className="w-4 h-4" /> Track a page
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {d.pageLimited && (
            <div className="p-3 rounded-lg bg-brand-50 border border-brand-100 text-sm text-brand-800">
              You have access to {d.pages.length} selected page{d.pages.length === 1 ? '' : 's'} of {website?.domain}. Only their numbers are shown. See them added together under{' '}
              <a href="#selected-pages" className="font-semibold underline">
                Selected pages
              </a>{' '}
              below.
            </div>
          )}
          {!d.gscConnected && (
            <div className="flex gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5 text-amber-600" />
              <span>
                Search Console isn&apos;t connected for {website?.domain}, so there are no weekly numbers yet.{' '}
                <Link to="/settings/integrations?tab=websites" className="font-semibold underline">
                  Connect it in Integrations
                </Link>
                .
              </span>
            </div>
          )}
          {/* Page types */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {d.pageTypes.length > 0 && ['', ...d.pageTypes].map((t) => (
              <button
                key={t || 'all'}
                type="button"
                onClick={() => setType(t)}
                className={`px-3 py-1 rounded-full font-medium border ${type === t ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-surface-200 text-surface-600 hover:border-surface-300'}`}
              >
                {t || 'All pages'} ({t ? d.pages.filter((p) => p.pageType === t).length : d.pages.length})
              </button>
            ))}
            {d.pages.length < d.totalPages && <span className="text-surface-500">Showing the top {num(d.pages.length)} of {num(d.totalPages)} pages by clicks</span>}
            {d.lastFetchedAt && <span className="ml-auto text-surface-400">Search Console data updated {new Date(d.lastFetchedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>}
          </div>

          <div className={`card overflow-hidden ${q.isFetching ? 'opacity-70' : ''}`}>
            <div className="overflow-auto max-h-[70vh]">
              <table className="text-sm border-separate border-spacing-0">
                <thead className="text-2xs text-surface-500 uppercase tracking-wider">
                  <tr>
                    <th rowSpan={metric === 'all' ? 2 : 1} className="sticky left-0 top-0 z-30 bg-surface-50 text-left font-semibold px-3 py-2 border-b border-r border-surface-200 min-w-[320px]">
                      <input
                        type="checkbox"
                        className="mr-2 align-middle w-4 h-4 rounded border-surface-300 text-brand-600 cursor-pointer"
                        aria-label="Select all pages shown"
                        title="Select all pages shown"
                        checked={rows.length > 0 && rows.every((p) => selected.has(p.key))}
                        ref={(el) => {
                          if (el) el.indeterminate = rows.some((p) => selected.has(p.key)) && !rows.every((p) => selected.has(p.key));
                        }}
                        onChange={(e) =>
                          setSelected((cur) => {
                            const next = new Set(cur);
                            rows.forEach((p) => (e.target.checked ? next.add(p.key) : next.delete(p.key)));
                            return next;
                          })
                        }
                      />
                      <button type="button" className="inline-flex items-center gap-1" onClick={() => sortBy('url')}>
                        Page <SortIcon k="url" />
                      </button>
                    </th>
                    {[
                      ['type', 'Type'],
                      ['published', 'Published'],
                      ['updated', 'Updated'],
                    ]
                      .filter(([k]) => has[k])
                      .map(([k, l]) => (
                      <th key={k} rowSpan={metric === 'all' ? 2 : 1} className="sticky top-0 z-20 bg-surface-50 text-left font-semibold px-3 py-2 border-b border-surface-200 whitespace-nowrap">
                        <button type="button" className="inline-flex items-center gap-1" onClick={() => sortBy(k)}>
                          {l} <SortIcon k={k} />
                        </button>
                      </th>
                    ))}
                    {has.doc && (
                      <th rowSpan={metric === 'all' ? 2 : 1} className="sticky top-0 z-20 bg-surface-50 px-2 py-2 border-b border-surface-200" title="Doc link">
                        Doc
                      </th>
                    )}
                    <th
                      colSpan={metric === 'all' ? 1 : 1}
                      rowSpan={metric === 'all' ? 2 : 1}
                      className="sticky top-0 z-20 bg-brand-50 text-right font-semibold px-3 py-2 border-b border-l border-surface-200 whitespace-nowrap text-brand-700"
                    >
                      <button type="button" className="inline-flex items-center gap-1" onClick={() => sortBy('total')}>
                        {metric === 'all' ? 'Clicks' : METRICS.find((m) => m.id === metric).label} · total <SortIcon k="total" />
                      </button>
                    </th>
                    {weekList.map((w) => (
                      <th key={w.start} colSpan={shownMetrics.length} className="sticky top-0 z-20 bg-surface-50 text-center font-semibold px-2 py-2 border-b border-l border-surface-200 whitespace-nowrap normal-case">
                        {w.label}
                      </th>
                    ))}
                  </tr>
                  {metric === 'all' && (
                    <tr>
                      {weekList.map((w) =>
                        shownMetrics.map((m, i) => (
                          <th key={`${w.start}-${m}`} className={`sticky top-[33px] z-20 bg-surface-50 text-right font-medium px-2 py-1.5 border-b border-surface-200 whitespace-nowrap ${i === 0 ? 'border-l' : ''}`}>
                            {m === 'ctr' ? 'CTR' : m === 'position' ? 'Pos.' : m === 'clicks' ? 'Clicks' : 'Impr.'}
                          </th>
                        ))
                      )}
                    </tr>
                  )}
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id || p.key} className={`group ${selected.has(p.key) ? 'bg-brand-50/40' : 'hover:bg-surface-50/70'}`}>
                      <td className={`sticky left-0 z-10 px-3 py-2 border-b border-r border-surface-100 max-w-[360px] ${selected.has(p.key) ? 'bg-brand-50' : 'bg-white group-hover:bg-surface-50'}`}>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            className="w-4 h-4 flex-shrink-0 rounded border-surface-300 text-brand-600 cursor-pointer"
                            aria-label={`Select ${pathOf(p.url)}`}
                            checked={selected.has(p.key)}
                            onChange={(e) =>
                              setSelected((cur) => {
                                const next = new Set(cur);
                                if (e.target.checked) next.add(p.key);
                                else next.delete(p.key);
                                return next;
                              })
                            }
                          />
                          <a href={p.url} target="_blank" rel="noreferrer" className="truncate text-surface-800 hover:text-brand-700 hover:underline" title={p.url}>
                            {pathOf(p.url)}
                          </a>
                          <span className="ml-auto flex-shrink-0 flex gap-0.5 opacity-0 group-hover:opacity-100">
                            <button type="button" className="p-1 text-surface-400 hover:text-brand-600" title={p.tracked ? 'Edit details' : 'Add type, dates and doc link'} onClick={() => setEditing(p)}>
                              {p.tracked ? <Pencil className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                            </button>
                            {p.tracked && (
                              <button type="button" className="p-1 text-surface-400 hover:text-rose-600" title="Remove details" onClick={() => remove(p)}>
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </span>
                        </div>
                      </td>
                      {has.type && (
                        <td className="px-3 py-2 border-b border-surface-100 whitespace-nowrap">
                          {p.pageType ? <span className="px-2 py-0.5 rounded-full bg-surface-100 text-2xs font-semibold text-surface-700">{p.pageType}</span> : <span className="text-surface-300">—</span>}
                        </td>
                      )}
                      {has.published && <td className="px-3 py-2 border-b border-surface-100 whitespace-nowrap text-surface-600">{day(p.publishedOn)}</td>}
                      {has.updated && <td className="px-3 py-2 border-b border-surface-100 whitespace-nowrap text-surface-600">{day(p.updatedOn)}</td>}
                      {has.doc && (
                        <td className="px-2 py-2 border-b border-surface-100 text-center">
                          {p.docLink ? (
                            <a href={p.docLink} target="_blank" rel="noreferrer" className="text-surface-400 hover:text-brand-600 inline-flex" title="Open the doc">
                              <FileText className="w-4 h-4" />
                            </a>
                          ) : (
                            <span className="text-surface-300">—</span>
                          )}
                        </td>
                      )}
                      <td className="px-3 py-2 border-b border-l border-surface-100 text-right tabular-nums font-semibold bg-brand-50/40">
                        {(metric === 'all' ? fmt.clicks : fmt[metric])(metric === 'all' ? p.totals.clicks : p.totals[metric])}
                      </td>
                      {weekList.map((w) =>
                        shownMetrics.map((m, i) => {
                          const x = p.data[w.start];
                          return (
                            <td
                              key={`${w.start}-${m}`}
                              className={`px-2 py-2 border-b border-surface-100 text-right tabular-nums whitespace-nowrap ${i === 0 ? 'border-l' : ''} ${
                                m === 'clicks' && x?.clicks > 0 ? 'font-semibold text-surface-900' : 'text-surface-600'
                              }`}
                            >
                              {x ? fmt[m](x[m]) : <span className="text-surface-300">·</span>}
                            </td>
                          );
                        })
                      )}
                    </tr>
                  ))}
                  {!rows.length && (
                    <tr>
                      <td colSpan={2 + detailCols + weekList.length * shownMetrics.length} className="px-4 py-8 text-center text-sm text-surface-500">
                        No pages match.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <p className="text-2xs text-surface-400 flex items-center gap-1">
            <ExternalLink className="w-3 h-3" />
            Weeks run Monday–Sunday. Numbers come from Search Console for each page address (with or without &ldquo;www&rdquo; or a trailing slash); recent weeks update
            automatically for about 10 days while Google finalises its data. &ldquo;·&rdquo; = week not loaded yet.
          </p>
        </div>
      )}

      {/* Selected pages section: same website as above */}
      {workspaceId && websiteId && <SelectedPagesSection workspaceId={workspaceId} websiteId={websiteId} website={website} />}

      <PageModal
        open={!!editing}
        onClose={() => setEditing(null)}
        page={editing && editing !== 'new' ? editing : null}
        pageTypes={d?.pageTypes || []}
        workspaceId={workspaceId}
        websiteId={websiteId}
        domain={website?.domain}
      />
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} workspaceId={workspaceId} websiteId={websiteId} domain={website?.domain} />
    </div>
  );
}
