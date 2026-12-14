// frontend/src/features/siteTracking/OwnTrackingConnectModal.jsx
// "Connect Own Tracking" for one website: the steps to install the WordPress
// plugin (or the one line of code), and a live check that turns green as soon
// as the first visit from the website arrives.

import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { Radar, Download, Copy, Check, Loader2, ExternalLink, AlertTriangle, CheckCircle2, Globe } from 'lucide-react';
import Modal from '../../components/common/Modal.jsx';
import { API_BASE_URL, API_EXTRA_HEADERS } from '../api/baseApi.js';
import { useGetSiteTrackingSetupQuery, useUpdateSiteTrackingSetupMutation, pluginZipUrl } from './siteTrackingApi.js';

const errText = (e) => e?.data?.message || e?.data?.error?.message || e?.message || 'Something went wrong.';

/** Connected = data arrived in the last 2 days; older data = stale. */
export function ownTrackingState(status) {
  if (!status?.lastSeenAt) return 'none';
  if (!status.enabled) return 'paused';
  return Date.now() - new Date(status.lastSeenAt).getTime() < 48 * 3600 * 1000 ? 'live' : 'stale';
}

function CopyLine({ text }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-stretch gap-2">
      <code className="flex-1 min-w-0 block text-2xs bg-surface-900 text-emerald-200 rounded-lg px-3 py-2.5 overflow-x-auto whitespace-pre">{text}</code>
      <button
        type="button"
        className="btn-secondary btn-sm"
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
  );
}

const Step = ({ n, title, children, done }) => (
  <li className="flex gap-3">
    <span className={`flex-shrink-0 w-6 h-6 rounded-full text-xs font-semibold flex items-center justify-center ${done ? 'bg-emerald-500 text-white' : 'bg-brand-50 text-brand-700'}`}>
      {done ? <Check className="w-3.5 h-3.5" /> : n}
    </span>
    <div className="min-w-0 flex-1 pb-1">
      <p className="text-sm font-medium text-surface-900">{title}</p>
      <div className="text-xs text-surface-600 mt-0.5 space-y-2">{children}</div>
    </div>
  </li>
);

export default function OwnTrackingConnectModal({ workspaceId, website, onClose, onConnected }) {
  const accessToken = useSelector((s) => s.auth?.accessToken);
  const [method, setMethod] = useState('wordpress');
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState(null);
  const [update, { isLoading: saving }] = useUpdateSiteTrackingSetupMutation();

  // Check for the first visit every 4 seconds while this is open
  const { data, isLoading, error: loadError } = useGetSiteTrackingSetupQuery(
    { workspaceId, websiteId: website.id },
    { pollingInterval: 4000, skipPollingIfUnfocused: true, refetchOnMountOrArgChange: true }
  );
  const setup = data?.data;
  const state = ownTrackingState(setup);

  // Tell the table once, when it goes from waiting to receiving
  const wasLive = useRef(null);
  useEffect(() => {
    if (!setup) return;
    if (wasLive.current === false && state === 'live') onConnected?.();
    wasLive.current = state === 'live';
  }, [setup, state, onConnected]);

  const download = async () => {
    setDownloading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}${pluginZipUrl(workspaceId, website.id)}`, { headers: { ...API_EXTRA_HEADERS, Authorization: `Bearer ${accessToken}` } });
      if (!res.ok) throw new Error('The plugin download failed. Please try again.');
      const blob = await res.blob();
      const name = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'missive-seo-tracking.zip';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setError(errText(e));
    } finally {
      setDownloading(false);
    }
  };

  const siteUrl = website.url || `https://${website.domain}`;

  const banner = {
    live: { cls: 'bg-emerald-50 border-emerald-200 text-emerald-800', icon: CheckCircle2, title: 'Connected: receiving data', text: setup?.lastSeenAt && `Last visit received ${new Date(setup.lastSeenAt).toLocaleString()}. Today: ${setup.today.visitors} visitors, ${setup.today.pageviews} page views.` },
    stale: { cls: 'bg-amber-50 border-amber-200 text-amber-800', icon: AlertTriangle, title: 'Installed, but no data for 2+ days', text: setup?.lastSeenAt && `Last visit received ${new Date(setup.lastSeenAt).toLocaleString()}. Check that the plugin is still active, or that a caching or security plugin isn't removing the script.` },
    paused: { cls: 'bg-surface-50 border-surface-200 text-surface-700', icon: AlertTriangle, title: 'Paused', text: 'Visits from this website are ignored until you turn collection back on.' },
    none: { cls: 'bg-brand-50/60 border-brand-200 text-brand-800', icon: Loader2, spin: true, title: 'Waiting for the first visit…', text: 'Follow the steps below. This turns green by itself within seconds of the first visit; no need to refresh.' },
  }[state];

  return (
    <Modal isOpen onClose={onClose} title={`Own Tracking · ${website.domain}`} maxWidth="max-w-2xl">
      {isLoading ? (
        <div className="py-10 flex items-center justify-center gap-2 text-sm text-surface-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Preparing this website&apos;s key…
        </div>
      ) : loadError ? (
        <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3">{errText(loadError)}</p>
      ) : (
        <div className="space-y-5">
          <div className={`flex gap-3 rounded-xl border p-3.5 ${banner.cls}`} aria-live="polite">
            <banner.icon className={`w-5 h-5 flex-shrink-0 mt-0.5 ${banner.spin ? 'animate-spin' : ''}`} />
            <div>
              <p className="text-sm font-semibold">{banner.title}</p>
              <p className="text-xs mt-0.5">{banner.text}</p>
            </div>
          </div>

          {setup.localApi && (
            <div className="flex gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              This copy of the app runs on your computer, so the plugin would send data to this computer only. Connect from the live dashboard instead.
            </div>
          )}

          <div className="inline-flex rounded-lg border border-surface-200 p-0.5 bg-surface-50">
            {[
              { id: 'wordpress', label: 'WordPress website' },
              { id: 'code', label: 'Other website (code)' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMethod(m.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${method === m.id ? 'bg-white text-surface-900 shadow-sm' : 'text-surface-500 hover:text-surface-800'}`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {method === 'wordpress' ? (
            <ol className="space-y-4">
              <Step n={1} title="Download the plugin">
                <p>It&apos;s already set up for {website.domain}; there&apos;s nothing to fill in.</p>
                <button type="button" className="btn-primary btn-sm" onClick={download} disabled={downloading}>
                  {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  Download WordPress plugin (.zip)
                </button>
              </Step>
              <Step n={2} title="Upload it to WordPress">
                <p>
                  In the website&apos;s WordPress admin go to <b>Plugins → Add New Plugin → Upload Plugin</b>, choose the .zip file, click <b>Install Now</b>, then{' '}
                  <b>Activate</b>.
                </p>
                <a href={`${siteUrl.replace(/\/+$/, '')}/wp-admin/plugin-install.php?tab=upload`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
                  Open the upload page on {website.domain} <ExternalLink className="w-3 h-3" />
                </a>
              </Step>
              <Step n={3} title="Clear the website's cache" done={state === 'live'}>
                <p>If the site uses a caching plugin (WP Rocket, LiteSpeed Cache, W3 Total Cache…) or Cloudflare, clear its cache so pages include the script.</p>
              </Step>
              <Step n={4} title="Open the website in a private window" done={state === 'live'}>
                <p>
                  You&apos;re not counted while logged in to WordPress, so use a private / incognito window. The status above turns green within seconds.
                </p>
                <a href={siteUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
                  <Globe className="w-3 h-3" /> Open {website.domain}
                </a>
              </Step>
            </ol>
          ) : (
            <ol className="space-y-4">
              <Step n={1} title="Copy this line">
                <CopyLine text={setup.snippet} />
              </Step>
              <Step n={2} title="Add it to every page's <head>">
                <p>
                  Use your site builder&apos;s &quot;header code&quot; setting (Shopify theme.liquid, Wix / Squarespace custom code, Webflow site settings), or Google Tag Manager with a
                  Custom HTML tag on All Pages. In WordPress without the plugin, the WPCode plugin&apos;s Header box works too.
                </p>
              </Step>
              <Step n={3} title="Publish, then open the website" done={state === 'live'}>
                <p>The status above turns green within seconds of the first visit.</p>
                <a href={siteUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 hover:underline">
                  <Globe className="w-3 h-3" /> Open {website.domain}
                </a>
              </Step>
            </ol>
          )}

          <p className="text-2xs text-surface-500">
            Only pages on {website.domain} and its subdomains are counted. No cookies and no IP addresses are stored.
          </p>
          {error && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{error}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-surface-100">
            <label className="inline-flex items-center gap-2 text-xs text-surface-700">
              <input
                type="checkbox"
                checked={setup.enabled}
                disabled={saving}
                onChange={async (e) => {
                  try {
                    await update({ workspaceId, websiteId: website.id, enabled: e.target.checked }).unwrap();
                    onConnected?.();
                  } catch (err) {
                    setError(errText(err));
                  }
                }}
              />
              Collect data from this website
            </label>
            <div className="flex gap-2">
              <Link to="/site-tracking" className="btn-ghost btn-sm" onClick={onClose}>
                <Radar className="w-3.5 h-3.5" /> Open Own Tracking reports
              </Link>
              <button type="button" className="btn-secondary btn-sm" onClick={onClose}>
                {state === 'live' ? 'Done' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
