// frontend/src/features/analytics/components/PageDetailModal.jsx
// One page from Insights → Page performance, month by month for the selected
// period, with a metric picker (Search Console, Bing, GA4, Clarity).

import React, { useMemo, useState } from 'react';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Loader2, AlertTriangle, ExternalLink, Flame, BarChart3, LineChart as LineIcon } from 'lucide-react';
import Modal from '../../../components/common/Modal.jsx';
import { useGetInsightsPageMonthlyQuery } from '../analyticsApi.js';
import { CHART } from '../../../theme/colors.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ym) => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(2, 4)}`;
const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());
const pct = (v, d = 1) => (v === null || v === undefined ? '—' : `${Number(v).toFixed(d)}%`);
const dur = (s) => {
  if (s === null || s === undefined) return '—';
  const m = Math.floor(s / 60);
  return m ? `${m}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`;
};

export const PAGE_METRICS = [
  { key: 'impressions', label: 'Impressions', src: 'Search Console', fmt: num, color: CHART.primary },
  { key: 'clicks', label: 'Clicks', src: 'Search Console', fmt: num, color: '#10b981' },
  { key: 'ctr', label: 'CTR', src: 'Search Console', fmt: (v) => pct(v, 2), color: '#f59e0b', avg: true },
  { key: 'position', label: 'Avg position', src: 'Search Console', fmt: (v) => (v ?? '—'), color: '#257de0', avg: true, lowerIsBetter: true },
  { key: 'bingImpressions', label: 'Bing impressions', src: 'Bing', fmt: num, color: '#0891b2' },
  { key: 'bingClicks', label: 'Bing clicks', src: 'Bing', fmt: num, color: '#06b6d4' },
  { key: 'views', label: 'Views', src: 'GA4', fmt: num, color: CHART.primary },
  { key: 'sessions', label: 'Sessions', src: 'GA4', fmt: num, color: '#10b981' },
  { key: 'users', label: 'Users', src: 'GA4', fmt: num, color: '#14b8a6' },
  { key: 'engagementRate', label: 'Engagement rate', src: 'GA4', fmt: pct, color: '#ec4899', avg: true },
  { key: 'avgEngagementSec', label: 'Engagement time', src: 'GA4', fmt: dur, color: '#a855f7', avg: true },
  { key: 'scroll90Rate', label: 'Scroll 90%', src: 'GA4', fmt: pct, color: '#f59e0b', avg: true },
  { key: 'keyEvents', label: 'Key events', src: 'GA4', fmt: num, color: '#ef4444' },
  { key: 'aiSessions', label: 'AI visits', src: 'GA4', fmt: num, color: '#84cc16' },
  { key: 'claritySessions', label: 'Clarity sessions', src: 'Clarity', fmt: num, color: '#7c3aed' },
  { key: 'clarityScroll', label: 'Scroll depth', src: 'Clarity', fmt: pct, color: '#64748b', avg: true },
  { key: 'clarityTime', label: 'Time on page', src: 'Clarity', fmt: dur, color: '#0ea5e9', avg: true },
  { key: 'rageClicks', label: 'Rage clicks', src: 'Clarity', fmt: num, color: '#ef4444' },
  { key: 'deadClicks', label: 'Dead clicks', src: 'Clarity', fmt: num, color: '#f97316' },
];
const SOURCES = ['Search Console', 'Bing', 'GA4', 'Clarity'];
const metricOf = (key) => PAGE_METRICS.find((m) => m.key === key) || PAGE_METRICS[0];

function ChartTooltip({ active, payload, label, metric }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-surface-900 text-white text-xs rounded-lg p-2.5 shadow-lg min-w-[140px]">
      <div className="font-semibold text-surface-200 mb-1">{label}</div>
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-surface-300">
          <span className="w-2 h-2 rounded-sm" style={{ background: metric.color }} />
          {metric.label}
        </span>
        <span className="font-mono font-bold">{metric.fmt(payload[0].value)}</span>
      </div>
    </div>
  );
}

export default function PageDetailModal({ page, onClose, workspaceId, websiteId, startDate, endDate, periodLabel, initialMetric }) {
  const [metricKey, setMetricKey] = useState(initialMetric || 'impressions');
  const [chartType, setChartType] = useState('bar');
  const query = useGetInsightsPageMonthlyQuery(
    { workspaceId, websiteId, path: page?.path, startDate, endDate },
    { skip: !page }
  );
  const d = query.data?.data;
  const metric = metricOf(metricKey);

  const chartData = useMemo(
    () => (d?.monthly || []).map((r) => ({ label: monthLabel(r.month), value: r[metric.key] })),
    [d, metric.key]
  );
  const hasData = chartData.some((r) => r.value !== null && r.value !== 0);

  // Best and worst month for the chosen metric
  const valued = (d?.monthly || []).filter((r) => r[metric.key] !== null && r[metric.key] !== undefined && (metric.avg ? true : r[metric.key] > 0));
  const sorted = [...valued].sort((a, b) => (metric.lowerIsBetter ? a[metric.key] - b[metric.key] : b[metric.key] - a[metric.key]));
  const best = sorted[0];
  const worst = sorted.length > 1 ? sorted[sorted.length - 1] : null;

  const Chart = chartType === 'bar' ? BarChart : LineChart;

  return (
    <Modal isOpen={!!page} onClose={onClose} title="Page performance by month" maxWidth="max-w-4xl">
      {page && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-surface-900 break-all">{page.path}</p>
              <p className="text-xs text-surface-500 mt-0.5">{periodLabel} · each bar is one month</p>
            </div>
            <div className="flex gap-2">
              {page.url && (
                <a href={page.url} target="_blank" rel="noreferrer" className="btn-secondary btn-sm">
                  Open page <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {page.heatmapUrl && (
                <a href={page.heatmapUrl} target="_blank" rel="noreferrer" className="btn-secondary btn-sm">
                  <Flame className="w-3.5 h-3.5" /> Heatmap
                </a>
              )}
            </div>
          </div>

          {/* Metric filter */}
          <div className="space-y-2">
            {SOURCES.map((src) => (
              <div key={src} className="flex flex-wrap items-center gap-1.5">
                <span className="w-28 flex-shrink-0 text-2xs font-semibold uppercase tracking-wider text-surface-400">{src}</span>
                {PAGE_METRICS.filter((m) => m.src === src).map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => setMetricKey(m.key)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                      metricKey === m.key
                        ? 'bg-brand-600 border-brand-600 text-white'
                        : 'bg-white border-surface-200 text-surface-600 hover:border-surface-300 hover:text-surface-900'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            ))}
          </div>

          {query.isLoading || (query.isFetching && !d) ? (
            <div className="h-72 flex items-center justify-center gap-2.5 rounded-xl bg-surface-50 text-sm text-surface-500">
              <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
              Loading this page&apos;s data…
            </div>
          ) : query.error ? (
            <div className="flex items-center justify-center gap-2 rounded-xl bg-rose-50 border border-rose-100 text-sm text-rose-700 p-6">
              <AlertTriangle className="w-4 h-4" />
              {query.error?.data?.error?.message || 'Could not load this page.'}
            </div>
          ) : d ? (
            <>
              {/* Summary for the chosen metric */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-surface-200 p-3.5">
                  <p className="text-2xs font-semibold uppercase tracking-wider text-surface-400">
                    {metric.avg ? 'Whole period' : 'Total'} · {metric.label}
                  </p>
                  <p className="text-xl font-semibold mt-1 tabular-nums text-surface-900">{metric.fmt(d.totals[metric.key])}</p>
                </div>
                <div className="rounded-xl border border-surface-200 p-3.5">
                  <p className="text-2xs font-semibold uppercase tracking-wider text-surface-400">Best month</p>
                  <p className="text-xl font-semibold mt-1 tabular-nums text-emerald-600">{best ? metric.fmt(best[metric.key]) : '—'}</p>
                  {best && <p className="text-xs text-surface-500">{monthLabel(best.month)}</p>}
                </div>
                <div className="rounded-xl border border-surface-200 p-3.5">
                  <p className="text-2xs font-semibold uppercase tracking-wider text-surface-400">Weakest month</p>
                  <p className="text-xl font-semibold mt-1 tabular-nums text-rose-600">{worst ? metric.fmt(worst[metric.key]) : '—'}</p>
                  {worst && <p className="text-xs text-surface-500">{monthLabel(worst.month)}</p>}
                </div>
              </div>

              <div className="rounded-xl border border-surface-200 p-4">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-sm font-semibold text-surface-800">
                    {metric.label} <span className="font-normal text-surface-400">· {metric.src}</span>
                    {metric.lowerIsBetter && <span className="ml-2 text-2xs font-normal text-surface-400">(lower is better)</span>}
                  </p>
                  <div className="inline-flex rounded-lg border border-surface-200 p-0.5">
                    {[
                      ['bar', BarChart3],
                      ['line', LineIcon],
                    ].map(([t, Icon]) => (
                      <button
                        key={t}
                        type="button"
                        title={t === 'bar' ? 'Bar chart' : 'Line chart'}
                        onClick={() => setChartType(t)}
                        className={`p-1.5 rounded-md ${chartType === t ? 'bg-surface-100 text-surface-900' : 'text-surface-400 hover:text-surface-700'}`}
                      >
                        <Icon className="w-4 h-4" />
                      </button>
                    ))}
                  </div>
                </div>
                {hasData ? (
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <Chart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                        <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} tickLine={false} />
                        <YAxis
                          stroke="#94a3b8"
                          fontSize={11}
                          tickLine={false}
                          axisLine={false}
                          width={48}
                          reversed={!!metric.lowerIsBetter}
                          tickFormatter={(v) => (Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}k` : v)}
                        />
                        <Tooltip content={<ChartTooltip metric={metric} />} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
                        {chartType === 'bar' ? (
                          <Bar dataKey="value" fill={metric.color} radius={[4, 4, 0, 0]} maxBarSize={48} />
                        ) : (
                          <Line dataKey="value" stroke={metric.color} strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
                        )}
                      </Chart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="h-48 flex items-center justify-center rounded-lg bg-surface-50 text-sm text-surface-500 text-center px-6">
                    No {metric.label.toLowerCase()} data for this page in the selected period.
                    {metric.src === 'GA4' && d.ga4Error ? ` GA4: ${d.ga4Error}` : ''}
                  </div>
                )}
              </div>

              {/* All metrics month by month */}
              <div className="overflow-x-auto border border-surface-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-surface-50 text-2xs text-surface-500 uppercase tracking-wider">
                    <tr>
                      <th className="text-left font-semibold px-3 py-2 sticky left-0 bg-surface-50">Month</th>
                      {PAGE_METRICS.map((m) => (
                        <th
                          key={m.key}
                          className={`text-right font-semibold px-3 py-2 whitespace-nowrap cursor-pointer ${m.key === metricKey ? 'text-brand-700' : ''}`}
                          onClick={() => setMetricKey(m.key)}
                        >
                          {m.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-100">
                    {[...d.monthly].reverse().map((r) => (
                      <tr key={r.month} className="hover:bg-surface-50/60">
                        <td className="px-3 py-1.5 font-medium text-surface-800 sticky left-0 bg-white whitespace-nowrap">{monthLabel(r.month)}</td>
                        {PAGE_METRICS.map((m) => (
                          <td key={m.key} className={`px-3 py-1.5 text-right tabular-nums whitespace-nowrap ${m.key === metricKey ? 'bg-brand-50/50 font-semibold' : ''}`}>
                            {m.fmt(r[m.key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {d.ga4Error && <p className="text-2xs text-amber-700">GA4 numbers are missing: {d.ga4Error}</p>}
            </>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
