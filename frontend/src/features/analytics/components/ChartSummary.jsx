// frontend/src/features/analytics/components/ChartSummary.jsx
// AI summary at the top of the Compare Tool, for exactly what is selected:
// website, months, and the one series (Single source) or 2–3 series (Compare).
// The data-based version shows straight away; the AI version (local model,
// fact-checked) replaces it when ready. Waits until the selection settles so
// quick filter changes don't queue up AI work. Can be collapsed.

import React, { useEffect, useState } from 'react';
import { Sparkles, Loader2, RefreshCw, ShieldCheck, ChevronDown, Info, TrendingUp, TrendingDown, CheckCircle2, Database, XCircle, AlertTriangle } from 'lucide-react';
import { useGetChartSummaryQuery } from '../analyticsApi.js';
import { Point, Panel, dot } from './InsightsSummary.jsx';

const OPEN_KEY = 'missive.charts.summaryOpen';
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

function readOpen() {
  try {
    return localStorage.getItem(OPEN_KEY) !== '0';
  } catch {
    return true;
  }
}

/** The value, once it has stopped changing for `ms`. */
function useSettled(value, ms) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/**
 * @param {object} props
 * @param {string} props.workspaceId
 * @param {string} props.websiteId
 * @param {string} props.startDate
 * @param {string} props.endDate
 * @param {object[]} props.series  [{ source, metric, segment, segmentValue, traffic }]
 * @param {boolean} props.ready    false while the chart has no data to summarise
 */
export default function ChartSummary({ workspaceId, websiteId, startDate, endDate, series, ready }) {
  const [open, setOpen] = useState(readOpen);
  const [refreshKey, setRefreshKey] = useState(0);
  const [showFacts, setShowFacts] = useState(false);
  const [showRemoved, setShowRemoved] = useState(false);
  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, open ? '1' : '0');
    } catch {
      /* not remembered */
    }
  }, [open]);

  const selection = JSON.stringify({ websiteId, startDate, endDate, series });
  const settled = useSettled(selection, 900);
  const args = JSON.parse(settled);
  const skip = { skip: !open || !ready || settled !== selection || !workspaceId || !args.websiteId || !args.series?.length };
  const base = { workspaceId, websiteId: args.websiteId, startDate: args.startDate, endDate: args.endDate, series: JSON.stringify(args.series || []) };

  const factsQ = useGetChartSummaryQuery({ ...base, ai: '0' }, skip);
  const aiQ = useGetChartSummaryQuery({ ...base, refresh: refreshKey ? '1' : undefined, nonce: refreshKey || undefined }, skip);

  // currentData belongs to the current selection; data may be from the previous one,
  // which is kept on screen (dimmed) while the new one loads
  const aiCurrent = !aiQ.isFetching ? aiQ.currentData?.data : null;
  const current = aiCurrent || factsQ.currentData?.data || null;
  const d = current || factsQ.data?.data || null;
  const writing = aiQ.isFetching;
  const isAi = d?.mode === 'ai';
  const aiFailed = (aiCurrent && !isAi) || (aiQ.error && !aiQ.isFetching);
  const aiFailReason = d?.aiError || aiQ.error?.data?.error?.message || aiQ.error?.data?.message || null;
  const s = d?.summary;
  const changing = settled !== selection || !current;

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button type="button" className="text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <h2 className="text-base font-semibold text-surface-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-brand-600" />
            AI summary
            <ChevronDown className={`w-4 h-4 text-surface-400 transition-transform ${open ? 'rotate-180' : ''}`} />
          </h2>
          <p className="text-xs text-surface-500 mt-0.5">
            {d?.series?.length ? d.series.map((x) => x.label).join(' · ') : 'Based on the website, months and metrics selected below'}
          </p>
        </button>
        {open && (
          <div className="flex flex-wrap items-center gap-2">
            {writing ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-brand-700 bg-brand-50 border border-brand-200 rounded-full px-2.5 py-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                AI is writing…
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
              disabled={writing || !ready || skip.skip}
              onClick={() => setRefreshKey((k) => k + 1)}
              title="Fetch the latest data and write the summary again"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${writing ? 'animate-spin' : ''}`} />
              Rewrite
            </button>
          </div>
        )}
      </div>

      {open && (
        <div className={`mt-4 ${changing && d ? 'opacity-60' : ''}`}>
          {!ready ? (
            <p className="text-sm text-surface-500">The summary appears once the chart below has data.</p>
          ) : !d ? (
            factsQ.error ? (
              <div className="flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-100 text-sm text-rose-700 p-4">
                <AlertTriangle className="w-4 h-4" />
                {factsQ.error?.data?.error?.message || factsQ.error?.data?.message || 'Could not load the data for the summary.'}
              </div>
            ) : (
              <div className="h-24 flex items-center justify-center gap-2.5 rounded-xl bg-surface-50 text-sm text-surface-500">
                <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
                Reading the selected data…
              </div>
            )
          ) : !d.facts.length ? (
            <p className="text-sm text-surface-500">No data to summarise for this selection.</p>
          ) : (
            <div className="space-y-3">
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

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                <Panel title="Going well" icon={TrendingUp} accent="good" count={s?.highlights?.length}>
                  {s?.highlights?.length ? (
                    <ul className="space-y-2.5">
                      {s.highlights.map((it, i) => (
                        <Point key={i} item={it} facts={d.facts} marker={dot('bg-emerald-500')} />
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-surface-500">Nothing stands out as good news here.</p>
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
                    <p className="text-sm text-surface-500">No problems found in this data.</p>
                  )}
                </Panel>
                <Panel title="What to do next" icon={CheckCircle2} accent="info" count={s?.actions?.length}>
                  {s?.actions?.length ? (
                    <ol className="space-y-2.5">
                      {s.actions.map((it, i) => (
                        <Point
                          key={i}
                          item={it}
                          facts={d.facts}
                          marker={
                            <span className="mt-0.5 w-5 h-5 rounded-full bg-brand-600 text-white text-2xs font-semibold flex items-center justify-center flex-shrink-0">{i + 1}</span>
                          }
                        />
                      ))}
                    </ol>
                  ) : (
                    <p className="text-sm text-surface-500">No specific actions from this data.</p>
                  )}
                </Panel>
              </div>

              {d.missing?.length > 0 && <p className="text-xs text-amber-700">Not included, because it could not be loaded: {d.missing.join(', ')}.</p>}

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
                <div className="rounded-xl border border-surface-200 divide-y divide-surface-100 max-h-72 overflow-y-auto">
                  {d.facts.map((f) => (
                    <div key={f.id} className="flex gap-3 px-3 py-2 text-xs">
                      <span className="w-24 flex-shrink-0 text-surface-400">{f.area}</span>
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
        </div>
      )}
    </section>
  );
}
