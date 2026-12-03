// frontend/src/features/analytics/components/QueryPerformance.jsx
// Insights → Search queries: query-by-query performance from Search Console
// (or Bing), split into branded (people searching for the business by name)
// and non-branded. Brand words can be edited per website.

import React, { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { Search, Loader2, AlertTriangle, ArrowUpDown, Tag, Pencil, X } from 'lucide-react';
import Modal from '../../../components/common/Modal.jsx';
import { useGetInsightsQueriesQuery } from '../analyticsApi.js';
import { useUpdateWebsiteMutation } from '../../websites/websitesApi.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ym) => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(2, 4)}`;
const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());
const pct = (v, d = 1) => (v === null || v === undefined ? '—' : `${Number(v).toFixed(d)}%`);
const day = (d) => (d ? `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : '');

const BRANDED = '#7c3aed';
const NON_BRANDED = '#0ea5e9';
const HOW = { name: 'contains the brand name', spelling: 'close spelling of the brand name', start: 'start of the brand name' };

const COLUMNS = [
  { key: 'clicks', label: 'Clicks', fmt: num },
  { key: 'impressions', label: 'Impressions', fmt: num },
  { key: 'ctr', label: 'CTR', fmt: (v) => pct(v, 2) },
  { key: 'position', label: 'Avg. position', fmt: (v) => (v ?? '—'), lowerIsBetter: true },
];

// ─── Brand words editor ─────────────────────────────────────────────────────

function BrandWordsModal({ open, onClose, brand, workspaceId, websiteId, onSaved }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [update, { isLoading }] = useUpdateWebsiteMutation();
  React.useEffect(() => {
    if (open) {
      setText((brand?.terms || []).join(', '));
      setError(null);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (reset) => {
    setError(null);
    const words = text
      .split(/[,\n]/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 2);
    try {
      await update({ workspaceId, websiteId, brandKeywords: reset || !words.length ? null : words }).unwrap();
      onSaved();
      onClose();
    } catch (e) {
      setError(e?.data?.error?.message || e?.data?.message || 'Could not save the brand words.');
    }
  };

  return (
    <Modal isOpen={open} onClose={onClose} title="Brand words">
      <div className="space-y-4">
        <p className="text-sm text-surface-600">
          A search counts as <strong>branded</strong> when it contains one of these words, a close misspelling of one, or the start of one
          (e.g. &ldquo;trago&rdquo; for &ldquo;tragofone&rdquo;). Add product names, founder names or other spellings people use.
        </p>
        <label className="block">
          <span className="block text-xs font-medium text-surface-700 mb-1">Brand words, separated by commas</span>
          <textarea
            className="input w-full min-h-[96px] text-sm"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="e.g. missive, missive digital, himani kankaria"
          />
        </label>
        {!brand?.custom && <p className="text-2xs text-surface-500">These are the defaults, taken from the website&apos;s domain and name.</p>}
        {error && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{error}</p>}
        <div className="flex flex-wrap justify-between gap-2 pt-2 border-t border-surface-100">
          <button type="button" className="btn-ghost btn-sm" onClick={() => save(true)} disabled={isLoading || !brand?.custom}>
            Reset to defaults
          </button>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn-primary btn-sm" onClick={() => save(false)} disabled={isLoading}>
              {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              Save
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ─── Branded vs non-branded comparison ─────────────────────────────────────

function SplitCard({ label, color, t, highlight }) {
  return (
    <div className="rounded-xl border border-surface-200 p-4" style={{ borderTop: `3px solid ${color}` }}>
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-surface-900">{label}</p>
        <span className="text-2xs text-surface-500">{num(t.queries)} queries</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5">
        <div>
          <p className="text-2xs uppercase tracking-wider text-surface-400 font-semibold">Clicks</p>
          <p className="text-xl font-semibold tabular-nums text-surface-900">{num(t.clicks)}</p>
          <p className="text-2xs text-surface-500">{pct(t.clickShare)} of all clicks</p>
        </div>
        <div>
          <p className="text-2xs uppercase tracking-wider text-surface-400 font-semibold">Impressions</p>
          <p className="text-xl font-semibold tabular-nums text-surface-900">{num(t.impressions)}</p>
          <p className="text-2xs text-surface-500">{pct(t.impressionShare)} of all impressions</p>
        </div>
        <div>
          <p className="text-2xs uppercase tracking-wider text-surface-400 font-semibold">CTR</p>
          <p className="text-base font-semibold tabular-nums text-surface-900">{pct(t.ctr, 2)}</p>
        </div>
        <div>
          <p className="text-2xs uppercase tracking-wider text-surface-400 font-semibold">Avg. position</p>
          <p className="text-base font-semibold tabular-nums text-surface-900">{t.position ?? '—'}</p>
        </div>
      </div>
      {highlight && <p className="mt-3 text-xs text-surface-600">{highlight}</p>}
    </div>
  );
}

function ShareBar({ branded, nonBranded }) {
  const total = branded + nonBranded;
  if (!total) return null;
  const b = (branded / total) * 100;
  return (
    <div>
      <div className="flex h-2.5 rounded-full overflow-hidden bg-surface-100">
        <div style={{ width: `${b}%`, background: BRANDED }} />
        <div style={{ width: `${100 - b}%`, background: NON_BRANDED }} />
      </div>
      <div className="flex justify-between mt-1 text-2xs text-surface-500">
        <span>Branded {b.toFixed(1)}% of clicks</span>
        <span>Non-branded {(100 - b).toFixed(1)}%</span>
      </div>
    </div>
  );
}

function MonthTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-surface-900 text-white text-xs rounded-lg p-2.5 shadow-lg min-w-[160px]">
      <div className="font-semibold text-surface-200 mb-1">{label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-surface-300">
            <span className="w-2 h-2 rounded-sm" style={{ background: p.fill }} />
            {p.name}
          </span>
          <span className="font-mono font-bold">{num(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

// ─── Section ────────────────────────────────────────────────────────────────

export default function QueryPerformance({ args }) {
  const [source, setSource] = useState('gsc');
  const [filter, setFilter] = useState('all'); // all | branded | nonBranded
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState({ key: 'clicks', dir: 'desc' });
  const [limit, setLimit] = useState(25);
  const [chartMetric, setChartMetric] = useState('Clicks');
  const [editOpen, setEditOpen] = useState(false);

  const q = useGetInsightsQueriesQuery({ ...args, source }, { skip: !args.websiteId });
  const d = q.data?.data;

  const rows = useMemo(() => {
    if (!d) return [];
    const s = search.trim().toLowerCase();
    return d.queries
      .filter((r) => (filter === 'all' ? true : filter === 'branded' ? r.branded : !r.branded))
      .filter((r) => !s || r.query.includes(s))
      .sort((a, b) => {
        const col = COLUMNS.find((c) => c.key === sort.key);
        const av = a[sort.key] ?? (col?.lowerIsBetter ? Infinity : -Infinity);
        const bv = b[sort.key] ?? (col?.lowerIsBetter ? Infinity : -Infinity);
        return sort.dir === 'desc' ? bv - av : av - bv;
      });
  }, [d, filter, search, sort]);

  const chartData = (d?.monthly || []).map((m) => ({
    label: monthLabel(m.month),
    Branded: m[`branded${chartMetric}`],
    'Non-branded': m[`nonBranded${chartMetric}`],
  }));

  const sourceName = source === 'bing' ? 'Bing' : 'Google Search Console';

  return (
    <section id="insights-queries" className="card p-5 scroll-mt-20">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-semibold text-surface-900 flex items-center gap-2">
            <Search className="w-4 h-4 text-brand-600" />
            Search queries: branded vs non-branded
          </h2>
          <p className="text-xs text-surface-500 mt-0.5">
            Branded = people searching for the business by name. Non-branded = people finding it through topics and services.
          </p>
        </div>
        <div className="inline-flex rounded-lg bg-surface-100 p-0.5">
          {[
            ['gsc', 'Google'],
            ['bing', 'Bing'],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSource(id);
                setLimit(25);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${source === id ? 'bg-white text-surface-900 shadow-sm' : 'text-surface-500 hover:text-surface-800'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {q.isLoading || (q.isFetching && !d) ? (
        <div className="h-56 flex items-center justify-center gap-2.5 rounded-xl bg-surface-50 text-sm text-surface-500">
          <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
          Loading search queries…
        </div>
      ) : q.error ? (
        <div className="flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-100 text-sm text-rose-700 p-5">
          <AlertTriangle className="w-4 h-4" />
          {q.error?.data?.error?.message || q.error?.data?.message || 'Could not load search queries.'}
        </div>
      ) : !d || !d.totalQueries ? (
        <p className="text-sm text-surface-500 rounded-xl bg-surface-50 p-6 text-center">
          No {sourceName} query data for this period. Connect and sync {source === 'bing' ? 'Bing Webmaster Tools' : 'Search Console'} for this website.
        </p>
      ) : (
        <div className={`space-y-5 ${q.isFetching ? 'opacity-60' : ''}`}>
          {/* Brand words */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 text-surface-500">
              <Tag className="w-3.5 h-3.5" />
              Brand words{d.brand.custom ? '' : ' (default)'}:
            </span>
            {d.brand.terms.map((t) => (
              <span key={t} className="px-2 py-0.5 rounded-full text-2xs font-medium" style={{ background: '#ede9fe', color: BRANDED }}>
                {t}
              </span>
            ))}
            <button type="button" className="inline-flex items-center gap-1 text-brand-600 hover:underline" onClick={() => setEditOpen(true)}>
              <Pencil className="w-3 h-3" />
              Edit
            </button>
            {d.dataFrom && d.dataFrom > d.startDate && (
              <span className="ml-auto text-2xs text-surface-400">{sourceName} data from {day(d.dataFrom)}</span>
            )}
          </div>

          {/* Totals */}
          <ShareBar branded={d.totals.branded.clicks} nonBranded={d.totals.nonBranded.clicks} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <SplitCard label="Branded" color={BRANDED} t={d.totals.branded} />
            <SplitCard label="Non-branded" color={NON_BRANDED} t={d.totals.nonBranded} />
          </div>

          {/* Month by month */}
          <div className="rounded-xl border border-surface-200 p-4">
            <div className="flex items-center justify-between mb-3">
              <p className="text-sm font-semibold text-surface-800">{chartMetric} by month</p>
              <div className="inline-flex rounded-lg border border-surface-200 p-0.5">
                {['Clicks', 'Impressions'].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setChartMetric(m)}
                    className={`px-2.5 py-1 text-xs rounded-md ${chartMetric === m ? 'bg-surface-100 text-surface-900 font-medium' : 'text-surface-500'}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} tickLine={false} />
                  <YAxis stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} width={44} tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : v)} />
                  <Tooltip content={<MonthTooltip />} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="Branded" stackId="a" fill={BRANDED} maxBarSize={44} />
                  <Bar dataKey="Non-branded" stackId="a" fill={NON_BRANDED} radius={[4, 4, 0, 0]} maxBarSize={44} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Query table */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-lg bg-surface-100 p-0.5">
                {[
                  ['all', `All (${num(d.totalQueries)})`],
                  ['branded', `Branded (${num(d.totals.branded.queries)})`],
                  ['nonBranded', `Non-branded (${num(d.totals.nonBranded.queries)})`],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setFilter(id);
                      setLimit(25);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md ${filter === id ? 'bg-white text-surface-900 shadow-sm' : 'text-surface-500 hover:text-surface-800'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-surface-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  className="input w-56 pl-8"
                  placeholder="Find a query…"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setLimit(25);
                  }}
                />
                {search && (
                  <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-surface-400" onClick={() => setSearch('')}>
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto border border-surface-200 rounded-xl">
              <table className="w-full text-sm">
                <thead className="bg-surface-50 text-2xs text-surface-500 uppercase tracking-wider">
                  <tr>
                    <th className="text-left font-semibold px-3 py-2">Query</th>
                    <th className="text-left font-semibold px-3 py-2">Type</th>
                    {COLUMNS.map((c) => (
                      <th key={c.key} className="text-right font-semibold px-3 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          className={`inline-flex items-center gap-1 hover:text-surface-800 ${sort.key === c.key ? 'text-surface-900' : ''}`}
                          onClick={() =>
                            setSort((s) => ({ key: c.key, dir: s.key === c.key ? (s.dir === 'desc' ? 'asc' : 'desc') : c.lowerIsBetter ? 'asc' : 'desc' }))
                          }
                        >
                          {c.label}
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100">
                  {rows.slice(0, limit).map((r) => (
                    <tr key={r.query} className="hover:bg-surface-50/60">
                      <td className="px-3 py-2 text-surface-800 max-w-[340px] truncate" title={r.query}>
                        {r.query}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {r.branded ? (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-semibold"
                            style={{ background: '#ede9fe', color: BRANDED }}
                            title={r.matchedBy ? `Branded: ${HOW[r.matchedBy.how]} "${r.matchedBy.term}"` : 'Branded'}
                          >
                            Branded{r.matchedBy?.how !== 'name' ? ' ~' : ''}
                          </span>
                        ) : (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-2xs font-semibold bg-sky-50 text-sky-700">Non-branded</span>
                        )}
                      </td>
                      {COLUMNS.map((c) => (
                        <td key={c.key} className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                          {c.fmt(r[c.key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {!rows.length && (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-sm text-surface-500">
                        No queries match.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {rows.length > limit && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLimit((l) => l + 50)}>
                  Show more ({num(rows.length - limit)} left)
                </button>
              )}
              <p className="text-2xs text-surface-400">
                &ldquo;Branded ~&rdquo; = matched by a close spelling or the start of a brand word; hover to see why.
                {d.totalQueries > d.queries.length ? ` Showing the top ${num(d.queries.length)} of ${num(d.totalQueries)} queries.` : ''}
              </p>
            </div>
          </div>
        </div>
      )}

      <BrandWordsModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        brand={d?.brand}
        workspaceId={args.workspaceId}
        websiteId={args.websiteId}
        onSaved={() => q.refetch()}
      />
    </section>
  );
}
