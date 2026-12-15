// frontend/src/features/siteTracking/TrackingSetup.jsx
// Own Tracking setup: install (WordPress plugin or one line of code), status and
// settings for one website. Shown in the Setup tab of the Own Tracking page.

import React, { useState } from 'react';
import { useSelector } from 'react-redux';
import { Radar, Copy, Check, Download, Loader2, RefreshCw, AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import { API_BASE_URL, API_EXTRA_HEADERS } from '../api/baseApi.js';
import { useConfirm } from '../../components/common/ConfirmDialog.jsx';
import { useGetSiteTrackingSetupQuery, useUpdateSiteTrackingSetupMutation, pluginZipUrl } from './siteTrackingApi.js';

const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());
const errText = (e) => e?.data?.message || e?.data?.error?.message || e?.message || 'Something went wrong.';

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

/** Setup panel for one website (loads its own data). */
export default function TrackingSetup({ workspaceId, websiteId }) {
  const setupQ = useGetSiteTrackingSetupQuery({ workspaceId, websiteId }, { skip: !workspaceId || !websiteId });
  const [open, setOpen] = useState(true);
  if (setupQ.isLoading) {
    return (
      <div className="card h-24 flex items-center justify-center text-sm text-surface-500 gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading…
      </div>
    );
  }
  if (setupQ.error) return <div className="card p-4 text-sm text-rose-600">{errText(setupQ.error)}</div>;
  if (!setupQ.data?.data) return null;
  return <Setup setup={setupQ.data.data} workspaceId={workspaceId} websiteId={websiteId} open={open} onToggle={() => setOpen(!open)} />;
}
