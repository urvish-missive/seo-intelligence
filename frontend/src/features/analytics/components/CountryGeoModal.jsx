// frontend/src/features/analytics/components/CountryGeoModal.jsx
// Click a country in "List by → Country": its Search Console numbers, then
// visitors by state/region and city from GA4 (Search Console has no city or
// state data). "Organic search" limits GA4 to Organic Search visits, so it
// lines up with the search numbers; "All traffic" shows every visit.

import React, { useMemo, useState } from 'react';
import { Loader2, AlertTriangle, MapPin, Search, X, Info, Server, ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import Modal from '../../../components/common/Modal.jsx';
import { useGetInsightsCountryGeoQuery, useGetCountryGeoMultiQuery } from '../analyticsApi.js';

const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());
const pct = (v, d = 1) => (v === null || v === undefined ? '—' : `${Number(v).toFixed(d)}%`);

// Big cloud data centres: visits recorded here are often bots or crawlers
const DATA_CENTRES = new Set(['ashburn', 'boardman', 'council bluffs', 'the dalles', 'moncks corner', 'quincy', 'santa clara', 'north charleston', 'prineville', 'lenoir']);

/**
 * @param {object} country   { key, name, impressions?, clicks?, ctr?, position?, sessions? }
 * @param {object} args      { workspaceId, websiteId?, startDate, endDate }
 * @param {Array}  [websites] Overview: the websites in the list, added together
 */
export default function CountryGeoModal({ country, onClose, args, source, websites, defaultChannel = 'organic' }) {
  const multi = Array.isArray(websites) && websites.length > 0;
  const [channel, setChannel] = useState(defaultChannel);
  const [view, setView] = useState('regions'); // regions | cities
  const [region, setRegion] = useState(''); // cities of one state
  const [search, setSearch] = useState('');
  const oneSite = multi ? null : args.websiteId;
  const common = { workspaceId: args.workspaceId, startDate: args.startDate, endDate: args.endDate, country: country?.key, channel };
  const single = useGetInsightsCountryGeoQuery({ ...common, websiteId: oneSite }, { skip: !country || !oneSite });
  const combined = useGetCountryGeoMultiQuery({ ...common, websiteIds: (websites || []).map((w) => w.id) }, { skip: !country || !multi });
  const q = oneSite ? single : combined;
  const d = q.data?.data;

  const [sort, setSort] = useState({ key: 'sessions', dir: 'desc' });
  const list = useMemo(() => {
    if (!d) return [];
    const s = search.trim().toLowerCase();
    const base = view === 'regions' ? d.regions : d.cities.filter((c) => !region || c.region === region);
    const text = sort.key === 'name' || sort.key === 'region';
    return base
      .filter((r) => !s || r.name.toLowerCase().includes(s) || (r.region || '').toLowerCase().includes(s))
      .sort((a, b) => {
        if (text) {
          const c = String(a[sort.key] || '').localeCompare(String(b[sort.key] || ''));
          return sort.dir === 'asc' ? c : -c;
        }
        // "Share" sorts the same as sessions
        const k = sort.key === 'share' ? 'sessions' : sort.key;
        const av = a[k] ?? -Infinity;
        const bv = b[k] ?? -Infinity;
        return sort.dir === 'desc' ? bv - av : av - bv;
      });
  }, [d, view, region, search, sort]);

  /** Click a header: same column flips direction; a new one starts A→Z (text) or biggest first (numbers). */
  const sortBy = (key) =>
    setSort((cur) => (cur.key === key ? { key, dir: cur.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: key === 'name' || key === 'region' ? 'asc' : 'desc' }));
  const Th = ({ k, children, right = true }) => (
    <th className={`font-semibold px-3 py-2 whitespace-nowrap ${right ? 'text-right' : 'text-left'}`}>
      <button
        type="button"
        onClick={() => sortBy(k)}
        className={`inline-flex items-center gap-1 uppercase tracking-wider hover:text-surface-800 ${sort.key === k ? 'text-surface-900' : ''}`}
        title="Sort by this column"
      >
        {children}
        {sort.key === k ? (
          sort.dir === 'desc' ? <ArrowDown className="w-3 h-3 text-brand-600" /> : <ArrowUp className="w-3 h-3 text-brand-600" />
        ) : (
          <ArrowUpDown className="w-3 h-3 opacity-40" />
        )}
      </button>
    </th>
  );

  const openRegion = (name) => {
    setRegion(name);
    setView('cities');
    setSearch('');
  };

  return (
    <Modal isOpen={!!country} onClose={onClose} title={country ? `${country.name || String(country.key).toUpperCase()} · states and cities` : ''} maxWidth="max-w-4xl">
      {country && (
        <div className="space-y-4">
          {/* Search numbers for this country (List by → Country) */}
          {country.impressions !== undefined && (
          <div className="rounded-xl border border-surface-200 p-3.5">
            <p className="text-2xs font-semibold uppercase tracking-wider text-surface-400 mb-2">{source === 'bing' ? 'Bing' : 'Google Search Console'} · whole country</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                ['Impressions', num(country.impressions)],
                ['Clicks', num(country.clicks)],
                ['CTR', pct(country.ctr, 2)],
                ['Avg. position', country.position ?? '—'],
              ].map(([l, v]) => (
                <div key={l}>
                  <p className="text-xs text-surface-500">{l}</p>
                  <p className="text-lg font-semibold tabular-nums text-surface-900">{v}</p>
                </div>
              ))}
            </div>
          </div>
          )}

          <p className="flex gap-1.5 text-xs text-surface-600">
            <Info className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-brand-600" />
            {country.impressions !== undefined
              ? "Search Console doesn't report states or cities, so the breakdown below is visitors measured by GA4 on your website."
              : 'Visitors measured by GA4, by state and city.'}
          </p>

          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-surface-100 p-0.5">
                {[
                  ['regions', 'States / regions'],
                  ['cities', 'Cities'],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setView(id);
                      if (id === 'regions') {
                        setRegion('');
                        // States have no State column to sort by
                        if (sort.key === 'region') setSort({ key: 'sessions', dir: 'desc' });
                      }
                      setSearch('');
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md ${view === id ? 'bg-white text-surface-900 shadow-sm' : 'text-surface-500 hover:text-surface-800'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-lg border border-surface-200 p-0.5">
                {[
                  ['organic', 'Organic search'],
                  ['all', 'All traffic'],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setChannel(id)}
                    className={`px-2.5 py-1 text-xs rounded-md ${channel === id ? 'bg-brand-50 text-brand-700 font-semibold' : 'text-surface-500 hover:text-surface-800'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {region && view === 'cities' && (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-brand-50 text-brand-700 text-xs font-medium">
                  <MapPin className="w-3 h-3" />
                  {region}
                  <button type="button" onClick={() => setRegion('')} aria-label="Show all cities">
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-surface-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                className="input w-52 pl-8"
                placeholder={view === 'regions' ? 'Find a state…' : 'Find a city…'}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          {/* Table */}
          {q.isLoading || (q.isFetching && !d) ? (
            <div className="h-56 flex items-center justify-center gap-2.5 rounded-xl bg-surface-50 text-sm text-surface-500">
              <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
              Loading states and cities from GA4…
            </div>
          ) : q.error ? (
            <div className="flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-100 text-sm text-rose-700 p-5">
              <AlertTriangle className="w-4 h-4" />
              {q.error?.data?.error?.message || q.error?.data?.message || 'Could not load GA4 data for this country.'}
            </div>
          ) : d ? (
            <div className={q.isFetching ? 'opacity-60' : ''}>
              <p className="text-xs text-surface-500 mb-2">
                {num(d.totals.sessions)} {channel === 'organic' ? 'organic search ' : ''}sessions from {d.country.name} · {num(d.regions.length)} states/regions · {num(d.cities.length)} cities
                {d.skipped?.length ? ` · ${d.skipped.length} website${d.skipped.length === 1 ? '' : 's'} without GA4 not included` : ''}
              </p>
              <div className="max-h-[420px] overflow-y-auto border border-surface-200 rounded-xl">
                <table className="w-full text-sm">
                  <thead className="bg-surface-50 text-2xs text-surface-500 uppercase tracking-wider sticky top-0">
                    <tr>
                      <Th k="name" right={false}>{view === 'regions' ? 'State / region' : 'City'}</Th>
                      {view === 'cities' && (
                        <Th k="region" right={false}>
                          State / region
                        </Th>
                      )}
                      <Th k="users">Users</Th>
                      <Th k="sessions">Sessions</Th>
                      <Th k="share">Share</Th>
                      <Th k="engagementRate">Engaged</Th>
                      <Th k="views">Page views</Th>
                      <Th k="keyEvents">Key events</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-100">
                    {list.map((r) => {
                      const dc = view === 'cities' && DATA_CENTRES.has(r.name.toLowerCase());
                      return (
                        <tr
                          key={`${r.region || ''}|${r.name}`}
                          className={view === 'regions' ? 'cursor-pointer hover:bg-brand-50/40' : 'hover:bg-surface-50/60'}
                          onClick={view === 'regions' ? () => openRegion(r.name) : undefined}
                          title={view === 'regions' ? `Show cities in ${r.name}` : undefined}
                        >
                          <td className="px-3 py-2 text-surface-800">
                            <span className={view === 'regions' ? 'font-medium text-brand-700' : ''}>{r.name}</span>
                            {dc && (
                              <span
                                className="ml-1.5 inline-flex items-center gap-0.5 text-2xs text-amber-700 bg-amber-50 rounded px-1"
                                title="A big cloud data-centre location: visits from here are often bots or crawlers, not people"
                              >
                                <Server className="w-3 h-3" />
                                data centre
                              </span>
                            )}
                          </td>
                          {view === 'cities' && <td className="px-3 py-2 text-surface-500">{r.region}</td>}
                          <td className="px-3 py-2 text-right tabular-nums">{num(r.users)}</td>
                          <td className="px-3 py-2 text-right tabular-nums font-medium">{num(r.sessions)}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-surface-500">{d.totals.sessions ? pct((r.sessions / d.totals.sessions) * 100) : '—'}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{pct(r.engagementRate)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{num(r.views)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{num(r.keyEvents)}</td>
                        </tr>
                      );
                    })}
                    {!list.length && (
                      <tr>
                        <td colSpan={8} className="px-3 py-8 text-center text-sm text-surface-500">
                          {search ? 'Nothing matches your search.' : `No ${channel === 'organic' ? 'organic search ' : ''}visits from ${d.country.name} in GA4 for this period.`}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {view === 'regions' && d.regions.length > 0 && <p className="mt-2 text-2xs text-surface-400">Click a state to see its cities.</p>}
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
