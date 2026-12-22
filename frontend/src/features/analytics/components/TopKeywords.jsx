// frontend/src/features/analytics/components/TopKeywords.jsx
// Overview → "Top keywords": the Search Console keywords that bring the most
// clicks across the websites of the client chosen in the header (or all),
// each marked branded / non-branded with that website's brand words.

import React, { useEffect, useMemo, useState } from 'react';
import { KeyRound, Loader2, AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useClientWebsites } from '../../clients/clientFilterSlice.js';
import { useGetTopKeywordsQuery } from '../analyticsApi.js';
import { BRAND } from '../../../theme/colors.js';

const STORAGE_KEY = 'missive.overview.topKeywords';
const PERIODS = [
  { id: '1m', label: 'This month', months: 1 },
  { id: '3m', label: 'Last 3 months', months: 3 },
  { id: '6m', label: 'Last 6 months', months: 6 },
  { id: '12m', label: 'Last 12 months', months: 12 },
];
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function rangeFor(id) {
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const months = PERIODS.find((p) => p.id === id)?.months || 3;
  return { startDate: ymd(new Date(y.getFullYear(), y.getMonth() - (months - 1), 1)), endDate: ymd(y) };
}
const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());
const BRANDED = BRAND[600];

export default function TopKeywords({ workspaceId }) {
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    } catch {
      return {};
    }
  })();
  const [period, setPeriod] = useState(saved.period || '3m');
  const [brand, setBrand] = useState('all'); // all | branded | nonBranded
  const [sort, setSort] = useState({ key: 'clicks', dir: 'desc' });
  const [limit, setLimit] = useState(20);
  useEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify({ period })), [period]);

  const { websites } = useClientWebsites(workspaceId);
  const websiteIds = websites.map((w) => w.id);
  const q = useGetTopKeywordsQuery({ workspaceId, websiteIds, ...rangeFor(period) }, { skip: !workspaceId || !websiteIds.length });
  const d = q.data?.data;
  const multiSite = (d?.websites || 0) > 1;

  const rows = useMemo(() => {
    const list = (d?.rows || []).filter((r) => (brand === 'all' ? true : brand === 'branded' ? r.branded : !r.branded));
    const text = sort.key === 'query' || sort.key === 'domain';
    return [...list].sort((a, b) => {
      if (text) {
        const c = String(a[sort.key]).localeCompare(String(b[sort.key]));
        return sort.dir === 'asc' ? c : -c;
      }
      const empty = sort.key === 'position' ? Infinity : -Infinity;
      const av = a[sort.key] ?? empty;
      const bv = b[sort.key] ?? empty;
      return sort.dir === 'desc' ? bv - av : av - bv;
    });
  }, [d, brand, sort]);

  const sortBy = (key) =>
    setSort((cur) =>
      cur.key === key ? { key, dir: cur.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: key === 'query' || key === 'domain' || key === 'position' ? 'asc' : 'desc' }
    );
  const Th = ({ k, children, left }) => (
    <th className={`font-semibold px-3 py-2.5 whitespace-nowrap ${left ? 'text-left' : 'text-right'}`}>
      <button type="button" onClick={() => sortBy(k)} className={`inline-flex items-center gap-1 hover:text-surface-800 ${sort.key === k ? 'text-surface-900' : ''}`}>
        {children}
        {sort.key === k ? (
          sort.dir === 'desc' ? <ArrowDown className="w-3 h-3 text-brand-600" /> : <ArrowUp className="w-3 h-3 text-brand-600" />
        ) : (
          <ArrowUpDown className="w-3 h-3 opacity-40" />
        )}
      </button>
    </th>
  );

  if (!websiteIds.length) return null;

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="text-base font-semibold text-surface-900 flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-brand-600" />
            Top keywords
          </h3>
          <p className="text-xs text-surface-500 mt-0.5">
            Google Search Console keywords that bring the most clicks{multiSite ? ' across your websites' : ''}.
          </p>
        </div>
        <select className="input py-1.5 text-xs w-36" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Period">
          {PERIODS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>

      {q.isLoading || (q.isFetching && !d) ? (
        <div className="h-40 flex items-center justify-center gap-2.5 rounded-xl bg-surface-50 text-sm text-surface-500">
          <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
          Loading keywords…
        </div>
      ) : q.error ? (
        <div className="flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-100 text-sm text-rose-700 p-5">
          <AlertTriangle className="w-4 h-4" />
          {q.error?.data?.error?.message || q.error?.data?.message || 'Could not load keywords.'}
        </div>
      ) : !d?.totalKeywords ? (
        <p className="text-sm text-surface-500 rounded-xl bg-surface-50 p-6 text-center">No Search Console keyword data for this period yet.</p>
      ) : (
        <div className={`space-y-3 ${q.isFetching ? 'opacity-60' : ''}`}>
          <div className="inline-flex rounded-lg bg-surface-100 p-0.5">
            {[
              ['all', `All (${num(d.totalKeywords)})`],
              ['branded', `Branded (${num(d.counts.branded)})`],
              ['nonBranded', `Non-branded (${num(d.counts.nonBranded)})`],
            ].map(([id, text]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setBrand(id);
                  setLimit(20);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${brand === id ? 'bg-white text-surface-900 shadow-sm' : 'text-surface-500 hover:text-surface-800'}`}
              >
                {text}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto border border-surface-200 rounded-xl">
            <table className="w-full text-sm">
              <thead className="bg-surface-50 text-2xs text-surface-500 uppercase tracking-wider">
                <tr>
                  <th className="px-3 py-2.5 w-8 text-right font-semibold">#</th>
                  <Th k="query" left>
                    Keyword
                  </Th>
                  {multiSite && (
                    <Th k="domain" left>
                      Website
                    </Th>
                  )}
                  <th className="text-left font-semibold px-3 py-2.5">Type</th>
                  <Th k="clicks">Clicks</Th>
                  <Th k="impressions">Impressions</Th>
                  <Th k="ctr">CTR</Th>
                  <Th k="position">Avg. position</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100">
                {rows.slice(0, limit).map((r, i) => (
                  <tr key={`${r.websiteId}|${r.query}`} className="hover:bg-surface-50/60">
                    <td className="px-3 py-2 text-right text-2xs text-surface-400 tabular-nums">{i + 1}</td>
                    <td className="px-3 py-2 text-surface-900 font-medium max-w-[320px] truncate" title={r.query}>
                      {r.query}
                    </td>
                    {multiSite && <td className="px-3 py-2 text-surface-500 whitespace-nowrap">{r.domain}</td>}
                    <td className="px-3 py-2 whitespace-nowrap">
                      {r.branded ? (
                        <span className="inline-flex px-2 py-0.5 rounded-full text-2xs font-semibold" style={{ background: BRAND[100], color: BRANDED }}>
                          Branded
                        </span>
                      ) : (
                        <span className="inline-flex px-2 py-0.5 rounded-full text-2xs font-semibold bg-sky-50 text-sky-700">Non-branded</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">{num(r.clicks)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(r.impressions)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.ctr === null ? '—' : `${r.ctr.toFixed(2)}%`}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.position ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {rows.length > limit && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLimit((l) => Math.min(l + 20, rows.length))}>
                Show more
              </button>
            )}
            <p className="text-2xs text-surface-400">
              Branded/non-branded uses each website&apos;s brand words (edit them in the Search queries section). For every keyword of one website, use Search queries below.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
