// frontend/src/features/members/components/WebsitePagesPicker.jsx
// For each website of the member's clients: every page, or only chosen pages.
// With "only chosen pages", the member sees just those pages' numbers (in Content
// tracker) and nothing site-wide for that website.

import React, { useMemo, useState } from 'react';
import { Globe, Search } from 'lucide-react';
import { useGetTrackerQuery } from '../../tracker/trackerApi.js';

const pathOf = (u) => {
  try {
    return new URL(u).pathname || '/';
  } catch {
    return u;
  }
};

function PageChooser({ workspaceId, website, urls, onChange, disabled }) {
  const { data, isFetching } = useGetTrackerQuery({ workspaceId, websiteId: website.id, weeks: 4 }, { skip: !workspaceId });
  const [q, setQ] = useState('');
  const [manual, setManual] = useState('');
  const known = useMemo(() => (data?.data?.pages || []).map((p) => ({ url: p.url, clicks: p.totals?.clicks || 0 })).filter((p) => p.url), [data]);
  const chosen = new Set(urls);
  const shown = known.filter((p) => !q || p.url.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  const toggle = (u) => onChange(chosen.has(u) ? urls.filter((x) => x !== u) : [...urls, u]);
  const addManual = () => {
    const add = manual.split(/[\s,]+/).map((x) => x.trim()).filter((x) => /^https?:\/\/\S+$/i.test(x) && !chosen.has(x));
    if (add.length) onChange([...urls, ...add]);
    setManual('');
  };

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {urls.map((u) => (
          <span key={u} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-brand-50 text-brand-700 text-xs" title={u}>
            {pathOf(u)}
            {!disabled && (
              <button type="button" aria-label={`Remove ${u}`} onClick={() => toggle(u)} className="px-1 rounded-full hover:bg-brand-100">×</button>
            )}
          </span>
        ))}
        {!urls.length && <span className="text-xs text-amber-700">No pages chosen yet — tick at least one below.</span>}
      </div>
      {!disabled && (
        <>
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-surface-400" />
            <input className="input pl-8 py-1.5 text-xs" placeholder={`Search ${website.domain} pages`} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="max-h-44 overflow-y-auto border border-surface-200 rounded-lg divide-y divide-surface-100">
            {isFetching && !known.length ? (
              <div className="p-3 text-xs text-surface-400">Loading pages…</div>
            ) : shown.length ? (
              shown.map((p) => (
                <label key={p.url} className="flex items-center gap-2 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-surface-50">
                  <input type="checkbox" checked={chosen.has(p.url)} onChange={() => toggle(p.url)} />
                  <span className="flex-1 truncate" title={p.url}>{pathOf(p.url)}</span>
                  <span className="text-surface-400">{p.clicks.toLocaleString()} clicks</span>
                </label>
              ))
            ) : (
              <div className="p-3 text-xs text-surface-400">No pages found{q ? ' for that search' : ' (Search Console data appears once synced)'}. You can paste addresses below.</div>
            )}
          </div>
          <div className="flex gap-2">
            <input
              className="input py-1.5 text-xs flex-1"
              placeholder="Or paste full page addresses (https://…), separated by spaces or commas"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addManual())}
            />
            <button type="button" className="btn-secondary btn-sm" onClick={addManual}>Add</button>
          </div>
        </>
      )}
    </div>
  );
}

export default function WebsitePagesPicker({ workspaceId, clients, clientIds, value, onChange, disabled }) {
  const websites = clients.filter((c) => clientIds.includes(c.id)).flatMap((c) => (c.websiteList || []).map((w) => ({ ...w, clientName: c.name })));
  if (!websites.length) return null;

  const setFor = (websiteId, urls) => {
    const next = { ...value };
    if (urls === null) delete next[websiteId];
    else next[websiteId] = urls;
    onChange(next);
  };

  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-semibold text-surface-900">Website pages</div>
        <p className="text-xs text-surface-500">
          Choose "Only these pages" to limit a website to specific pages: they then see only those pages' numbers (in the Content tracker and its Selected pages section) and no site-wide totals for it.
        </p>
      </div>
      {websites.map((w) => {
        const limited = Array.isArray(value[w.id]);
        return (
          <div key={w.id} className="p-3 border border-surface-200 rounded-lg">
            <div className="flex flex-wrap items-center gap-3">
              <Globe className="w-4 h-4 text-surface-400" />
              <div className="flex-1 min-w-[160px]">
                <div className="text-sm text-surface-800">{w.name}</div>
                <div className="text-2xs text-surface-400">{w.clientName} · {w.domain}</div>
              </div>
              <div className="inline-flex rounded-lg border border-surface-200 overflow-hidden text-xs">
                <button type="button" disabled={disabled} onClick={() => setFor(w.id, null)} className={`px-2.5 py-1 ${!limited ? 'bg-brand-600 text-white' : 'bg-white text-surface-600 hover:bg-surface-50'}`}>
                  All pages
                </button>
                <button type="button" disabled={disabled} onClick={() => setFor(w.id, value[w.id] || [])} className={`px-2.5 py-1 border-l border-surface-200 ${limited ? 'bg-brand-600 text-white' : 'bg-white text-surface-600 hover:bg-surface-50'}`}>
                  Only these pages
                </button>
              </div>
            </div>
            {limited && <PageChooser workspaceId={workspaceId} website={w} urls={value[w.id]} onChange={(urls) => setFor(w.id, urls)} disabled={disabled} />}
          </div>
        );
      })}
    </div>
  );
}
