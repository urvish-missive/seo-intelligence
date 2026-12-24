// frontend/src/pages/aiSearch/AiSearchPage.jsx
// AI Search: which websites and pages gained or lost this month in Google and AI search.

import React, { useState } from 'react';
import { useSelector } from 'react-redux';
import { AlertTriangle, ArrowDown, ArrowUp, Loader2, PenLine, Search, Sparkles, Trophy } from 'lucide-react';
import { selectActiveWorkspace } from '../../features/auth/authSlice.js';
import { selectActiveClientId } from '../../features/clients/clientFilterSlice.js';
import { useGetAiSearchLiveQuery, useGetAiSearchQuery, useSaveAiSearchNoteMutation, useWriteAiSearchSummaryMutation } from '../../features/aiSearch/aiSearchApi.js';
import EmptyState from '../../components/common/EmptyState.jsx';

const TOP = 25;
const SMALL = 20; // below this, a percentage says nothing
const METRICS = [
  { key: 'clicks', label: 'Google clicks' },
  { key: 'aiImpressions', label: 'Google AI views' },
  { key: 'aiClicks', label: 'Google AI clicks' },
  { key: 'chatgpt', label: 'ChatGPT visits', live: true },
  { key: 'aiVisits', label: 'All AI visits', live: true },
];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const day = (d) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}`;
const num = (v) => Number(v).toLocaleString('en-US');
const errorText = (e) => e?.data?.error?.message || e?.data?.message || 'Something went wrong. Please try again.';
const gain = (m) => (m?.comparable ? m.cur - m.prev : null);
const shortUrl = (url) => {
  try {
    const u = new URL(url);
    return u.host.replace(/^www\./, '') + u.pathname + u.search;
  } catch {
    return url;
  }
};

function Change({ m }) {
  const d = gain(m);
  if (d === null) return <span className="text-xs text-surface-400">{m?.until ? `Data to ${day(m.until)}` : '—'}</span>;
  if (d === 0) return <span className="text-xs text-surface-500">No change</span>;
  const Icon = d > 0 ? ArrowUp : ArrowDown;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium whitespace-nowrap ${d > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
      <Icon className="w-3 h-3" aria-label={d > 0 ? 'up' : 'down'} />
      {num(Math.abs(d))}
      {m.prev >= SMALL && <span className="font-normal">({Math.abs((d / m.prev) * 100).toFixed(0)}%)</span>}
    </span>
  );
}

function Waiting() {
  return <Loader2 className="w-3.5 h-3.5 animate-spin text-surface-400 inline" aria-label="Loading" />;
}

function Card({ title, sub, children, className = '' }) {
  return (
    <section className={`card p-4 min-w-0 ${className}`}>
      <h2 className="text-sm font-semibold text-surface-900">{title}</h2>
      {sub && <p className="text-xs text-surface-500 mt-0.5">{sub}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** Items that gained or lost most: { id, name, sub, m, href }. */
function Movers({ title, items, sign, empty }) {
  const rows = items.filter((x) => (gain(x.m) || 0) * sign > 0).sort((a, b) => (gain(b.m) - gain(a.m)) * sign).slice(0, TOP);
  return (
    <Card title={title}>
      {!rows.length ? <p className="text-sm text-surface-500">{empty}</p> : (
        <ol className="divide-y divide-surface-100 max-h-96 overflow-y-auto">
          {rows.map((x, i) => (
            <li key={x.id} className="py-2 flex items-center gap-3">
              <span className="w-5 text-xs text-surface-400 tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1">
                {x.href ? <a href={x.href} target="_blank" rel="noreferrer" title={x.href} className="block truncate text-sm text-surface-900 hover:underline">{x.name}</a> : <span className="block truncate text-sm font-medium text-surface-900">{x.name}</span>}
                <span className="block text-xs text-surface-500">{num(x.m.prev)} → {num(x.m.cur)}</span>
              </span>
              <Change m={x.m} />
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function Bullets({ title, items, tone }) {
  if (!items?.length) return null;
  return (
    <div>
      <h3 className={`text-xs font-semibold ${tone}`}>{title}</h3>
      <ul className="mt-1 list-disc pl-4 space-y-1 text-sm text-surface-700">{items.map((t) => <li key={t}>{t}</li>)}</ul>
    </div>
  );
}

function Note({ workspaceId, month, note }) {
  const [text, setText] = useState(null);
  const [save, { isLoading, error }] = useSaveAiSearchNoteMutation();
  const submit = async () => {
    if (!(await save({ workspaceId, month, note: text })).error) setText(null);
  };
  if (text === null) {
    return (
      <div className="border-t border-surface-100 pt-3">
        {note && <><h3 className="text-xs font-semibold text-surface-900">Our comment</h3><p className="text-sm text-surface-700 whitespace-pre-line mt-1">{note}</p></>}
        <button type="button" className={`btn-ghost btn-sm ${note ? 'mt-1' : ''}`} onClick={() => setText(note)}><PenLine className="w-4 h-4" /> {note ? 'Edit comment' : 'Add your comment'}</button>
      </div>
    );
  }
  return (
    <div className="border-t border-surface-100 pt-3 space-y-2">
      <textarea className="input text-sm" rows={4} maxLength={5000} autoFocus aria-label="Your comment" placeholder="Your view on this month. Only Super Admins see it." value={text} onChange={(e) => setText(e.target.value)} />
      {error && <p className="text-xs text-rose-700">{errorText(error)}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-primary btn-sm" disabled={isLoading || text === note} onClick={submit}>Save comment</button>
        <button type="button" className="btn-secondary btn-sm" onClick={() => setText(null)}>Cancel</button>
      </div>
    </div>
  );
}

function WhatChanged({ workspaceId, view, live, loading, failed }) {
  const [write, { isLoading, error }] = useWriteAiSearchSummaryMutation();
  const s = live?.written || live?.changes;
  return (
    <section className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-surface-900">What changed in {monthName(view.month)}</h2>
        {view.canWrite && live && (
          <button type="button" className="btn-secondary btn-sm" disabled={isLoading} onClick={() => write({ workspaceId, month: view.month })}>
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} {live.written ? 'Write again' : 'Write summary with AI'}
          </button>
        )}
      </div>
      {error && <p className="text-sm text-rose-700">{errorText(error)}</p>}
      {loading && <p className="text-sm text-surface-500 flex items-center gap-2"><Waiting /> Asking Google for visits and pages. This can take up to a minute.</p>}
      {failed}
      {s && (
        <>
          {s.headline && <p className="text-sm font-medium text-surface-900">{s.headline}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <Bullets title="Up" items={s.wins} tone="text-emerald-700" />
            <Bullets title="Down or to watch" items={s.watch} tone="text-rose-700" />
          </div>
          <Bullets title="Next steps" items={s.actions} tone="text-brand-700" />
          {!live.written && !s.wins.length && !s.watch.length && <p className="text-sm text-surface-500">{s.compared ? 'No clear changes: nothing moved by 10% or more.' : 'Not enough data yet to compare with the month before.'}</p>}
          {live.written && <p className="text-xs text-surface-400">Written by AI from data up to {day(live.written.dataTo)}. Covers all clients.</p>}
        </>
      )}
      {view.all && live && <Note key={view.month} workspaceId={workspaceId} month={view.month} note={live.note} />}
    </section>
  );
}

export default function AiSearchPage() {
  const workspaceId = useSelector(selectActiveWorkspace)?.id;
  const clientId = useSelector(selectActiveClientId);
  const [month, setMonth] = useState('');
  const [metricKey, setMetricKey] = useState('aiImpressions');
  const [search, setSearch] = useState('');
  const q = useGetAiSearchQuery({ workspaceId, month }, { skip: !workspaceId });
  const l = useGetAiSearchLiveQuery({ workspaceId, month }, { skip: !workspaceId });
  const view = q.currentData?.data;
  const live = l.currentData?.data;
  const metric = METRICS.find((m) => m.key === metricKey);

  const columns = [metric, ...METRICS.filter((m) => m !== metric)]; // the chosen one first, so it is never off screen

  const term = search.trim().toLowerCase();
  const matches = (...texts) => !term || texts.some((t) => String(t).toLowerCase().includes(term));
  const mine = (view?.websites || []).filter((w) => !clientId || w.clientId === clientId).map((w) => ({ ...w, metrics: { ...w.metrics, ...live?.visits[w.id] } }));
  const sites = mine.filter((w) => matches(w.name, w.domain, w.clientName));
  const ranked = [...sites].sort((a, b) => (b.metrics[metricKey]?.cur ?? -1) - (a.metrics[metricKey]?.cur ?? -1));
  const movers = sites.map((w) => ({ id: w.id, name: w.domain, m: w.metrics[metricKey] }));
  const siteOf = new Map(mine.map((w) => [w.id, w]));
  const pages = (live?.pages || [])
    .filter((p) => siteOf.has(p.websiteId) && matches(p.page, siteOf.get(p.websiteId).name, siteOf.get(p.websiteId).clientName))
    .map((p) => ({ ...p, id: `${p.websiteId}|${p.page}`, name: shortUrl(p.page), href: p.page, m: { cur: p.cur, prev: p.prev, comparable: p.prev !== null } }));
  const topPages = pages.filter((p) => p.cur).sort((a, b) => b.cur - a.cur).slice(0, TOP);
  const waiting = l.isFetching && !live;
  const noMoves = metric.live && waiting ? 'Loading…' : 'None, or not enough data to compare.';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-surface-900 flex items-center gap-2"><Trophy className="w-5 h-5 text-brand-600" /> AI Search</h1>
          <p className="text-sm text-surface-500 mt-1">Which clients gained or lost in Google, Google's AI answers and ChatGPT, month by month.</p>
        </div>
        <select className="input w-full sm:w-56" aria-label="Month" value={view?.month || month} onChange={(e) => setMonth(e.target.value)} disabled={!view}>
          {(view?.months || [month]).map((m) => <option key={m} value={m}>{m && monthName(m)}</option>)}
        </select>
      </div>

      {q.error && <p role="alert" className="text-sm text-rose-700">{errorText(q.error)}</p>}
      {q.isFetching && !view && <p className="text-sm text-surface-500 flex items-center gap-2"><Waiting /> Loading…</p>}
      {view && !mine.length && <EmptyState icon={Trophy} title="No websites" description="There are no websites to compare for this client." />}

      {view && mine.length > 0 && (
        <>
          <p className="text-xs text-surface-500">
            {day(view.start)} to {day(view.end)}, compared with {day(view.prevStart)} to {day(view.prevEnd)}.{!view.complete && ' This month is still running.'}
          </p>
          <WhatChanged
            workspaceId={workspaceId}
            view={view}
            live={live}
            loading={waiting}
            failed={!waiting && l.error && (
              <p role="alert" className="text-sm text-rose-700">{errorText(l.error)} <button type="button" className="underline" onClick={l.refetch}>Try again</button></p>
            )}
          />
          {live?.problems.length > 0 && (
            <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex gap-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <span>{live.problems.map((p) => <span key={p.domain + p.what} className="block">{p.domain}: {p.what} could not be loaded. {p.message}</span>)}<button type="button" className="underline mt-1" disabled={l.isFetching} onClick={l.refetch}>Try again</button></span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex max-w-full flex-wrap rounded-lg bg-surface-100 p-0.5" role="group" aria-label="Rank by">
              {METRICS.map((m) => (
                <button key={m.key} type="button" aria-pressed={m.key === metricKey} onClick={() => setMetricKey(m.key)} className={`px-3 py-1.5 text-xs font-medium rounded-md ${m.key === metricKey ? 'bg-brand-600 text-white shadow-sm' : 'text-surface-500 hover:text-surface-800'}`}>{m.label}</button>
              ))}
            </div>
            <label className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-surface-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input className="input pl-9" type="search" placeholder="Search client, website or page" aria-label="Search client, website or page" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
          </div>

          <Card title={`Top websites by ${metric.label}`} sub={ranked.length > TOP ? `Top ${TOP} of ${ranked.length}. Search to find the others.` : undefined}>
            <div className="overflow-x-auto">
              <table key={metricKey} className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-surface-500 border-b border-surface-200">
                    <th className="py-2 pr-3 font-medium">#</th>
                    <th className="py-2 pr-3 font-medium">Website</th>
                    {columns.map((m) => <th key={m.key} className={`py-2 px-2 font-medium text-right whitespace-nowrap ${m.key === metricKey ? 'text-brand-700' : ''}`}>{m.label}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100">
                  {ranked.slice(0, TOP).map((w, i) => (
                    <tr key={w.id}>
                      <td className="py-2.5 pr-3 text-surface-400 tabular-nums">{i + 1}</td>
                      <td className="py-2.5 pr-3"><span className="block font-medium text-surface-900">{w.domain}</span><span className="block text-xs text-surface-500">{w.clientName}</span></td>
                      {columns.map((m) => {
                        const v = w.metrics[m.key];
                        return (
                          <td key={m.key} data-sort-value={v?.cur ?? ''} className={`py-2.5 px-2 text-right tabular-nums ${m.key === metricKey ? 'bg-brand-50' : ''}`}>
                            {m.live && waiting ? <Waiting /> : v?.cur == null ? <span className="text-xs text-surface-400">No data</span> : <><span className="block text-surface-900">{num(v.cur)}</span><Change m={v} /></>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!ranked.length && <p className="py-3 text-sm text-surface-500">No website matches your search.</p>}
            </div>
          </Card>
          <div className="grid gap-5 lg:grid-cols-2">
            <Movers title={`Biggest gains: ${metric.label}`} items={movers} sign={1} empty={noMoves} />
            <Movers title={`Biggest drops: ${metric.label}`} items={movers} sign={-1} empty={noMoves} />
          </div>

          <Card title="Top pages in Google AI answers" sub="Pages shown most often in AI Overviews and AI Mode.">
            {waiting && <p className="text-sm text-surface-500 flex items-center gap-2"><Waiting /> Loading pages…</p>}
            {live && !topPages.length && <p className="text-sm text-surface-500">No pages found.</p>}
            {topPages.length > 0 && (
              <div className="overflow-x-auto max-h-[32rem] overflow-y-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-surface-500 border-b border-surface-200">
                      <th className="py-2 pr-3 font-medium">#</th>
                      <th className="py-2 pr-3 font-medium">Page</th>
                      <th className="py-2 px-3 font-medium text-right">Views</th>
                      <th className="py-2 px-3 font-medium text-right">Change</th>
                      <th className="py-2 pl-3 font-medium text-right">Clicks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-100">
                    {topPages.map((p, i) => (
                      <tr key={p.id}>
                        <td className="py-2 pr-3 text-surface-400 tabular-nums">{i + 1}</td>
                        <td className="py-2 pr-3 max-w-[14rem] sm:max-w-md"><a href={p.href} target="_blank" rel="noreferrer" title={p.href} className="block truncate text-surface-900 hover:underline">{p.name}</a></td>
                        <td className="py-2 px-3 text-right tabular-nums">{num(p.cur)}</td>
                        <td className="py-2 px-3 text-right" data-sort-value={gain(p.m) ?? ''}><Change m={p.m} /></td>
                        <td className="py-2 pl-3 text-right tabular-nums">{num(p.clicks)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <div className="grid gap-5 lg:grid-cols-2">
            <Movers title="Page winners in Google AI answers" items={pages} sign={1} empty={waiting ? 'Loading…' : 'None, or not enough data to compare.'} />
            <Movers title="Page drops in Google AI answers" items={pages} sign={-1} empty={waiting ? 'Loading…' : 'None, or not enough data to compare.'} />
          </div>

          <details className="card p-4">
            <summary className="text-sm font-semibold text-surface-900 cursor-pointer">How these numbers are calculated</summary>
            <ul className="mt-3 list-disc pl-4 space-y-1.5 text-sm text-surface-700">
              <li><strong>Google clicks:</strong> all clicks from Google Search, from Search Console.</li>
              <li><strong>Google AI views and clicks:</strong> how often a website was shown in, and clicked from, Google's AI answers (AI Overviews and AI Mode together; Google does not split them). From Search Console, starting 18 May 2026. AI clicks are part of Google clicks.</li>
              <li><strong>ChatGPT and all AI visits:</strong> sessions in GA4 that came from ChatGPT, or from any AI tool such as Gemini, Perplexity, Claude and Copilot. This counts visits, not how often ChatGPT mentions a website. Visits where the AI tool does not say where they came from are missing.</li>
              <li><strong>Change:</strong> compared with the month before. A month still running is compared with the same days of the month before. Percentages are hidden when the earlier number is below {SMALL}, and nothing is compared when days are missing.</li>
              <li><strong>Gains and drops:</strong> sorted by the size of the change, not the percentage.</li>
              <li><strong>Pages:</strong> Google counts pages apart, so they can add up to more than the website's total. Up to 200 pages per website are loaded: the most shown and the most changed.</li>
              <li><strong>Timing:</strong> the last 3 days are left out because Google's numbers for them are not final. Visits and pages are refreshed at most once an hour.</li>
            </ul>
          </details>
        </>
      )}
    </div>
  );
}
