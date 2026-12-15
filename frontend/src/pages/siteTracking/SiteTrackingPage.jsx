// frontend/src/pages/siteTracking/SiteTrackingPage.jsx
// Own tracking: our own script on each website (WordPress plugin or one line
// of code) sends visits straight to this app, so these numbers don't depend
// on GA4 or Clarity. Setup at the top, then every report it can show.

import React, { useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import {
  Radar, Copy, Check, Download, Loader2, RefreshCw, Users, MousePointerClick, Eye, Clock, ArrowDownToLine, Target, AlertTriangle,
  Gauge, Activity, ChevronDown, ChevronUp, ArrowUpRight, ArrowDownRight, Minus, ShoppingCart, Search, Phone, FileDown, ExternalLink, Bug, Zap,
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { selectActiveWorkspace } from '../../features/auth/authSlice.js';
import { useClientWebsites } from '../../features/clients/clientFilterSlice.js';
import { API_BASE_URL, API_EXTRA_HEADERS } from '../../features/api/baseApi.js';
import { useConfirm } from '../../components/common/ConfirmDialog.jsx';
import {
  useGetSiteTrackingSetupQuery,
  useUpdateSiteTrackingSetupMutation,
  useGetSiteTrackingReportQuery,
  useGetSiteTrackingLiveQuery,
  pluginZipUrl,
} from '../../features/siteTracking/siteTrackingApi.js';

const STORAGE_KEY = 'missive.siteTracking';
const pad = (x) => String(x).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const PRESETS = [
  { id: 'today', label: 'Today', days: 1 },
  { id: '7d', label: '7 days', days: 7 },
  { id: '30d', label: '30 days', days: 30 },
  { id: '90d', label: '90 days', days: 90 },
  { id: '365d', label: '12 months', days: 365 },
  { id: 'custom', label: 'Custom' },
];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const EVENT_TABS = [
  { type: 'form', label: 'Forms', icon: Target, help: 'Form submissions (contact, quote, sign-up…), named by the form or its heading' },
  { type: 'contact', label: 'Calls · Email · WhatsApp', icon: Phone, help: 'Clicks on phone numbers, email addresses and WhatsApp links' },
  { type: 'purchase', label: 'Purchases', icon: ShoppingCart, help: 'WooCommerce orders (with the order total) and purchases sent with missiveTrack()' },
  { type: 'add_to_cart', label: 'Add to cart', icon: ShoppingCart, help: 'WooCommerce "Add to cart" clicks' },
  { type: 'search', label: 'Site search', icon: Search, help: 'What visitors searched for on the website' },
  { type: 'outbound', label: 'Outbound links', icon: ExternalLink, help: 'Clicks that leave the website' },
  { type: 'download', label: 'Downloads', icon: FileDown, help: 'PDFs, documents and other files downloaded' },
  { type: 'rage', label: 'Rage clicks', icon: Zap, help: 'Three or more quick clicks in the same spot: usually something that looks clickable but isn’t working' },
  { type: 'dead', label: 'Dead clicks', icon: MousePointerClick, help: 'Clicks on something that isn’t clickable, where nothing happened' },
  { type: 'error', label: 'JavaScript errors', icon: Bug, help: 'Errors in the website’s code that visitors ran into' },
  { type: 'video', label: 'Video plays', icon: Activity, help: 'Plays of videos embedded on the page (HTML5 video)' },
  { type: 'copy', label: 'Text copied', icon: Copy, help: 'Times visitors copied text (only the length is kept)' },
  { type: 'lead', label: 'Leads', icon: Target, help: 'Sent from the website with missiveTrack("lead")' },
  { type: 'custom', label: 'Custom events', icon: Activity, help: 'Anything else sent with missiveTrack("name", { value })' },
];

function loadSaved() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}
const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());
const secs = (s) => {
  if (s === null || s === undefined) return '—';
  const m = Math.floor(s / 60);
  return m ? `${m}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`;
};
const ms = (v) => (v === null || v === undefined ? '—' : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`);
const errText = (e) => e?.data?.message || e?.data?.error?.message || e?.message || 'Something went wrong.';

function Change({ value, lowerIsBetter = false }) {
  if (value === null || value === undefined) return <span className="text-surface-300 text-2xs">—</span>;
  const flat = Math.abs(value) < 0.05;
  const good = flat ? null : value > 0 !== lowerIsBetter;
  const Icon = flat ? Minus : value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-2xs font-medium ${good === null ? 'text-surface-500' : good ? 'text-emerald-600' : 'text-rose-600'}`}>
      <Icon className="w-3 h-3" />
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

function Kpi({ icon: Icon, label, value, change, lowerIsBetter, help }) {
  return (
    <div className="card p-4" title={help}>
      <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-surface-400">
        {Icon && <Icon className="w-3.5 h-3.5" />}
        {label}
      </div>
      <div className="text-xl font-semibold text-surface-900 mt-1 tabular-nums">{value}</div>
      <div className="mt-0.5 flex items-center gap-1 text-2xs text-surface-400">
        <Change value={change} lowerIsBetter={lowerIsBetter} /> vs previous period
      </div>
    </div>
  );
}

/** A ranked list with a bar for each row. */
function RankTable({ title, rows, cols, nameLabel = 'Name', empty = 'No data yet.', limit = 10, help, renderName }) {
  const [all, setAll] = useState(false);
  const list = all ? rows : rows.slice(0, limit);
  const main = cols[0].key;
  const max = Math.max(1, ...rows.map((r) => r[main] || 0));
  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3 border-b border-surface-100">
        <div className="text-sm font-semibold text-surface-900">{title}</div>
        {help && <div className="text-2xs text-surface-500">{help}</div>}
      </div>
      {!rows.length ? (
        <div className="p-4 text-xs text-surface-400">{empty}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-surface-50 text-2xs uppercase tracking-wider text-surface-500">
              <tr>
                <th className="text-left font-semibold px-4 py-2">{nameLabel}</th>
                {cols.map((c) => (
                  <th key={c.key} className="text-right font-semibold px-3 py-2 whitespace-nowrap" title={c.help}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100">
              {list.map((r, i) => (
                <tr key={`${r.name ?? r.path ?? r.label}-${i}`} className="hover:bg-surface-50/60">
                  <td className="px-4 py-2 max-w-[320px]">
                    <div className="truncate text-surface-800" title={String(r.name ?? r.path ?? r.label ?? '')}>
                      {renderName ? renderName(r) : r.name ?? r.path ?? r.label ?? '—'}
                    </div>
                    <div className="h-1 mt-1 rounded bg-surface-100">
                      <div className="h-1 rounded bg-brand-500" style={{ width: `${Math.max(2, ((r[main] || 0) / max) * 100)}%` }} />
                    </div>
                  </td>
                  {cols.map((c) => (
                    <td key={c.key} className="px-3 py-2 text-right tabular-nums text-surface-700 whitespace-nowrap">
                      {c.format ? c.format(r[c.key], r) : num(r[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > limit && (
        <button type="button" className="w-full text-2xs text-brand-700 py-2 border-t border-surface-100 hover:bg-surface-50" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

const SESSION_COLS = [
  { key: 'sessions', label: 'Sessions' },
  { key: 'visitors', label: 'Visitors' },
  { key: 'avgEngagedSec', label: 'Avg. time', format: (v) => secs(v), help: 'Average engaged time per page view' },
  { key: 'actions', label: 'Actions', help: 'Form submissions and call / email / WhatsApp clicks' },
];

function CopyBox({ text, label }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      {label && <div className="text-xs font-medium text-surface-700 mb-1">{label}</div>}
      <div className="flex items-stretch gap-2">
        <code className="flex-1 block text-2xs bg-surface-900 text-emerald-200 rounded-lg px-3 py-2.5 overflow-x-auto whitespace-pre">{text}</code>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => {
            navigator.clipboard?.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

function Setup({ setup, workspaceId, websiteId, open, onToggle }) {
  const confirm = useConfirm();
  const [update, { isLoading: saving }] = useUpdateSiteTrackingSetupMutation();
  const accessToken = useSelector((s) => s.auth?.accessToken);
  const [downloading, setDownloading] = useState(false);
  const save = async (patch) => {
    try {
      await update({ workspaceId, websiteId, ...patch }).unwrap();
    } catch (e) {
      alert(errText(e));
    }
  };
  const download = async () => {
    setDownloading(true);
    try {
      const res = await fetch(`${API_BASE_URL}${pluginZipUrl(workspaceId, websiteId)}`, { headers: { ...API_EXTRA_HEADERS, Authorization: `Bearer ${accessToken}` } });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const name = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'missive-seo-tracking.zip';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      alert(errText(e));
    } finally {
      setDownloading(false);
    }
  };
  const status = !setup.enabled
    ? { cls: 'bg-surface-100 text-surface-600', text: 'Paused: data from this website is ignored' }
    : setup.installed
      ? { cls: 'bg-emerald-50 text-emerald-700', text: `Receiving data · last ${new Date(setup.lastSeenAt).toLocaleString()} · today ${num(setup.today.visitors)} visitors, ${num(setup.today.pageviews)} page views` }
      : { cls: 'bg-amber-50 text-amber-800', text: 'Waiting for the first visit. Install the plugin or code below, then open the website.' };

  return (
    <div className="card overflow-hidden">
      <button type="button" onClick={onToggle} className="w-full flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-left hover:bg-surface-50">
        <span className="flex items-center gap-2 text-sm font-semibold text-surface-900">
          <Radar className="w-4 h-4 text-brand-600" /> Install on {setup.website.domain}
        </span>
        <span className="flex items-center gap-2">
          <span className={`text-2xs rounded-full px-2.5 py-1 ${status.cls}`}>{status.text}</span>
          {open ? <ChevronUp className="w-4 h-4 text-surface-400" /> : <ChevronDown className="w-4 h-4 text-surface-400" />}
        </span>
      </button>
      {open && (
        <div className="px-5 pb-5 pt-1 space-y-5 border-t border-surface-100">
          {setup.localApi && (
            <div className="flex gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 mt-3">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              This copy of the app runs on your computer, so the address below only works on this computer. Install the plugin from the live dashboard instead.
            </div>
          )}
          <div className="grid md:grid-cols-2 gap-5 mt-3">
            <div className="rounded-xl border border-surface-200 p-4 space-y-2">
              <div className="text-sm font-semibold text-surface-900">1. WordPress plugin (recommended)</div>
              <ol className="text-xs text-surface-600 list-decimal ml-4 space-y-1">
                <li>Download the plugin. It is already set up for {setup.website.domain}.</li>
                <li>In WordPress: Plugins → Add New → Upload Plugin → choose the .zip → Install → Activate.</li>
                <li>Open the website once. This box turns green within a minute.</li>
              </ol>
              <p className="text-2xs text-surface-500">
                Adds page type, category and author to each visit, records WooCommerce orders with their total, and skips your own visits while you&apos;re logged in.
                Privacy options are under Settings → Missive Tracking.
              </p>
              <button type="button" className="btn btn-primary btn-sm" onClick={download} disabled={downloading}>
                {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                Download WordPress plugin
              </button>
            </div>
            <div className="rounded-xl border border-surface-200 p-4 space-y-2">
              <div className="text-sm font-semibold text-surface-900">2. Or paste one line of code (any website)</div>
              <p className="text-xs text-surface-600">
                Add it to every page&apos;s &lt;head&gt;, for example with the WPCode plugin (Header section), your theme&apos;s header, or Google Tag Manager (Custom HTML tag).
              </p>
              <CopyBox text={setup.snippet} />
              <p className="text-2xs text-surface-500">
                Record your own events from the website&apos;s code: <code>missiveTrack(&apos;Quote request&apos;, {'{'} value: 1 {'}'})</code>. Add <code>data-consent=&quot;wait&quot;</code> to wait for your cookie banner, which then calls <code>missiveTrackConsent()</code>.
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-surface-50 border border-surface-200 p-4 text-xs text-surface-600 space-y-1.5">
            <div className="font-semibold text-surface-800">What it records</div>
            <p>
              Visitors, new vs returning, sessions, page views, entry and exit pages, traffic channel and source (Google, Bing, ChatGPT, Perplexity, Gemini, social, email, ads, UTM campaigns),
              country (from the browser time zone), device, browser, OS, screen size, language, engaged time, scroll depth, clicks, rage clicks, dead clicks, quick exits,
              form submissions, call / email / WhatsApp clicks, downloads, outbound links, site search, video plays, JavaScript errors, page speed (TTFB, FCP, LCP, INP, CLS)
              and WooCommerce add-to-cart and orders.
            </p>
            <p>No cookies and no IP addresses. Visitor and session ids are random and stay in the visitor&apos;s browser. Bots are skipped. Data is kept for about 26 months.</p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={setup.enabled} disabled={saving} onChange={(e) => save({ enabled: e.target.checked })} />
              Collect data from this website
            </label>
            <label className="inline-flex items-center gap-2" title={`Normally only pages on ${setup.website.domain} (and its subdomains) are counted`}>
              <input type="checkbox" checked={setup.anyHost} disabled={saving} onChange={(e) => save({ anyHost: e.target.checked })} />
              Also accept other domains (e.g. a staging site)
            </label>
            <button
              type="button"
              className="btn btn-ghost btn-sm text-rose-600"
              disabled={saving}
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Create a new site key?',
                    message: 'The plugin or code already installed stops sending data until you install the new version. Data collected so far is kept.',
                    confirmText: 'Create new key',
                    tone: 'danger',
                  })
                )
                  save({ regenerate: true });
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" /> New site key
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Heatmap({ cells }) {
  const grid = useMemo(() => {
    const g = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const c of cells) g[c.weekday][c.hour] += c.pageviews;
    return g;
  }, [cells]);
  const max = Math.max(1, ...grid.flat());
  const order = [1, 2, 3, 4, 5, 6, 0];
  return (
    <div className="card p-4">
      <div className="text-sm font-semibold text-surface-900">When visitors come</div>
      <div className="text-2xs text-surface-500 mb-3">Page views by weekday and hour, in the website&apos;s time zone</div>
      <div className="overflow-x-auto">
        <table className="text-2xs">
          <thead>
            <tr>
              <th />
              {Array.from({ length: 24 }, (_, h) => (
                <th key={h} className="font-normal text-surface-400 px-0.5 w-6">
                  {h % 3 === 0 ? h : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.map((d) => (
              <tr key={d}>
                <td className="pr-2 text-surface-500">{WEEKDAYS[d]}</td>
                {grid[d].map((v, h) => (
                  <td key={h} className="p-0.5">
                    <div
                      className="w-5 h-5 rounded-sm"
                      title={`${WEEKDAYS[d]} ${pad(h)}:00 · ${v} page views`}
                      style={{ background: v ? `rgba(37, 99, 235, ${0.12 + (v / max) * 0.88})` : '#f1f5f9' }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Vital({ label, value, good, help, rating }) {
  const color = rating === 'good' ? 'text-emerald-700 bg-emerald-50' : rating === 'poor' ? 'text-rose-700 bg-rose-50' : rating === 'ok' ? 'text-amber-800 bg-amber-50' : 'text-surface-500 bg-surface-50';
  return (
    <div className={`rounded-xl p-3 ${color}`} title={help}>
      <div className="text-2xs font-semibold uppercase tracking-wider opacity-80">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {good !== undefined && <div className="text-2xs opacity-80">{good}% of visits good</div>}
    </div>
  );
}
const rate = (v, goodMax, poorMin) => (v === null || v === undefined ? null : v <= goodMax ? 'good' : v >= poorMin ? 'poor' : 'ok');

const LIVE_COUNTRIES = typeof Intl !== 'undefined' && Intl.DisplayNames ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
const liveCountry = (code) => {
  if (!code) return '';
  try {
    return LIVE_COUNTRIES?.of(code) || code;
  } catch {
    return code;
  }
};

function Live({ workspaceId, websiteId }) {
  const { data } = useGetSiteTrackingLiveQuery({ workspaceId, websiteId }, { skip: !workspaceId || !websiteId, pollingInterval: 15000 });
  const live = data?.data;
  if (!live) return null;
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <div className="text-sm font-semibold text-surface-900 flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            {live.activeVisitors > 0 && <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />}
            <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${live.activeVisitors > 0 ? 'bg-emerald-500' : 'bg-surface-300'}`} />
          </span>
          Right now
        </div>
        <div className="text-2xs text-surface-400">last 5 minutes · updates every 15 s</div>
      </div>
      <div className="text-3xl font-semibold text-surface-900 mt-1 tabular-nums">{live.activeVisitors}</div>
      <div className="text-2xs text-surface-500 mb-3">visitors on the website</div>
      {live.activeVisitors === 0 && <div className="text-xs text-surface-400 mb-3">Nobody is on the website right now. This updates by itself.</div>}
      {(live.cities?.length > 0 || live.countries?.length > 0) && (
        <div className="mb-3">
          <div className="text-2xs font-semibold uppercase tracking-wider text-surface-400 mb-1">Where from</div>
          <div className="flex flex-wrap gap-1.5">
            {(live.cities?.length
              ? live.cities.map((c) => ({ key: `${c.name}-${c.country}`, label: [c.name, liveCountry(c.country)].filter(Boolean).join(', '), visitors: c.visitors }))
              : live.countries.map((c) => ({ key: c.name || 'unknown', label: liveCountry(c.name) || 'Unknown', visitors: c.visitors }))
            ).map((c) => (
              <span key={c.key} className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2 py-0.5 text-xs text-surface-700">
                {c.label} <span className="tabular-nums text-surface-500">{c.visitors}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {live.pages.length > 0 && (
        <div className="space-y-1 mb-3">
          <div className="text-2xs font-semibold uppercase tracking-wider text-surface-400 mb-1">On these pages</div>
          {live.pages.map((p) => (
            <div key={p.name} className="flex justify-between text-xs">
              <span className="truncate text-surface-700">{p.name}</span>
              <span className="tabular-nums text-surface-500 ml-2">{p.visitors}</span>
            </div>
          ))}
        </div>
      )}
      <div className="text-2xs font-semibold uppercase tracking-wider text-surface-400 mb-1">Latest visits</div>
      <div className="space-y-1.5 max-h-64 overflow-y-auto">
        {live.recent.length === 0 && <div className="text-xs text-surface-400">No visits yet.</div>}
        {live.recent.map((r, i) => (
          <div key={i} className="text-xs border-b border-surface-100 pb-1">
            <div className="truncate text-surface-800">{r.title || r.path}</div>
            <div className="text-2xs text-surface-500">
              {new Date(r.ts).toLocaleTimeString()} · {r.entry ? `${r.channel} (${r.source})` : 'next page'} · {[r.city, liveCountry(r.country)].filter(Boolean).join(', ') || '—'} · {r.device} · {r.engagedSec}s · {r.maxScroll}% scrolled
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function SiteTrackingPage() {
  const workspace = useSelector(selectActiveWorkspace);
  const workspaceId = workspace?.id;
  const saved = useMemo(loadSaved, []);
  const { websites, isLoading: websitesLoading } = useClientWebsites(workspaceId);
  const [websiteId, setWebsiteId] = useState(saved.websiteId || '');
  const [preset, setPreset] = useState(saved.preset || '30d');
  const today = ymd(new Date());
  const [from, setFrom] = useState(saved.from || ymd(new Date(Date.now() - 29 * 86400000)));
  const [to, setTo] = useState(saved.to || today);
  const [setupOpen, setSetupOpen] = useState(null);
  const [eventTab, setEventTab] = useState('form');

  useEffect(() => {
    if (websites.length && !websites.some((w) => w.id === websiteId)) setWebsiteId(websites[0].id);
  }, [websites, websiteId]);
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ websiteId, preset, from, to }));
  }, [websiteId, preset, from, to]);

  const range = useMemo(() => {
    if (preset === 'custom' && from && to && from <= to) return { startDate: from, endDate: to };
    const p = PRESETS.find((x) => x.id === preset) || PRESETS[2];
    return { startDate: ymd(new Date(Date.now() - ((p.days || 30) - 1) * 86400000)), endDate: today };
  }, [preset, from, to, today]);

  const skip = !workspaceId || !websiteId;
  const setupQ = useGetSiteTrackingSetupQuery({ workspaceId, websiteId }, { skip });
  const setup = setupQ.data?.data;
  const reportQ = useGetSiteTrackingReportQuery({ workspaceId, websiteId, ...range }, { skip: skip || !setup?.installed });
  const r = reportQ.data?.data;
  const open = setupOpen ?? (setup ? !setup.installed : false);

  const t = r?.totals;
  const c = r?.compare || {};
  const eventCount = Object.fromEntries((r?.eventTypes || []).map((e) => [e.type, e]));
  const tabs = EVENT_TABS.filter((x) => eventCount[x.type] || ['form', 'contact', 'search', 'outbound'].includes(x.type));
  const activeTab = EVENT_TABS.find((x) => x.type === eventTab) || EVENT_TABS[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-surface-900 flex items-center gap-2">
            <Radar className="w-5 h-5 text-brand-600" /> Own Tracking
          </h1>
          <p className="text-sm text-surface-500 mt-1">
            Visits collected by our own script on the website, so these numbers don&apos;t depend on GA4 or Clarity.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">
            <span className="block text-xs font-medium text-surface-700 mb-1">Website</span>
            <select className="input" value={websiteId} onChange={(e) => setWebsiteId(e.target.value)} disabled={!websites.length}>
              {!websites.length && <option value="">{websitesLoading ? 'Loading…' : 'No websites yet'}</option>}
              {websites.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.domain})
                </option>
              ))}
            </select>
          </label>
          <div className="inline-flex rounded-lg border border-surface-200 p-0.5 bg-surface-50">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md ${preset === p.id ? 'bg-white text-surface-900 shadow-sm' : 'text-surface-500 hover:text-surface-800'}`}
              >
                {p.label}
              </button>
            ))}
          </div>
          {preset === 'custom' && (
            <div className="flex gap-2">
              <input type="date" className="input" value={from} max={today} onChange={(e) => setFrom(e.target.value)} />
              <input type="date" className="input" value={to} max={today} onChange={(e) => setTo(e.target.value)} />
            </div>
          )}
        </div>
      </div>

      {setupQ.isLoading || websitesLoading ? (
        <div className="card h-24 flex items-center justify-center text-sm text-surface-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </div>
      ) : setupQ.error ? (
        <div className="card p-4 text-sm text-rose-600">{errText(setupQ.error)}</div>
      ) : setup ? (
        <Setup setup={setup} workspaceId={workspaceId} websiteId={websiteId} open={open} onToggle={() => setSetupOpen(!open)} />
      ) : null}

      {setup?.installed && (
        <div className={`space-y-6 ${reportQ.isFetching ? 'opacity-60' : ''}`}>
          {reportQ.error && <div className="card p-4 text-sm text-rose-600">{errText(reportQ.error)}</div>}
          {!r && !reportQ.error && (
            <div className="card h-40 flex items-center justify-center text-sm text-surface-500 gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading reports…
            </div>
          )}
          {r && (
            <>
              <div className="text-2xs text-surface-500">
                {r.range.startDate} → {r.range.endDate} ({r.range.days} days, {r.website.timezone}) · compared with {r.range.previous.startDate} → {r.range.previous.endDate}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
                <Kpi icon={Users} label="Visitors" value={num(t.visitors)} change={c.visitors} help="Different people (browsers) who visited" />
                <Kpi icon={Users} label="New visitors" value={num(t.newVisitors)} change={c.newVisitors} help="First visit ever from this browser" />
                <Kpi icon={Activity} label="Sessions" value={num(t.sessions)} change={c.sessions} help="Visits; a visit ends after 30 minutes without activity" />
                <Kpi icon={Eye} label="Page views" value={num(t.pageviews)} change={c.pageviews} />
                <Kpi label="Pages / session" value={t.pagesPerSession ?? '—'} change={c.pagesPerSession} />
                <Kpi icon={Clock} label="Engaged time / session" value={secs(t.avgEngagedSec)} change={c.avgEngagedSec} help="Time the page was visible and the visitor was active" />
                <Kpi label="Bounce rate" value={t.bounceRate === null ? '—' : `${t.bounceRate}%`} change={c.bounceRate} lowerIsBetter help="Sessions with one page and under 10 seconds of engagement" />
                <Kpi icon={ArrowDownToLine} label="Avg. scroll depth" value={t.avgScroll === null ? '—' : `${t.avgScroll}%`} change={c.avgScroll} />
                <Kpi icon={Target} label="Key actions" value={num(t.keyActions)} change={c.keyActions} help="Forms + calls/emails/WhatsApp + purchases + leads" />
                <Kpi label="Conversion rate" value={t.conversionRate === null ? '—' : `${t.conversionRate}%`} change={c.conversionRate} help="Sessions with at least one key action" />
                <Kpi icon={Zap} label="Rage clicks" value={num(t.rageClicks)} change={c.rageClicks} lowerIsBetter />
                <Kpi icon={Bug} label="JS errors" value={num(t.errors)} change={c.errors} lowerIsBetter />
                {(t.purchases > 0 || t.addToCart > 0) && (
                  <>
                    <Kpi icon={ShoppingCart} label="Orders" value={num(t.purchases)} change={c.purchases} />
                    <Kpi icon={ShoppingCart} label="Revenue" value={num(t.revenue)} change={c.revenue} help="Total of WooCommerce orders (store currency)" />
                    <Kpi icon={ShoppingCart} label="Add to cart" value={num(t.addToCart)} change={c.addToCart} />
                  </>
                )}
                <Kpi icon={MousePointerClick} label="Dead clicks" value={num(t.deadClicks)} change={c.deadClicks} lowerIsBetter />
                <Kpi label="Quick exits" value={num(t.quickExits)} change={c.quickExits} lowerIsBetter help="Page views left within 5 seconds" />
                <Kpi icon={Search} label="Site searches" value={num(t.searches)} change={c.searches} />
              </div>

              <div className="grid lg:grid-cols-3 gap-4">
                <div className="card p-4 lg:col-span-2">
                  <div className="text-sm font-semibold text-surface-900 mb-2">Visitors, sessions and page views by day</div>
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={r.daily} margin={{ top: 5, right: 8, left: 0, bottom: 0 }} barCategoryGap="20%" barGap={2}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                        <XAxis dataKey="date" fontSize={11} stroke="#94a3b8" tickLine={false} tickFormatter={(d) => d.slice(5)} />
                        <YAxis fontSize={11} stroke="#94a3b8" tickLine={false} axisLine={false} width={40} allowDecimals={false} />
                        <Tooltip cursor={{ fill: '#f8fafc' }} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar dataKey="visitors" name="Visitors" fill="#257de0" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                        <Bar dataKey="sessions" name="Sessions" fill="#f47230" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                        <Bar dataKey="pageviews" name="Page views" fill="#00b894" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                <Live workspaceId={workspaceId} websiteId={websiteId} />
              </div>

              <RankTable
                title="Pages"
                help="Every page with how people used it"
                rows={r.pages}
                nameLabel="Page"
                limit={15}
                renderName={(p) => (
                  <span title={p.title || ''}>
                    {p.path}
                    {p.title && <span className="block text-2xs text-surface-400 truncate">{p.title}</span>}
                  </span>
                )}
                cols={[
                  { key: 'pageviews', label: 'Views' },
                  { key: 'visitors', label: 'Visitors' },
                  { key: 'avgEngagedSec', label: 'Avg. time', format: secs },
                  { key: 'avgScroll', label: 'Scroll', format: (v) => `${v ?? 0}%` },
                  { key: 'entries', label: 'Entries' },
                  { key: 'exitRate', label: 'Exit rate', format: (v) => `${v}%` },
                  { key: 'actions', label: 'Actions' },
                  { key: 'rageClicks', label: 'Rage' },
                  { key: 'deadClicks', label: 'Dead' },
                  { key: 'errors', label: 'Errors' },
                ]}
              />

              <div className="grid lg:grid-cols-2 gap-4">
                <RankTable title="Channels" help="How each visit started" rows={r.channels} cols={SESSION_COLS} />
                <RankTable title="Sources" help="Referring site or utm_source; AI assistants are named" rows={r.sources} cols={SESSION_COLS} />
                <RankTable title="Landing pages" help="First page of each visit" rows={r.entryPages} cols={SESSION_COLS} nameLabel="Page" />
                <RankTable title="Exit pages" help="Last page before leaving" rows={r.exitPages} cols={[{ key: 'exits', label: 'Exits' }]} nameLabel="Page" />
                <RankTable title="Campaigns" help="utm_campaign" rows={r.campaigns} cols={SESSION_COLS} empty="No tagged campaigns in this period." />
                <RankTable title="Referring websites" rows={r.referrers} cols={SESSION_COLS} empty="No referring websites in this period." />
                <RankTable title="Countries" help="From the visitor's browser time zone (approximate)" rows={r.countries} cols={SESSION_COLS} />
                <RankTable title="Devices" rows={r.devices} cols={SESSION_COLS} />
                <RankTable title="Browsers" rows={r.browsers} cols={SESSION_COLS} />
                <RankTable title="Operating systems" rows={r.os} cols={SESSION_COLS} />
                <RankTable title="Screen sizes" rows={r.screens} cols={SESSION_COLS} />
                <RankTable title="Languages" rows={r.languages} cols={SESSION_COLS} />
                <RankTable title="New vs returning" rows={r.visitorTypes} cols={[{ key: 'sessions', label: 'Sessions' }]} />
                <RankTable title="Content types" help="From the WordPress plugin: post, page, product…" rows={r.contentTypes} cols={SESSION_COLS} empty="Install the WordPress plugin to see content types." />
                <RankTable title="Categories" help="From the WordPress plugin" rows={r.contentGroups} cols={SESSION_COLS} empty="Install the WordPress plugin to see categories." />
                <RankTable title="Authors" help="From the WordPress plugin" rows={r.authors} cols={SESSION_COLS} empty="Install the WordPress plugin to see authors." />
              </div>

              <div className="card overflow-hidden">
                <div className="px-4 py-3 border-b border-surface-100">
                  <div className="text-sm font-semibold text-surface-900">Interactions</div>
                  <div className="text-2xs text-surface-500">{activeTab.help}</div>
                </div>
                <div className="px-4 pt-3 flex flex-wrap gap-1.5">
                  {tabs.map((x) => (
                    <button
                      key={x.type}
                      type="button"
                      onClick={() => setEventTab(x.type)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border ${eventTab === x.type ? 'bg-brand-50 border-brand-200 text-brand-700 font-semibold' : 'border-surface-200 text-surface-600 hover:bg-surface-50'}`}
                    >
                      <x.icon className="w-3.5 h-3.5" />
                      {x.label}
                      <span className="tabular-nums text-surface-400">{num(eventCount[x.type]?.count || 0)}</span>
                    </button>
                  ))}
                </div>
                <div className="p-4">
                  {(r.eventsByType[eventTab] || []).length === 0 ? (
                    <div className="text-xs text-surface-400">Nothing recorded in this period.</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-surface-50 text-2xs uppercase tracking-wider text-surface-500">
                          <tr>
                            <th className="text-left font-semibold px-3 py-2">What</th>
                            <th className="text-right font-semibold px-3 py-2">Times</th>
                            <th className="text-right font-semibold px-3 py-2">Visits</th>
                            {['purchase', 'custom'].includes(eventTab) && <th className="text-right font-semibold px-3 py-2">Value</th>}
                            <th className="text-left font-semibold px-3 py-2">Page</th>
                            <th className="text-right font-semibold px-3 py-2">Last</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-100">
                          {r.eventsByType[eventTab].map((e, i) => (
                            <tr key={i}>
                              <td className="px-3 py-2 max-w-[360px] truncate text-surface-800" title={e.label}>
                                {e.label || '—'}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums">{num(e.count)}</td>
                              <td className="px-3 py-2 text-right tabular-nums">{num(e.sessions)}</td>
                              {['purchase', 'custom'].includes(eventTab) && <td className="px-3 py-2 text-right tabular-nums">{num(e.value)}</td>}
                              <td className="px-3 py-2 max-w-[240px] truncate text-surface-500" title={e.path}>
                                {e.path}
                              </td>
                              <td className="px-3 py-2 text-right text-surface-400 whitespace-nowrap">{new Date(e.lastAt).toLocaleDateString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid lg:grid-cols-2 gap-4">
                <Heatmap cells={r.heatmap} />
                <div className="card p-4">
                  <div className="text-sm font-semibold text-surface-900 flex items-center gap-2">
                    <Gauge className="w-4 h-4 text-brand-600" /> Page speed (real visitors)
                  </div>
                  <div className="text-2xs text-surface-500 mb-3">
                    Averages from {num(r.speed.samples)} page loads. Google&apos;s Core Web Vitals: LCP, INP and CLS.
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <Vital label="LCP" value={ms(r.speed.lcpMs)} good={r.speed.lcpGood} rating={rate(r.speed.lcpMs, 2500, 4000)} help="Largest Contentful Paint: when the main content appears. Good ≤ 2.5 s" />
                    <Vital label="INP" value={ms(r.speed.inpMs)} good={r.speed.inpGood} rating={rate(r.speed.inpMs, 200, 500)} help="Interaction to Next Paint: how fast the page reacts to clicks. Good ≤ 200 ms" />
                    <Vital label="CLS" value={r.speed.cls ?? '—'} good={r.speed.clsGood} rating={rate(r.speed.cls, 0.1, 0.25)} help="Cumulative Layout Shift: how much the page jumps around. Good ≤ 0.1" />
                    <Vital label="TTFB" value={ms(r.speed.ttfbMs)} rating={rate(r.speed.ttfbMs, 800, 1800)} help="Time to first byte: how fast the server answers" />
                    <Vital label="FCP" value={ms(r.speed.fcpMs)} rating={rate(r.speed.fcpMs, 1800, 3000)} help="First Contentful Paint: when anything first appears" />
                    <Vital label="Full load" value={ms(r.speed.loadMs)} help="Until the browser's load event" />
                  </div>
                  {r.slowPages.length > 0 && (
                    <div className="mt-3">
                      <div className="text-2xs font-semibold uppercase tracking-wider text-surface-400 mb-1">Slowest pages (LCP)</div>
                      {r.slowPages.slice(0, 6).map((p) => (
                        <div key={p.path} className="flex justify-between text-xs py-0.5">
                          <span className="truncate text-surface-700" title={p.path}>
                            {p.path}
                          </span>
                          <span className={`tabular-nums ml-2 ${rate(p.lcpMs, 2500, 4000) === 'poor' ? 'text-rose-600' : 'text-surface-500'}`}>{ms(p.lcpMs)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
