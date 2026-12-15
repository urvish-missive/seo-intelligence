// frontend/src/features/siteTracking/LiveNowCard.jsx
// "Right now" box: who is on a website in the last 5 minutes (Own Tracking).
// Used on the Own Tracking page and the main Overview.
import React from 'react';
import { useGetSiteTrackingLiveQuery } from './siteTrackingApi.js';

const LIVE_COUNTRIES = typeof Intl !== 'undefined' && Intl.DisplayNames ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
const liveCountry = (code) => {
  if (!code) return '';
  try {
    return LIVE_COUNTRIES?.of(code) || code;
  } catch {
    return code;
  }
};

export default function LiveNowCard({ workspaceId, websiteId, picker = null, footer = null }) {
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
        {picker}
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
      {footer}
    </div>
  );
}
