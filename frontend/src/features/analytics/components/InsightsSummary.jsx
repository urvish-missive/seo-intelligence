// frontend/src/features/analytics/components/InsightsSummary.jsx
// Summary at the top of Insights, laid out to be read in a few seconds:
//   1. key numbers as tiles
//   2. one-line headline
//   3. "Going well" / "Needs attention" side by side, then numbered next steps
// Each point has a small "data" toggle that shows the exact facts behind it.
// The data-based version shows straight away; the AI version replaces it when
// the local model finishes. Sentences the fact check removed are listed.

import React, { useState } from 'react';
import {
  Sparkles,
  Loader2,
  RefreshCw,
  AlertTriangle,
  ShieldCheck,
  ChevronDown,
  Info,
  TrendingUp,
  TrendingDown,
  CheckCircle2,
  Users,
  Bot,
  Search,
  FileWarning,
  Database,
  XCircle,
} from 'lucide-react';
import { useGetInsightsSummaryQuery } from '../analyticsApi.js';

const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (d) => (d ? `${Number(d.slice(8))} ${M[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : '');
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());

/** "Organic Search is growing: about 286…" → lead "Organic Search is growing", rest "about 286…" */
function splitLead(text) {
  const i = text.indexOf(': ');
  if (i > 0 && i < 60) return [text.slice(0, i), text.slice(i + 2)];
  return [null, text];
}

// ─── Key numbers ────────────────────────────────────────────────────────────

function Tile({ icon: Icon, label, value, sub, tone = 'default' }) {
  const toneCls = { default: 'text-surface-900', good: 'text-emerald-600', bad: 'text-rose-600' }[tone];
  return (
    <div className="rounded-xl border border-surface-200 bg-white p-3.5">
      <p className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-surface-400">
        <Icon className="w-3.5 h-3.5" />
        {label}
      </p>
      <p className={`text-xl font-semibold mt-1 tabular-nums ${toneCls}`}>{value}</p>
      {sub && <p className="text-xs text-surface-500 mt-0.5 truncate">{sub}</p>}
    </div>
  );
}

function KeyNumbers({ stats }) {
  if (!stats) return null;
  const org = stats.organic;
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Tile
        icon={Users}
        label="Users"
        value={num(stats.users)}
        sub={stats.users !== undefined ? `${num(stats.newUsers)} new · ${num(stats.returningUsers)} returning (${stats.returningShare}%)` : 'GA4 not available'}
      />
      <Tile
        icon={Search}
        label="Organic search"
        value={org ? num(org.sessions) : '—'}
        sub={org ? (org.change3m === null ? 'sessions in this period' : `${org.change3m > 0 ? '+' : ''}${org.change3m}% last 3 months vs the 3 before`) : 'No organic sessions'}
        tone={org?.change3m > 0 ? 'good' : org?.change3m < 0 ? 'bad' : 'default'}
      />
      <Tile
        icon={Bot}
        label="Visits from AI tools"
        value={num(stats.ai?.sessions)}
        sub={stats.ai ? `${stats.ai.share}% of all sessions` : 'GA4 not available'}
      />
      <Tile
        icon={FileWarning}
        label="Pages to fix"
        value={num(stats.pagesToFix)}
        sub={stats.pagesToFix ? 'see "What to do next"' : 'none flagged'}
        tone={stats.pagesToFix ? 'bad' : 'good'}
      />
    </div>
  );
}

// ─── One point with its "data" toggle ───────────────────────────────────────

export function Point({ item, facts, marker }) {
  const [open, setOpen] = useState(false);
  const [lead, rest] = splitLead(item.text);
  const used = item.facts.map((id) => facts.find((f) => f.id === id)).filter(Boolean);
  return (
    <li className="flex gap-3">
      {marker}
      <div className="min-w-0 flex-1">
        <p className="text-sm text-surface-800 leading-relaxed">
          {lead && <span className="font-semibold text-surface-900">{lead}: </span>}
          {rest}{' '}
          {used.length > 0 && (
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              className="inline-flex items-center gap-0.5 align-baseline text-2xs font-medium text-surface-400 hover:text-brand-600"
              title="Show the data this is based on"
            >
              <Database className="w-3 h-3" />
              data
              <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
          )}
        </p>
        {open && (
          <div className="mt-1.5 rounded-lg bg-surface-50 border border-surface-100 px-3 py-2 space-y-1">
            {used.map((f) => (
              <p key={f.id} className="text-xs text-surface-600">
                <span className="text-surface-400">{f.area} · </span>
                {f.text}
              </p>
            ))}
          </div>
        )}
      </div>
    </li>
  );
}

export function Panel({ title, icon: Icon, accent, children, count }) {
  const [border, iconColor] = {
    good: ['border-l-emerald-500', 'text-emerald-600'],
    warn: ['border-l-amber-500', 'text-amber-600'],
    info: ['border-l-brand-500', 'text-brand-600'],
  }[accent];
  return (
    <div className={`rounded-xl border border-surface-200 border-l-4 bg-white p-4 ${border}`}>
      <h3 className="flex items-center gap-2 text-sm font-semibold text-surface-900 mb-3">
        <Icon className={`w-4 h-4 ${iconColor}`} />
        {title}
        {count > 0 && <span className="text-2xs font-medium text-surface-400">{count}</span>}
      </h3>
      {children}
    </div>
  );
}

export const dot = (cls) => <span className={`mt-2 w-1.5 h-1.5 rounded-full flex-shrink-0 ${cls}`} />;

// ─── Section ────────────────────────────────────────────────────────────────

export default function InsightsSummary({ args }) {
  const [refreshKey, setRefreshKey] = useState(0);
  const [showFacts, setShowFacts] = useState(false);
  const [showRemoved, setShowRemoved] = useState(false);
  const skip = { skip: !args.websiteId };
  const base = { workspaceId: args.workspaceId, websiteId: args.websiteId, startDate: args.startDate, endDate: args.endDate };

  // Fast: data-based summary. Slow: AI-written, fact-checked summary.
  const factsQ = useGetInsightsSummaryQuery({ ...base, ai: '0' }, skip);
  const aiQ = useGetInsightsSummaryQuery({ ...base, refresh: refreshKey ? '1' : undefined, nonce: refreshKey || undefined }, skip);

  const aiReady = aiQ.data?.data && !aiQ.isFetching;
  const d = aiReady ? aiQ.data.data : factsQ.data?.data;
  const writing = aiQ.isFetching;
  const isAi = d?.mode === 'ai';
  const aiFailed = (aiReady && !isAi) || (aiQ.error && !aiQ.isFetching);
  const aiFailReason = d?.aiError || aiQ.error?.data?.error?.message || aiQ.error?.data?.message || null;
  const s = d?.summary;

  return (
    <section id="insights-summary" className="card p-5 scroll-mt-20">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-semibold text-surface-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-brand-600" />
            Summary
          </h2>
          <p className="text-xs text-surface-500 mt-0.5">
            {d ? `${day(d.startDate)} – ${day(d.endDate)} · ` : ''}from GA4, Search Console and Clarity data only
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {writing ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-brand-700 bg-brand-50 border border-brand-200 rounded-full px-2.5 py-1">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              AI is writing… about 1–3 min
            </span>
          ) : isAi ? (
            <span
              className="inline-flex items-center gap-1.5 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-1"
              title={`Written by ${d.model} on this computer. Every sentence was checked against the data.`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              AI summary · fact-checked
            </span>
          ) : d ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-surface-600 bg-surface-100 border border-surface-200 rounded-full px-2.5 py-1">
              <Database className="w-3.5 h-3.5" />
              Straight from the data
            </span>
          ) : null}
          <button
            type="button"
            className="btn-secondary btn-sm"
            disabled={writing || !args.websiteId}
            onClick={() => setRefreshKey((k) => k + 1)}
            title="Fetch the latest data and write the summary again"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${writing ? 'animate-spin' : ''}`} />
            Rewrite
          </button>
        </div>
      </div>

      {!d ? (
        factsQ.error ? (
          <div className="flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-100 text-sm text-rose-700 p-5">
            <AlertTriangle className="w-4 h-4" />
            {factsQ.error?.data?.error?.message || factsQ.error?.data?.message || 'Could not load the data for the summary.'}
          </div>
        ) : (
          <div className="h-40 flex items-center justify-center gap-2.5 rounded-xl bg-surface-50 text-sm text-surface-500">
            <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
            Collecting the data…
          </div>
        )
      ) : !d.facts.length ? (
        <p className="text-sm text-surface-500">No data for this period yet. Connect and sync GA4 or Search Console first.</p>
      ) : (
        <div className="space-y-4">
          <KeyNumbers stats={d.stats} />

          {s?.headline && (
            <div className="rounded-xl bg-brand-50 border border-brand-100 px-4 py-3">
              <p className="text-2xs font-semibold uppercase tracking-wider text-brand-600 mb-1">In short</p>
              <p className="text-[15px] leading-relaxed text-surface-900">{s.headline.text}</p>
            </div>
          )}

          {aiFailed && (
            <p className="flex gap-1.5 text-xs text-amber-800">
              <Info className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-amber-600" />
              The AI version isn&apos;t available{aiFailReason ? ` (${aiFailReason})` : ''}, so this summary is built straight from the data.
            </p>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <Panel title="Going well" icon={TrendingUp} accent="good" count={s?.highlights?.length}>
              {s?.highlights?.length ? (
                <ul className="space-y-2.5">
                  {s.highlights.map((it, i) => (
                    <Point key={i} item={it} facts={d.facts} marker={dot('bg-emerald-500')} />
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-surface-500">Nothing stands out as good news in this period.</p>
              )}
            </Panel>
            <Panel title="Needs attention" icon={TrendingDown} accent="warn" count={s?.concerns?.length}>
              {s?.concerns?.length ? (
                <ul className="space-y-2.5">
                  {s.concerns.map((it, i) => (
                    <Point key={i} item={it} facts={d.facts} marker={dot('bg-amber-500')} />
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-surface-500">No problems found in the data.</p>
              )}
            </Panel>
          </div>

          <Panel title="What to do next" icon={CheckCircle2} accent="info" count={s?.actions?.length}>
            {s?.actions?.length ? (
              <ol className="space-y-2.5">
                {s.actions.map((it, i) => (
                  <Point
                    key={i}
                    item={it}
                    facts={d.facts}
                    marker={
                      <span className="mt-0.5 w-5 h-5 rounded-full bg-brand-600 text-white text-2xs font-semibold flex items-center justify-center flex-shrink-0">
                        {i + 1}
                      </span>
                    }
                  />
                ))}
              </ol>
            ) : (
              <p className="text-sm text-surface-500">No specific actions from this data.</p>
            )}
          </Panel>

          {d.missing?.length > 0 && (
            <p className="text-xs text-amber-700">Not included, because this data could not be loaded: {d.missing.join(', ')}.</p>
          )}

          {/* Transparency footer */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-surface-100 pt-3 text-xs">
            <button type="button" className="inline-flex items-center gap-1 text-surface-500 hover:text-surface-800" onClick={() => setShowFacts((v) => !v)}>
              <Database className="w-3.5 h-3.5" />
              All {d.facts.length} data points used
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showFacts ? 'rotate-180' : ''}`} />
            </button>
            {d.check?.removed?.length > 0 && (
              <button type="button" className="inline-flex items-center gap-1 text-surface-500 hover:text-surface-800" onClick={() => setShowRemoved((v) => !v)}>
                <XCircle className="w-3.5 h-3.5" />
                {d.check.removed.length} AI sentence{d.check.removed.length === 1 ? '' : 's'} removed by the fact check
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showRemoved ? 'rotate-180' : ''}`} />
              </button>
            )}
            <span className="ml-auto text-2xs text-surface-400">
              {isAi ? `Written by ${d.model}` : 'Built from the data'} at {clock(d.generatedAt)}
            </span>
          </div>

          {showFacts && (
            <div className="rounded-xl border border-surface-200 divide-y divide-surface-100 max-h-80 overflow-y-auto">
              {d.facts.map((f) => (
                <div key={f.id} className="flex gap-3 px-3 py-2 text-xs">
                  <span className="w-28 flex-shrink-0 text-surface-400">{f.area}</span>
                  <span className="text-surface-700">{f.text}</span>
                </div>
              ))}
            </div>
          )}

          {showRemoved && d.check?.removed?.length > 0 && (
            <div className="rounded-xl border border-surface-200 divide-y divide-surface-100">
              {d.check.removed.map((r, i) => (
                <div key={i} className="px-3 py-2 text-xs">
                  <p className="text-surface-500 line-through">{r.text}</p>
                  <p className="text-2xs text-amber-700 mt-0.5">Why: {r.reason}.</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
