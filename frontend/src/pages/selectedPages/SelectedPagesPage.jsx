// frontend/src/pages/selectedPages/SelectedPagesPage.jsx
// Numbers for chosen pages of one website only: Search Console (clicks, impressions,
// CTR, position) and GA4 (sessions, users, conversions), with the change against the
// previous period, a daily trend and a row per page.
// Members limited to specific pages see exactly their pages here.

import React, { useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { CheckSquare, FileSearch, Loader2, Search, Square, X } from 'lucide-react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { selectActiveWorkspace } from '../../features/auth/authSlice.js';
import { useClientWebsites } from '../../features/clients/clientFilterSlice.js';
import DateRangeSelector, { getInitialDateRange } from '../../features/analytics/components/DateRangeSelector.jsx';
import { useGetPageChoicesQuery, useGetSelectedPagesReportQuery } from '../../features/selectedPages/selectedPagesApi.js';

const STORAGE_KEY = 'missive.selectedPages';
const MAX = 50;
const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('en-IN'));
const pathOf = (u) => {
  try {
    const x = new URL(u);
    return x.pathname + (x.search || '');
  } catch {
    return u;
  }
};
const loadSaved = () => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
};

function Change({ cur, prev, lowerIsBetter = false, suffix = '%' }) {
  if (cur === null || prev === null || cur === undefined || prev === undefined || prev === 0) return <span className="text-surface-300">—</span>;
  const ch = suffix === 'pts' ? cur - prev : ((cur - prev) / Math.abs(prev)) * 100;
  if (Math.abs(ch) < 0.05) return <span className="text-surface-400">0</span>;
  const good = lowerIsBetter ? ch < 0 : ch > 0;
  return (
    <span className={good ? 'text-emerald-600' : 'text-rose-600'}>
      {ch > 0 ? '▲' : '▼'} {Math.abs(ch).toFixed(1)}
      {suffix === 'pts' ? '' : '%'}
    </span>
  );
}

function Kpi({ label, value, cur, prev, lowerIsBetter, suffix }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-surface-500">{label}</div>
      <div className="text-xl font-semibold text-surface-900 mt-1">{value}</div>
      <div className="text-xs mt-1">
        <Change cur={cur} prev={prev} lowerIsBetter={lowerIsBetter} suffix={suffix} /> <span className="text-surface-400">vs previous</span>
      </div>
    </div>
  );
}

function PagePicker({ choices, limited, selected, onChange, loading, search, setSearch }) {
  const chosen = new Set(selected);
  const toggle = (u) => onChange(chosen.has(u) ? selected.filter((x) => x !== u) : selected.length >= MAX ? selected : [...selected, u]);
  const [manual, setManual] = useState('');
  const addManual = () => {
    const add = manual.split(/[\s,]+/).map((x) => x.trim()).filter((x) => /^https?:\/\/\S+$/i.test(x) && !chosen.has(x));
    if (add.length) onChange([...selected, ...add].slice(0, MAX));
    setManual('');
  };
  return (
    <div className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-surface-900">Pages ({selected.length}{limited ? '' : `/${MAX}`})</div>
          <div className="text-xs text-surface-500">
            {limited ? 'These are the pages you have access to. Untick any to leave them out.' : 'Tick the pages to include. Your choice is remembered for this website.'}
          </div>
        </div>
        <div className="flex gap-2 text-xs">
          <button type="button" className="text-brand-600 hover:underline" onClick={() => onChange(choices.slice(0, MAX).map((p) => p.url))}>
            {limited ? 'All my pages' : 'Top 10'}
          </button>
          {!limited && (
            <button type="button" className="text-brand-600 hover:underline" onClick={() => onChange(choices.slice(0, 10).map((p) => p.url))}>
              Reset to top 10
            </button>
          )}
          <button type="button" className="text-surface-500 hover:underline" onClick={() => onChange([])}>
            Clear
          </button>
        </div>
      </div>
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((u) => (
            <span key={u} title={u} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-brand-50 text-brand-700 text-xs max-w-full">
              <span className="truncate max-w-[260px]">{pathOf(u)}</span>
              <button type="button" aria-label={`Remove ${u}`} onClick={() => toggle(u)} className="p-0.5 rounded-full hover:bg-brand-100">
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      {!limited && (
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-surface-400" />
          <input className="input pl-9" placeholder="Search pages (e.g. /blog/)" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      )}
      <div className="max-h-56 overflow-y-auto border border-surface-200 rounded-lg divide-y divide-surface-100">
        {loading && !choices.length ? (
          <div className="p-3 text-xs text-surface-400">Loading pages…</div>
        ) : choices.length ? (
          choices.map((p) => (
            <button key={p.url} type="button" onClick={() => toggle(p.url)} className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-surface-50">
              {chosen.has(p.url) ? <CheckSquare className="w-4 h-4 text-brand-600 flex-shrink-0" /> : <Square className="w-4 h-4 text-surface-300 flex-shrink-0" />}
              <span className="flex-1 truncate" title={p.url}>{pathOf(p.url)}</span>
              {p.clicks !== null && <span className="text-surface-400 whitespace-nowrap">{num(p.clicks)} clicks · 90 days</span>}
            </button>
          ))
        ) : (
          <div className="p-3 text-xs text-surface-400">No pages found. Search Console pages appear here once the website has synced.</div>
        )}
      </div>
      {!limited && (
        <div className="flex gap-2">
          <input
            className="input text-xs flex-1"
            placeholder="Or paste full page addresses (https://…), separated by spaces or commas"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addManual())}
          />
          <button type="button" className="btn-secondary btn-sm" onClick={addManual}>
            Add
          </button>
        </div>
      )}
    </div>
  );
}

export default function SelectedPagesPage() {
  const workspaceId = useSelector(selectActiveWorkspace)?.id;
  const { websites } = useClientWebsites(workspaceId, { includePageLimited: true });
  const saved = useMemo(loadSaved, []);
  const [websiteId, setWebsiteId] = useState(saved.websiteId || '');
  const [dateRange, setDateRange] = useState(() => getInitialDateRange('last_28_days'));
  const [byWebsite, setByWebsite] = useState(saved.byWebsite || {});
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [metric, setMetric] = useState('clicks');

  useEffect(() => {
    if (websites.length && !websites.some((w) => w.id === websiteId)) setWebsiteId(websites[0].id);
  }, [websites, websiteId]);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify({ websiteId, byWebsite })), [websiteId, byWebsite]);

  const website = websites.find((w) => w.id === websiteId);
  const choicesQ = useGetPageChoicesQuery({ workspaceId, websiteId, search: debounced || undefined }, { skip: !workspaceId || !websiteId });
  const choices = choicesQ.data?.data?.pages || [];
  const limited = Boolean(choicesQ.data?.data?.limited);

  // Start with the member's pages, or the website's top 10, the first time
  const selected = byWebsite[websiteId];
  useEffect(() => {
    if (!websiteId || selected || !choicesQ.data || debounced) return;
    setByWebsite((m) => ({ ...m, [websiteId]: choices.slice(0, limited ? MAX : 10).map((p) => p.url) }));
  }, [websiteId, selected, choicesQ.data, choices, limited, debounced]);
  const urls = selected || [];
  const setUrls = (list) => setByWebsite((m) => ({ ...m, [websiteId]: list }));

  const reportQ = useGetSelectedPagesReportQuery(
    { workspaceId, websiteId, urls, startDate: dateRange.startDate, endDate: dateRange.endDate },
    { skip: !workspaceId || !websiteId || !urls.length }
  );
  const r = reportQ.data?.data;
  const t = r?.totals;
  const p = r?.previousTotals;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-surface-900 flex items-center gap-2">
            <FileSearch className="w-5 h-5 text-brand-600" /> Selected Pages
          </h1>
          <p className="text-sm text-surface-500">Search Console and Google Analytics numbers for only the pages you choose.</p>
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

      <DateRangeSelector value={dateRange} onChange={setDateRange} showCompare={false} />

      {websiteId && (
        <PagePicker choices={choices} limited={limited} selected={urls} onChange={setUrls} loading={choicesQ.isFetching} search={search} setSearch={setSearch} />
      )}

      {!urls.length ? (
        <div className="card p-10 text-center text-sm text-surface-500">Choose one or more pages above to see their numbers.</div>
      ) : reportQ.isError ? (
        <div className="card p-4 text-sm text-rose-700">{reportQ.error?.data?.message || 'Could not load these pages.'}</div>
      ) : !r ? (
        <div className="card p-10 flex justify-center text-surface-400">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
      ) : (
        <>
          <div className="text-xs text-surface-500">
            {r.range.startDate} to {r.range.endDate}, compared with {r.previousRange.startDate} to {r.previousRange.endDate} · {r.pages.length} page{r.pages.length === 1 ? '' : 's'}
            {reportQ.isFetching && <Loader2 className="inline w-3 h-3 ml-2 animate-spin" />}
          </div>
          {!r.hasGsc && !r.hasGa && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              No Search Console or Google Analytics data for these pages in this period. Check that the website is connected and synced, or pick a longer period.
            </div>
          )}
          <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
            <Kpi label="Clicks" value={num(t.clicks)} cur={t.clicks} prev={p.clicks} />
            <Kpi label="Impressions" value={num(t.impressions)} cur={t.impressions} prev={p.impressions} />
            <Kpi label="CTR" value={t.ctr === null ? '—' : `${t.ctr}%`} cur={t.ctr} prev={p.ctr} suffix="pts" />
            <Kpi label="Avg. position" value={t.position ?? '—'} cur={t.position} prev={p.position} lowerIsBetter suffix="pts" />
            <Kpi label="Sessions" value={num(t.sessions)} cur={t.sessions} prev={p.sessions} />
            <Kpi label="Users" value={num(t.users)} cur={t.users} prev={p.users} />
            <Kpi label="Conversions" value={num(t.conversions)} cur={t.conversions} prev={p.conversions} />
          </div>

          <div className="card p-4">
            <div className="flex items-center justify-between mb-2">
              <div className="text-sm font-semibold text-surface-900">Daily trend (selected pages together)</div>
              <div className="inline-flex rounded-lg border border-surface-200 p-0.5 text-xs">
                {[
                  ['clicks', 'Clicks'],
                  ['impressions', 'Impressions'],
                  ['sessions', 'Sessions'],
                ].map(([id, label]) => (
                  <button key={id} type="button" onClick={() => setMetric(id)} className={`px-2.5 py-1 rounded-md ${metric === id ? 'bg-brand-50 text-brand-700 font-semibold' : 'text-surface-500'}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={r.daily} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eef2f7" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d) => d.slice(5)} minTickGap={20} />
                  <YAxis tick={{ fontSize: 11 }} width={50} allowDecimals={false} />
                  <Tooltip formatter={(v) => num(v)} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey={metric} name={metric[0].toUpperCase() + metric.slice(1)} stroke="#2563eb" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="card overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-surface-50 text-xs text-surface-500 uppercase tracking-wide">
                <tr>
                  {['Page', 'Clicks', 'Impressions', 'CTR', 'Position', 'Sessions', 'Users', 'Conversions', 'Engagement'].map((h, i) => (
                    <th key={h} className={`px-3 py-2 font-medium ${i ? 'text-right' : 'text-left'}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100">
                {[...r.pages]
                  .sort((a, b) => b.clicks - a.clicks || b.sessions - a.sessions)
                  .map((row) => (
                    <tr key={row.url} className="hover:bg-surface-50">
                      <td className="px-3 py-2 max-w-[340px]">
                        <a href={row.url} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline truncate block" title={row.url}>
                          {pathOf(row.url)}
                        </a>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {num(row.clicks)} <div className="text-2xs"><Change cur={row.clicks} prev={row.previous.clicks} /></div>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {num(row.impressions)} <div className="text-2xs"><Change cur={row.impressions} prev={row.previous.impressions} /></div>
                      </td>
                      <td className="px-3 py-2 text-right">{row.ctr === null ? '—' : `${row.ctr}%`}</td>
                      <td className="px-3 py-2 text-right">
                        {row.position ?? '—'} <div className="text-2xs"><Change cur={row.position} prev={row.previous.position} lowerIsBetter suffix="pts" /></div>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {num(row.sessions)} <div className="text-2xs"><Change cur={row.sessions} prev={row.previous.sessions} /></div>
                      </td>
                      <td className="px-3 py-2 text-right">{num(row.users)}</td>
                      <td className="px-3 py-2 text-right">{num(row.conversions)}</td>
                      <td className="px-3 py-2 text-right">{row.engagementRate === null ? '—' : `${row.engagementRate}%`}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {website && <div className="text-2xs text-surface-400">Sessions, users and conversions are Google Analytics landing-page numbers for {website.domain}.</div>}
        </>
      )}
    </div>
  );
}
