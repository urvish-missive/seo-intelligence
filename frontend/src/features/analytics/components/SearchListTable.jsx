// frontend/src/features/analytics/components/SearchListTable.jsx
// "List by" table in Insights → Search queries:
//   Keywords | Pages | Device | Country, sortable, searchable, "Download all".
// Keywords also has All / Branded / Non-branded and a Type column.

import React, { useMemo, useState } from 'react';
import { Search, Loader2, ArrowDown, ArrowUp, Download, X, AlertTriangle, ChevronRight } from 'lucide-react';
import CountryGeoModal from './CountryGeoModal.jsx';
import { useGetInsightsSearchBreakdownQuery, useLazyGetInsightsQueriesQuery } from '../analyticsApi.js';
import { BRAND } from '../../../theme/colors.js';

const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());
const pct = (v) => (v === null || v === undefined ? '—' : `${Number(v).toFixed(2)}%`);
const pos = (v) => (v === null || v === undefined ? '—' : Number(v).toFixed(2));

const BRANDED = BRAND[600];
const HOW = { name: 'contains the brand name', spelling: 'close spelling of the brand name', start: 'start of the brand name' };
const DEVICE = { desktop: 'Desktop', mobile: 'Mobile', tablet: 'Tablet' };

const TABS = [
  { id: 'keywords', label: 'Keywords', head: 'Keyword' },
  { id: 'pages', label: 'Pages', head: 'Page' },
  { id: 'devices', label: 'Device', head: 'Device' },
  { id: 'countries', label: 'Country', head: 'Country' },
];
const COLS = [
  { key: 'impressions', label: 'Impressions', fmt: num },
  { key: 'clicks', label: 'Clicks', fmt: num },
  { key: 'ctr', label: 'CTR', fmt: pct },
  { key: 'position', label: 'Avg. Position', fmt: pos, lowerIsBetter: true },
];

/** Display text for a row: device names, full country names, else the key. */
const label = (tab, r) => (tab === 'devices' ? DEVICE[r.key] || r.key : tab === 'countries' ? r.name || String(r.key).toUpperCase() : r.key);

function downloadCsv(filename, header, lines) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [header, ...lines].map((r) => r.map(esc).join(',')).join('\n');
  const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function SearchListTable({ args, source, data }) {
  const [tab, setTab] = useState('keywords');
  const [brand, setBrand] = useState('all'); // all | branded | nonBranded (keywords only)
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState({ key: 'impressions', dir: 'desc' });
  const [limit, setLimit] = useState(50);
  const [downloading, setDownloading] = useState(false);
  const [geoCountry, setGeoCountry] = useState(null); // clicked country row → states and cities
  const [fetchAllQueries] = useLazyGetInsightsQueriesQuery();

  const tabs = source === 'bing' ? TABS.filter((t) => t.id === 'keywords' || t.id === 'pages') : TABS;
  const activeTab = tabs.some((t) => t.id === tab) ? tab : 'keywords';
  const breakdown = useGetInsightsSearchBreakdownQuery({ ...args, source, by: activeTab }, { skip: activeTab === 'keywords' || !args.websiteId });

  // Rows for the current tab, as { key, clicks, impressions, ctr, position, ...extra }
  const baseRows = useMemo(() => {
    if (activeTab === 'keywords') {
      return (data?.queries || [])
        .filter((r) => (brand === 'all' ? true : brand === 'branded' ? r.branded : !r.branded))
        .map((r) => ({ ...r, key: r.query }));
    }
    return breakdown.data?.data?.rows || [];
  }, [activeTab, data, brand, breakdown.data]);

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    const col = COLS.find((c) => c.key === sort.key);
    const empty = col?.lowerIsBetter ? Infinity : -Infinity;
    return baseRows
      .filter((r) => !s || String(label(activeTab, r)).toLowerCase().includes(s))
      .sort((a, b) => {
        const av = a[sort.key] ?? empty;
        const bv = b[sort.key] ?? empty;
        return sort.dir === 'desc' ? bv - av : av - bv;
      });
  }, [baseRows, search, sort, activeTab]);

  const switchTab = (id) => {
    setTab(id);
    setSearch('');
    setLimit(50);
  };
  const clickSort = (c) =>
    setSort((s) => ({ key: c.key, dir: s.key === c.key ? (s.dir === 'desc' ? 'asc' : 'desc') : c.lowerIsBetter ? 'asc' : 'desc' }));

  const head = TABS.find((t) => t.id === activeTab).head;
  const totalInTab = activeTab === 'keywords' ? (brand === 'all' ? data?.totalQueries : brand === 'branded' ? data?.totals?.branded?.queries : data?.totals?.nonBranded?.queries) : breakdown.data?.data?.total;
  const loading = activeTab !== 'keywords' && (breakdown.isLoading || (breakdown.isFetching && !breakdown.data));

  /** Every row of the current tab (keywords: all of them, not just the top 1,000 on screen). */
  const downloadAll = async () => {
    setDownloading(true);
    try {
      let list = rows;
      if (activeTab === 'keywords' && data && data.totalQueries > data.queries.length) {
        const res = await fetchAllQueries({ ...args, source, all: '1' }).unwrap();
        list = res.data.queries
          .filter((r) => (brand === 'all' ? true : brand === 'branded' ? r.branded : !r.branded))
          .map((r) => ({ ...r, key: r.query }));
      }
      const header = [head, ...(activeTab === 'keywords' ? ['Type'] : []), 'Impressions', 'Clicks', 'CTR (%)', 'Avg. Position'];
      const lines = list.map((r) => [
        label(activeTab, r),
        ...(activeTab === 'keywords' ? [r.branded ? 'Branded' : 'Non-branded'] : []),
        r.impressions,
        r.clicks,
        r.ctr ?? '',
        r.position ?? '',
      ]);
      const site = args.websiteName || 'website';
      downloadCsv(`${site}-${source === 'bing' ? 'bing' : 'search-console'}-${activeTab}-${args.startDate}-to-${args.endDate}.csv`, header, lines);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* List by + download */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-base font-semibold text-surface-900 mr-1">List by</span>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => switchTab(t.id)}
              className={`px-4 py-1.5 rounded-full text-sm font-semibold transition-colors ${
                activeTab === t.id ? 'bg-brand-600 text-white' : 'bg-brand-50 text-brand-700 hover:bg-brand-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button type="button" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline disabled:opacity-50" onClick={downloadAll} disabled={downloading || !rows.length}>
          {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          Download all
        </button>
      </div>

      {/* Keyword filters + search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {activeTab === 'keywords' ? (
          <div className="inline-flex rounded-lg bg-surface-100 p-0.5">
            {[
              ['all', `All (${num(data?.totalQueries)})`],
              ['branded', `Branded (${num(data?.totals?.branded?.queries)})`],
              ['nonBranded', `Non-branded (${num(data?.totals?.nonBranded?.queries)})`],
            ].map(([id, text]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setBrand(id);
                  setLimit(50);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${brand === id ? 'bg-white text-surface-900 shadow-sm' : 'text-surface-500 hover:text-surface-800'}`}
              >
                {text}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-xs text-surface-500">{totalInTab !== undefined ? `${num(totalInTab)} ${TABS.find((t) => t.id === activeTab).label.toLowerCase()}${activeTab === 'devices' ? 's' : activeTab === 'countries' ? '' : ''}` : ''}</span>
        )}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-surface-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            className="input w-60 pl-8"
            placeholder={`Find a ${head.toLowerCase()}…`}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(50);
            }}
          />
          {search && (
            <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-surface-400" onClick={() => setSearch('')}>
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-surface-200 bg-white overflow-x-auto">
        {loading ? (
          <div className="h-48 flex items-center justify-center gap-2 text-sm text-surface-500">
            <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
            Loading…
          </div>
        ) : breakdown.error && activeTab !== 'keywords' ? (
          <div className="flex items-center gap-2 p-5 text-sm text-rose-700">
            <AlertTriangle className="w-4 h-4" />
            {breakdown.error?.data?.error?.message || breakdown.error?.data?.message || 'Could not load this list.'}
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200">
                <th className="text-left font-semibold text-surface-700 px-4 py-3.5">{head}</th>
                {activeTab === 'keywords' && <th className="text-left font-semibold text-surface-700 px-3 py-3.5">Type</th>}
                {COLS.map((c) => (
                  <th key={c.key} className="text-left font-semibold text-surface-700 px-4 py-3.5 whitespace-nowrap">
                    <button type="button" className="inline-flex items-center gap-1 hover:text-surface-900" onClick={() => clickSort(c)}>
                      {c.label}
                      {sort.key === c.key && (sort.dir === 'desc' ? <ArrowDown className="w-4 h-4 text-brand-600" /> : <ArrowUp className="w-4 h-4 text-brand-600" />)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100">
              {rows.slice(0, limit).map((r) => (
                <tr
                  key={r.key}
                  className={activeTab === 'countries' ? 'cursor-pointer hover:bg-brand-50/40' : 'hover:bg-surface-50/70'}
                  onClick={activeTab === 'countries' ? () => setGeoCountry(r) : undefined}
                  title={activeTab === 'countries' ? `See ${label(activeTab, r)} by state and city` : undefined}
                >
                  <td className="px-4 py-3 text-surface-800 max-w-[420px] truncate" title={String(r.key)}>
                    {activeTab === 'pages' ? (
                      <a href={r.key} target="_blank" rel="noreferrer" className="hover:text-brand-600 hover:underline">
                        {String(r.key).replace(/^https?:\/\/(www\.)?/, '')}
                      </a>
                    ) : activeTab === 'countries' ? (
                      <span className="inline-flex items-center gap-1 font-medium text-brand-700">
                        {label(activeTab, r)}
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    ) : (
                      label(activeTab, r)
                    )}
                  </td>
                  {activeTab === 'keywords' && (
                    <td className="px-3 py-3 whitespace-nowrap">
                      {r.branded ? (
                        <span
                          className="inline-flex px-2 py-0.5 rounded-full text-2xs font-semibold"
                          style={{ background: BRAND[100], color: BRANDED }}
                          title={r.matchedBy ? `Branded: ${HOW[r.matchedBy.how]} "${r.matchedBy.term}"` : 'Branded'}
                        >
                          Branded{r.matchedBy?.how && r.matchedBy.how !== 'name' ? ' ~' : ''}
                        </span>
                      ) : (
                        <span className="inline-flex px-2 py-0.5 rounded-full text-2xs font-semibold bg-sky-50 text-sky-700">Non-branded</span>
                      )}
                    </td>
                  )}
                  {COLS.map((c) => (
                    <td key={c.key} className="px-4 py-3 tabular-nums text-surface-800 whitespace-nowrap">
                      {c.fmt(r[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-sm text-surface-500">
                    {search ? 'Nothing matches your search.' : 'No data for this period.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {rows.length > limit && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLimit((l) => l + 50)}>
            Show more ({num(rows.length - limit)} left)
          </button>
        )}
        {activeTab === 'countries' && rows.length > 0 && <p className="text-2xs text-surface-400">Click a country to see its states and cities.</p>}
        {activeTab === 'keywords' && (
          <p className="text-2xs text-surface-400">
            &ldquo;Branded ~&rdquo; = matched by a close spelling or the start of a brand word; hover to see why.
            {data && data.totalQueries > data.queries.length ? ` Showing the top ${num(data.queries.length)} of ${num(data.totalQueries)} keywords; Download all includes every one.` : ''}
          </p>
        )}
      </div>

      <CountryGeoModal country={geoCountry} onClose={() => setGeoCountry(null)} args={args} source={source} />
    </div>
  );
}
