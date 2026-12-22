// frontend/src/features/analytics/components/MonthDetailModal.jsx
// Compare Tool drill-down: click a month's bar to see that month in detail —
// day by day vs the previous month, key numbers vs last month and last year,
// weekday pattern, and breakdowns with each item's change and the biggest movers.

import React, { useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Download, ImageDown, Loader2, Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { downloadChartImage } from '../../../utils/chartImage.js';
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend, BarChart, Cell } from 'recharts';
import Modal from '../../../components/common/Modal.jsx';
import { useGetMonthDetailQuery } from '../analyticsApi.js';
import { CHART } from '../../../theme/colors.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym) => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}` : '');
const shortMonth = (ym) => (ym ? `${MONTHS[Number(ym.slice(5, 7)) - 1].slice(0, 3)} ${ym.slice(2, 4)}` : '');
const shift = (ym, by) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const thisMonth = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

function fmt(v, unit) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  if (unit === '%') return `${Number(v).toFixed(2)}%`;
  if (unit === 's') {
    const s = Math.round(v);
    return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
  }
  return Number.isInteger(v) ? v.toLocaleString() : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function Pct({ value, lowerIsBetter = false, className = '' }) {
  if (value === null || value === undefined) return <span className={`text-surface-300 ${className}`}>—</span>;
  const flat = Math.abs(value) < 0.05;
  const good = flat ? null : value > 0 !== lowerIsBetter;
  const Icon = flat ? Minus : value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 font-medium ${good === null ? 'text-surface-500' : good ? 'text-emerald-600' : 'text-rose-600'} ${className}`}>
      <Icon className="w-3.5 h-3.5" />
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

function DailyTooltip({ active, payload, d }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="bg-white border border-surface-200 rounded-lg shadow-lg px-3 py-2 text-xs space-y-0.5">
      <div className="font-semibold text-surface-800">Day {row.day}</div>
      <div>
        {shortMonth(d.month)}: <strong>{fmt(row.value, d.unit)}</strong>
      </div>
      <div className="text-surface-500">
        {shortMonth(d.ranges.previousMonth)}: {fmt(row.previous, d.unit)}
      </div>
    </div>
  );
}

function Breakdown({ b, unit }) {
  const [view, setView] = useState('top');
  const rows = view === 'top' ? b.rows : view === 'gainers' ? b.gainers : b.losers;
  const max = Math.max(1, ...b.rows.map((r) => r.value));
  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3 border-b border-surface-100 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-surface-900">{b.title}</div>
          <div className="text-2xs text-surface-500">
            {b.count.toLocaleString()} with {b.measureLabel.toLowerCase()} this month{b.hint ? ` · ${b.hint}` : ''}
          </div>
        </div>
        <div className="inline-flex rounded-lg border border-surface-200 p-0.5 text-xs">
          {[
            ['top', 'Top 10'],
            ['gainers', `Gains (${b.gainers.length})`],
            ['losers', `Drops (${b.losers.length})`],
          ].map(([id, label]) => (
            <button key={id} type="button" onClick={() => setView(id)} className={`px-2.5 py-1 rounded-md ${view === id ? 'bg-brand-50 text-brand-700 font-semibold' : 'text-surface-500 hover:text-surface-800'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {!rows.length ? (
        <div className="p-4 text-xs text-surface-400">{view === 'top' ? 'No data for this month.' : view === 'gainers' ? 'Nothing grew noticeably.' : 'Nothing dropped noticeably.'}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-surface-50 text-2xs uppercase tracking-wider text-surface-500">
              <tr>
                <th className="text-left font-semibold px-4 py-2">Name</th>
                <th className="text-right font-semibold px-3 py-2">{b.measureLabel}</th>
                <th className="text-right font-semibold px-3 py-2">Prev. month</th>
                <th className="text-right font-semibold px-3 py-2">{view === 'top' ? 'Change' : 'Difference'}</th>
                {b.extraCols.map((c) => (
                  <th key={c.key} className="text-right font-semibold px-3 py-2 hidden md:table-cell">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100">
              {rows.map((r) => (
                <tr key={r.key} className="hover:bg-surface-50/60">
                  <td className="px-4 py-2 max-w-[280px]">
                    <div className="truncate text-surface-800" title={r.key}>
                      {r.label}
                    </div>
                    {view === 'top' && (
                      <div className="h-1 mt-1 rounded bg-surface-100">
                        <div className="h-1 rounded bg-brand-500" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} />
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums font-medium">
                    {fmt(r.value, unit)}
                    {view === 'top' && r.share !== undefined && <span className="block text-2xs text-surface-400">{r.share}%</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-surface-500">{fmt(r.previous)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {view === 'top' ? (
                      <Pct value={r.change} />
                    ) : (
                      <span className={r.delta > 0 ? 'text-emerald-600 font-medium' : 'text-rose-600 font-medium'}>
                        {r.delta > 0 ? '+' : ''}
                        {fmt(r.delta)}
                      </span>
                    )}
                  </td>
                  {b.extraCols.map((c) => (
                    <td key={c.key} className="px-3 py-2 text-right tabular-nums text-surface-600 hidden md:table-cell">
                      {fmt(r[c.key])}
                      {r[`${c.key}Prev`] !== undefined && r[`${c.key}Prev`] !== null && (
                        <span className="block text-2xs text-surface-400">was {fmt(r[`${c.key}Prev`])}</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function MonthDetailModal({ open, onClose, workspaceId, websiteId, month, onMonthChange, query, color = CHART.primary }) {
  const q = useGetMonthDetailQuery({ workspaceId, websiteId, month, ...query }, { skip: !open || !workspaceId || !websiteId || !month });
  const d = q.data?.data;
  const latest = thisMonth();

  const exportCsv = () => {
    if (!d) return;
    const lines = [`"${d.website.domain} — ${monthName(d.month)}"`, '', 'Key numbers,This month,Previous month,Same month last year,vs previous (%),vs last year (%)'];
    for (const k of d.kpis) lines.push([`"${k.label}"`, k.value ?? '', k.previous ?? '', k.lastYear ?? '', k.vsPrevious ?? '', k.vsLastYear ?? ''].join(','));
    if (d.daily) {
      lines.push('', `Day,"${d.metricLabel} ${d.month}","${d.metricLabel} ${d.ranges.previousMonth}"`);
      for (const r of d.daily) lines.push([r.day, r.value ?? '', r.previous ?? ''].join(','));
    }
    for (const b of d.breakdowns) {
      lines.push('', `"${b.title}",${b.measureLabel},Previous month,Change (%),${b.extraCols.map((c) => `"${c.label}"`).join(',')}`);
      for (const r of b.rows) lines.push([`"${String(r.label).replace(/"/g, '""')}"`, r.value, r.previous, r.change ?? '', ...b.extraCols.map((c) => r[c.key] ?? '')].join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${d.website.domain}-${d.source}-${d.month}-detail.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const title = (
    <span className="flex items-center gap-2">
      <button type="button" className="p-1 rounded hover:bg-surface-100" onClick={() => onMonthChange(shift(month, -1))} aria-label="Previous month">
        <ChevronLeft className="w-4 h-4" />
      </button>
      <span>{monthName(month)} in detail</span>
      <button
        type="button"
        className="p-1 rounded hover:bg-surface-100 disabled:opacity-30"
        disabled={month >= latest}
        onClick={() => onMonthChange(shift(month, 1))}
        aria-label="Next month"
      >
        <ChevronRight className="w-4 h-4" />
      </button>
    </span>
  );

  const metricKpi = useMemo(() => d?.kpis.find((k) => k.key === d.metric), [d]);

  // Charts as PNGs with the logo and what was selected
  const dailyRef = useRef(null);
  const weekdayRef = useRef(null);
  const [savingImage, setSavingImage] = useState(null); // 'daily' | 'weekday' | null
  const pctText = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${Number(v).toFixed(1)}%`);
  const saveImage = async (kind) => {
    if (!d) return;
    const details = [
      { label: 'Website', value: `${d.website.name} (${d.website.domain})` },
      { label: 'Data source', value: d.sourceLabel },
      { label: 'Metric', value: d.metricLabel },
      { label: 'Month', value: `${monthName(d.month)}${d.complete ? '' : ` (first ${Number(d.ranges.current[1].slice(8))} days)`}` },
      { label: 'Compared with', value: kind === 'daily' ? `${monthName(d.ranges.previousMonth)} (dashed line)` : `${monthName(d.ranges.previousMonth)} and ${monthName(d.ranges.lastYearMonth)}` },
      { label: 'Breakdown', value: d.segmentValue || 'All traffic' },
    ];
    const stats = metricKpi
      ? [
          { label: d.metricLabel, value: fmt(metricKpi.value, metricKpi.unit), sub: monthName(d.month) },
          { label: 'vs last month', value: pctText(metricKpi.vsPrevious), sub: `${monthName(d.ranges.previousMonth)}: ${fmt(metricKpi.previous, metricKpi.unit)}` },
          { label: 'vs last year', value: pctText(metricKpi.vsLastYear), sub: `${monthName(d.ranges.lastYearMonth)}: ${fmt(metricKpi.lastYear, metricKpi.unit)}` },
          kind === 'daily' && d.bestDay
            ? { label: 'Best day', value: fmt(d.bestDay.value, d.unit), sub: `${Number(d.bestDay.date.slice(8))} ${monthName(d.month)}` }
            : null,
        ].filter(Boolean)
      : [];
    setSavingImage(kind);
    try {
      await downloadChartImage({
        container: kind === 'daily' ? dailyRef.current : weekdayRef.current,
        title: kind === 'daily' ? `${d.metricLabel} by day · ${monthName(d.month)}` : `Average ${d.metricLabel.toLowerCase()} per weekday · ${monthName(d.month)}`,
        subtitle: kind === 'daily' ? `Bars: ${monthName(d.month)} · dashed line: same day of ${monthName(d.ranges.previousMonth)}` : `Which days of the week were strongest in ${monthName(d.month)}`,
        details,
        stats,
        legend:
          kind === 'daily'
            ? [
                { color, label: shortMonth(d.month) },
                { color: '#94a3b8', label: `${shortMonth(d.ranges.previousMonth)} (line)` },
              ]
            : [
                { color, label: 'Strongest weekday' },
                { color: '#cbd5e1', label: 'Other weekdays' },
              ],
        note: d.dailyNote || undefined,
        fileName: `${d.website.domain}-${d.source}-${d.metric}-${d.month}-${kind === 'daily' ? 'daily' : 'weekdays'}`,
      });
    } catch (err) {
      alert(err.message || 'Could not download the image.');
    } finally {
      setSavingImage(null);
    }
  };
  const imageButton = (kind) => (
    <button
      type="button"
      className="btn-secondary btn-sm"
      onClick={() => saveImage(kind)}
      disabled={!!savingImage || q.isFetching}
      title="Download this chart as a high-resolution PNG with the logo, website, metric and month"
    >
      {savingImage === kind ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageDown className="w-3.5 h-3.5" />} Image
    </button>
  );

  return (
    <Modal isOpen={open} onClose={onClose} title={title} maxWidth="max-w-6xl">
      {q.isError ? (
        <div className="p-4 text-sm text-rose-700">{q.error?.data?.message || q.error?.data?.error?.message || 'Could not load this month.'}</div>
      ) : !d ? (
        <div className="h-72 flex items-center justify-center gap-2 text-sm text-surface-500">
          <Loader2 className="w-5 h-5 animate-spin text-brand-600" /> Loading {monthName(month)}…
        </div>
      ) : (
        <div className={`space-y-5 ${q.isFetching ? 'opacity-60' : ''}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-surface-500">
            <span>
              {d.website.name} · {d.sourceLabel}
              {d.segmentValue ? ` · ${d.segmentValue}` : ''} · compared with {monthName(d.ranges.previousMonth)} and {monthName(d.ranges.lastYearMonth)}
              {!d.complete && <span className="badge-yellow ml-2">Month so far: first {Number(d.ranges.current[1].slice(8))} days, compared day for day</span>}
            </span>
            <button type="button" className="btn-secondary btn-sm" onClick={exportCsv}>
              <Download className="w-3.5 h-3.5" /> Download CSV
            </button>
          </div>

          {/* Key numbers */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {d.kpis.map((k) => (
              <div key={k.key} className={`rounded-xl border p-3 ${k.key === d.metric ? 'border-brand-300 bg-brand-50/40' : 'border-surface-200 bg-white'}`}>
                <div className="text-2xs font-semibold uppercase tracking-wider text-surface-400">{k.label}</div>
                <div className="text-lg font-semibold text-surface-900 tabular-nums mt-0.5">{fmt(k.value, k.unit)}</div>
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-2xs mt-1">
                  <span className="text-surface-400">
                    vs last month <Pct value={k.vsPrevious} lowerIsBetter={k.lowerIsBetter} />
                  </span>
                  <span className="text-surface-400">
                    vs last year <Pct value={k.vsLastYear} lowerIsBetter={k.lowerIsBetter} />
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Daily chart */}
          <div className="card p-4">
            <div className="flex flex-wrap items-end justify-between gap-2 mb-2">
              <div>
                <div className="text-sm font-semibold text-surface-900">
                  {d.metricLabel} by day{d.segmentValue && !d.dailyNote ? ` (${d.segmentValue})` : ''}
                </div>
                <div className="text-2xs text-surface-500">Bars: {monthName(d.month)} · line: same day of {monthName(d.ranges.previousMonth)}</div>
              </div>
              <div className="flex gap-4 text-xs">
                {d.bestDay && (
                  <span className="inline-flex items-center gap-1 text-emerald-700">
                    <TrendingUp className="w-3.5 h-3.5" /> Best: {Number(d.bestDay.date.slice(8))} {shortMonth(d.month).slice(0, 3)} ({fmt(d.bestDay.value, d.unit)})
                  </span>
                )}
                {d.worstDay && (
                  <span className="inline-flex items-center gap-1 text-rose-700">
                    <TrendingDown className="w-3.5 h-3.5" /> Lowest: {Number(d.worstDay.date.slice(8))} {shortMonth(d.month).slice(0, 3)} ({fmt(d.worstDay.value, d.unit)})
                  </span>
                )}
                {d.daily && imageButton('daily')}
              </div>
            </div>
            {d.dailyNote && <div className="text-2xs text-amber-700 mb-2">{d.dailyNote}</div>}
            {d.daily ? (
              <div className="h-64" ref={dailyRef}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={d.daily} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="day" fontSize={11} stroke="#94a3b8" tickLine={false} />
                    <YAxis fontSize={11} stroke="#94a3b8" tickLine={false} axisLine={false} width={48} />
                    <Tooltip content={<DailyTooltip d={d} />} cursor={{ fill: '#f8fafc' }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => (v === 'value' ? shortMonth(d.month) : shortMonth(d.ranges.previousMonth))} />
                    <Bar dataKey="value" fill={color} radius={[3, 3, 0, 0]} maxBarSize={22} />
                    <Line dataKey="previous" stroke="#94a3b8" strokeDasharray="4 3" dot={false} strokeWidth={2} connectNulls />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-24 flex items-center justify-center text-xs text-surface-400">No daily data for this month.</div>
            )}
          </div>

          {/* Weekday pattern + metric summary */}
          {d.weekdays && (
            <div className="grid md:grid-cols-3 gap-3">
              <div className="card p-4 md:col-span-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-surface-900">Average {d.metricLabel.toLowerCase()} per weekday</div>
                    <div className="text-2xs text-surface-500 mb-2">Which days of the week were strongest in {monthName(d.month)}</div>
                  </div>
                  {imageButton('weekday')}
                </div>
                <div className="h-40" ref={weekdayRef}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={d.weekdays} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                      <XAxis dataKey="day" fontSize={11} stroke="#94a3b8" tickLine={false} />
                      <YAxis fontSize={11} stroke="#94a3b8" tickLine={false} axisLine={false} width={40} />
                      <Tooltip formatter={(v) => fmt(v, d.unit)} cursor={{ fill: '#f8fafc' }} />
                      <Bar dataKey="average" name="Average" radius={[4, 4, 0, 0]} maxBarSize={36}>
                        {d.weekdays.map((w) => {
                          const top = Math.max(...d.weekdays.map((x) => x.average || 0));
                          return <Cell key={w.day} fill={w.average === top ? color : '#cbd5e1'} />;
                        })}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className="card p-4 text-xs space-y-2">
                <div className="text-sm font-semibold text-surface-900">{d.metricLabel}</div>
                {metricKpi ? (
                  <>
                    <div className="flex justify-between"><span className="text-surface-500">{shortMonth(d.month)}</span><strong className="tabular-nums">{fmt(metricKpi.value, metricKpi.unit)}</strong></div>
                    <div className="flex justify-between"><span className="text-surface-500">{shortMonth(d.ranges.previousMonth)}</span><span className="tabular-nums">{fmt(metricKpi.previous, metricKpi.unit)}</span></div>
                    <div className="flex justify-between"><span className="text-surface-500">{shortMonth(d.ranges.lastYearMonth)}</span><span className="tabular-nums">{fmt(metricKpi.lastYear, metricKpi.unit)}</span></div>
                  </>
                ) : (
                  <div className="text-surface-500">Daily total {fmt(d.daily?.reduce((a, r) => a + (r.value || 0), 0), d.unit)}</div>
                )}
                {d.bestDay && d.worstDay && (
                  <div className="pt-2 border-t border-surface-100 text-surface-500">
                    Daily range {fmt(d.worstDay.value, d.unit)} – {fmt(d.bestDay.value, d.unit)}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Breakdowns */}
          {d.breakdownNote && <div className="text-2xs text-surface-500">{d.breakdownNote}</div>}
          {d.breakdowns.length > 0 && (
            <div className="grid lg:grid-cols-2 gap-4">
              {d.breakdowns.map((b) => (
                <Breakdown key={b.title} b={b} />
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
