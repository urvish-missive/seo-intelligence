// frontend/src/pages/siteTracking/OwnTrackingPage.jsx
// Own Tracking: everything our own tracking script collected for a website,
// split into sections, with graphs and filters that apply to every section,
// plus a Setup tab to install and manage the script.
// Filters, dates and the open section live in the address, so a view can be
// bookmarked or shared. Click a row in most lists to filter by it.

import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import {
  ResponsiveContainer, LineChart, Line, AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from 'recharts';
import {
  Users, Eye, Clock, Target, ArrowDownToLine, Activity, Filter, X, Plus, Loader2, ArrowUpRight, ArrowDownRight, Minus, Radar,
  LayoutDashboard, Megaphone, Globe2, FileText, MousePointerClick, ShoppingCart, Gauge, Radio, Search, Table2, Settings2,
} from 'lucide-react';
import { selectActiveWorkspace } from '../../features/auth/authSlice.js';
import { useClientWebsites } from '../../features/clients/clientFilterSlice.js';
import TrackingSetup from '../../features/siteTracking/TrackingSetup.jsx';
import {
  useGetSiteTrackingReportQuery, useGetSiteTrackingFiltersQuery, useGetSiteTrackingLiveQuery, useGetSiteTrackingStatusQuery,
} from '../../features/siteTracking/siteTrackingApi.js';
import { SERIES } from '../../theme/colors.js';

// ─── Constants ───────────────────────────────────────────────────────────────

// Categorical colours in a fixed order (validated palette, light mode). Each
// known value keeps its colour whatever the filters, so colours never move.
const OTHER = '#94a3b8';
const PREVIOUS = '#94a3b8';
const FIXED_COLORS = {
  'Organic Search': SERIES[0], Direct: SERIES[1], 'AI Assistant': SERIES[2], 'Organic Social': SERIES[3], 'Paid Search': SERIES[4],
  Email: SERIES[5], Referral: SERIES[6], 'Paid Social': SERIES[7],
  desktop: SERIES[0], mobile: SERIES[1], tablet: SERIES[2],
  New: SERIES[0], Returning: SERIES[1],
};
const colorFor = (name, i) => FIXED_COLORS[name] || SERIES[i % SERIES.length];

const SECTIONS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'acquisition', label: 'Acquisition', icon: Megaphone },
  { id: 'audience', label: 'Audience', icon: Globe2 },
  { id: 'pages', label: 'Pages & content', icon: FileText },
  { id: 'behaviour', label: 'Behaviour', icon: MousePointerClick },
  { id: 'conversions', label: 'Conversions', icon: ShoppingCart },
  { id: 'speed', label: 'Page speed', icon: Gauge },
  { id: 'live', label: 'Live', icon: Radio },
  { id: 'setup', label: 'Setup', icon: Settings2 },
];

const PRESETS = [
  { id: 'today', label: 'Today', days: 1 },
  { id: '7d', label: '7D', days: 7 },
  { id: '28d', label: '28D', days: 28 },
  { id: '30d', label: '30D', days: 30 },
  { id: '90d', label: '90D', days: 90 },
  { id: '180d', label: '6M', days: 180 },
  { id: '365d', label: '12M', days: 365 },
  { id: 'custom', label: 'Custom' },
];

// Filters offered in "Add filter" (keys match the API)
const FILTER_DEFS = [
  { key: 'channel', label: 'Channel' },
  { key: 'source', label: 'Source' },
  { key: 'medium', label: 'Medium' },
  { key: 'campaign', label: 'Campaign' },
  { key: 'referrer', label: 'Referring site' },
  { key: 'landingPage', label: 'Landing page' },
  { key: 'page', label: 'Page' },
  { key: 'pageContains', label: 'Page contains', text: true },
  { key: 'country', label: 'Country' },
  { key: 'region', label: 'Region / state' },
  { key: 'city', label: 'City' },
  { key: 'device', label: 'Device' },
  { key: 'browser', label: 'Browser' },
  { key: 'os', label: 'Operating system' },
  { key: 'language', label: 'Language' },
  { key: 'screen', label: 'Screen size' },
  { key: 'visitor', label: 'Visitor type', values: [{ value: 'new', label: 'New' }, { value: 'returning', label: 'Returning' }] },
  { key: 'contentType', label: 'Content type' },
  { key: 'contentGroup', label: 'Category' },
  { key: 'author', label: 'Author' },
];
const FILTER_KEYS = FILTER_DEFS.map((f) => f.key);
const filterLabel = (key) => FILTER_DEFS.find((f) => f.key === key)?.label || key;

// Metrics the main graph can show
const METRICS = [
  { key: 'visitors', label: 'Visitors', fmt: 'num' },
  { key: 'sessions', label: 'Sessions', fmt: 'num' },
  { key: 'pageviews', label: 'Page views', fmt: 'num' },
  { key: 'newVisitors', label: 'New visitors', fmt: 'num' },
  { key: 'actions', label: 'Key actions', fmt: 'num' },
  { key: 'avgEngagedSec', label: 'Avg. engaged time', fmt: 'sec' },
  { key: 'avgScroll', label: 'Avg. scroll depth', fmt: 'pct' },
  { key: 'rageClicks', label: 'Rage clicks', fmt: 'num' },
  { key: 'errors', label: 'JS errors', fmt: 'num' },
  { key: 'quickExits', label: 'Quick exits', fmt: 'num' },
  { key: 'purchases', label: 'Orders', fmt: 'num' },
  { key: 'revenue', label: 'Revenue', fmt: 'num' },
];

const EVENT_LABELS = {
  form: 'Form submissions', form_attempt: 'Form attempts', contact: 'Calls · email · WhatsApp', purchase: 'Orders', add_to_cart: 'Add to cart', lead: 'Leads', signup: 'Sign-ups',
  search: 'Site searches', outbound: 'Outbound clicks', download: 'Downloads', video: 'Video plays', copy: 'Text copied',
  rage: 'Rage clicks', dead: 'Dead clicks', error: 'JavaScript errors', custom: 'Custom events',
};
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const COUNTRY_NAMES = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    return null;
  }
})();
const countryName = (code) => (code && COUNTRY_NAMES ? COUNTRY_NAMES.of(code) || code : code || '—');

// ─── Helpers ─────────────────────────────────────────────────────────────────

const pad = (x) => String(x).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());
const secs = (s) => {
  if (s === null || s === undefined) return '—';
  const m = Math.floor(s / 60);
  return m ? `${m}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`;
};
const ms = (v) => (v === null || v === undefined ? '—' : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`);
const fmtMetric = (fmt, v) => (fmt === 'sec' ? secs(v) : fmt === 'pct' ? (v === null || v === undefined ? '—' : `${v}%`) : num(v));
const errText = (e) => e?.data?.message || e?.data?.error?.message || e?.message || 'Something went wrong.';
const shortDate = (d, interval) => {
  const x = new Date(`${d}T00:00:00`);
  return interval === 'month' ? x.toLocaleDateString(undefined, { month: 'short', year: '2-digit' }) : x.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

/** Keep the first `max` rows, add the rest up as "Other". */
function foldOther(rows, key, max = 6) {
  if (rows.length <= max + 1) return rows;
  const rest = rows.slice(max).reduce((a, r) => a + (r[key] || 0), 0);
  return [...rows.slice(0, max), { name: 'Other', [key]: rest, isOther: true }];
}

const cityLabel = (c) => [c.name, c.region && c.region !== c.name ? c.region : null, c.country ? countryName(c.country) : null].filter(Boolean).join(', ');

/** Required credit for the free DB-IP city database. */
const GeoCredit = () => (
  <p className="text-2xs text-surface-400 mt-2">
    City from the visitor&apos;s IP address, looked up on our server and not stored ·{' '}
    <a href="https://db-ip.com" target="_blank" rel="noreferrer" className="hover:underline">
      IP Geolocation by DB-IP
    </a>
  </p>
);

// ─── Small building blocks ───────────────────────────────────────────────────

function Change({ value, lowerIsBetter = false }) {
  if (value === null || value === undefined) return <span className="text-surface-300">—</span>;
  const flat = Math.abs(value) < 0.05;
  const good = flat ? null : value > 0 !== lowerIsBetter;
  const Icon = flat ? Minus : value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 font-medium ${good === null ? 'text-surface-500' : good ? 'text-emerald-600' : 'text-rose-600'}`}>
      <Icon className="w-3 h-3" />
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

function Card({ title, help, right, children, className = '' }) {
  return (
    <div className={`card p-4 ${className}`}>
      {(title || right) && (
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="min-w-0">
            {title && <div className="text-sm font-semibold text-surface-900">{title}</div>}
            {help && <div className="text-2xs text-surface-500">{help}</div>}
          </div>
          {right}
        </div>
      )}
      {children}
    </div>
  );
}

function Kpi({ label, value, change, lowerIsBetter, active, onClick, help, icon: Icon }) {
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      title={help}
      className={`card p-3.5 text-left w-full transition-colors ${onClick ? 'hover:border-brand-300 cursor-pointer' : ''} ${active ? 'ring-2 ring-brand-500 border-brand-300' : ''}`}
    >
      <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-surface-400">
        {Icon && <Icon className="w-3.5 h-3.5" />}
        {label}
      </div>
      <div className="text-xl font-semibold text-surface-900 mt-1 tabular-nums">{value}</div>
      <div className="text-2xs text-surface-400 mt-0.5 flex items-center gap-1">
        <Change value={change} lowerIsBetter={lowerIsBetter} /> vs previous
      </div>
    </Comp>
  );
}

const tooltipStyle = { fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0', boxShadow: '0 4px 12px rgba(15,23,42,.08)' };
const axisProps = { fontSize: 11, stroke: '#94a3b8', tickLine: false };

/** Skip the periods before the first data (e.g. before tracking was installed). */
function trimLeading(rows, hasData) {
  const i = rows.findIndex(hasData);
  return i <= 0 ? { rows, startedOn: null } : { rows: rows.slice(i), startedOn: rows[i].date };
}

const StartedNote = ({ date, interval }) =>
  date ? <p className="text-2xs text-surface-400 mt-2">Tracking data starts on {shortDate(date, interval)}; earlier days in this period had no visits recorded.</p> : null;

/** Tooltip for stacked charts: coloured rows (largest first), zeros left out, and a total. */
function StackTooltip({ active, payload, label, interval }) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((p) => Number(p.value) > 0).sort((a, b) => b.value - a.value);
  const total = rows.reduce((a, p) => a + Number(p.value), 0);
  return (
    <div className="bg-white rounded-lg border border-surface-200 shadow-md px-3 py-2 text-xs min-w-[160px]">
      <div className="font-semibold text-surface-900 mb-1">{shortDate(label, interval)}</div>
      {rows.length === 0 ? (
        <div className="text-surface-400">No visits</div>
      ) : (
        <>
          {rows.map((p) => (
            <div key={p.dataKey} className="flex items-center gap-2 py-0.5">
              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: p.color || p.payload?.fill }} />
              <span className="text-surface-600 flex-1">{p.name}</span>
              <span className="tabular-nums font-medium text-surface-900">{num(p.value)}</span>
            </div>
          ))}
          {rows.length > 1 && (
            <div className="flex justify-between border-t border-surface-100 mt-1 pt-1">
              <span className="text-surface-500">Total</span>
              <span className="tabular-nums font-semibold text-surface-900">{num(total)}</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Horizontal bars; click a row to filter by it. */
function BarList({ rows, valueKey = 'sessions', valueLabel = 'Sessions', onPick, format = num, nameFormat, limit = 8, color = SERIES[0], extra }) {
  const [all, setAll] = useState(false);
  if (!rows?.length) return <p className="text-xs text-surface-400 py-4">No data for this selection.</p>;
  const list = all ? rows : rows.slice(0, limit);
  const max = Math.max(1, ...rows.map((r) => r[valueKey] || 0));
  const total = rows.reduce((a, r) => a + (r[valueKey] || 0), 0);
  return (
    <div>
      <div className="flex justify-between text-2xs uppercase tracking-wider text-surface-400 mb-1.5">
        <span>{onPick ? 'Click to filter' : ''}</span>
        <span>{valueLabel}</span>
      </div>
      <div className="space-y-1">
        {list.map((r, i) => {
          const name = r.name ?? r.path ?? r.label;
          const Row = onPick ? 'button' : 'div';
          return (
            <Row
              key={`${name}-${i}`}
              type={onPick ? 'button' : undefined}
              onClick={onPick ? () => onPick(name) : undefined}
              className={`relative w-full flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-xs text-left ${onPick ? 'hover:bg-surface-50 group' : ''}`}
              title={onPick ? `Filter by ${name}` : String(name)}
            >
              <span className="absolute inset-y-0.5 left-0 rounded-md opacity-15" style={{ width: `${Math.max(1.5, ((r[valueKey] || 0) / max) * 100)}%`, background: color }} />
              <span className="relative truncate text-surface-800 group-hover:text-brand-700">{nameFormat ? nameFormat(name, r) : name || '—'}</span>
              <span className="relative flex items-center gap-3 tabular-nums text-surface-700 whitespace-nowrap">
                {extra && <span className="text-surface-400">{extra(r)}</span>}
                <span>{format(r[valueKey])}</span>
                <span className="text-surface-400 w-10 text-right">{total ? `${Math.round(((r[valueKey] || 0) / total) * 100)}%` : ''}</span>
              </span>
            </Row>
          );
        })}
      </div>
      {rows.length > limit && (
        <button type="button" className="mt-1 text-2xs text-brand-700 hover:underline" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

/** Donut with a legend that names every slice (identity never by colour alone). */
function Donut({ rows, valueKey = 'sessions', onPick, height = 190 }) {
  const data = foldOther((rows || []).filter((r) => r[valueKey] > 0), valueKey);
  const total = data.reduce((a, r) => a + r[valueKey], 0);
  if (!total) return <p className="text-xs text-surface-400 py-4">No data for this selection.</p>;
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-3">
      <div style={{ width: height, height }} className="flex-shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey={valueKey} nameKey="name" innerRadius="58%" outerRadius="95%" paddingAngle={1.5} stroke="#fff" strokeWidth={2} isAnimationActive={false}>
              {data.map((r, i) => (
                <Cell
                  key={r.name}
                  fill={r.isOther ? OTHER : colorFor(r.name, i)}
                  cursor={onPick && !r.isOther ? 'pointer' : 'default'}
                  onClick={() => onPick && !r.isOther && onPick(r.name)}
                />
              ))}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => [`${num(v)} (${Math.round((v / total) * 100)}%)`, n]} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="flex-1 min-w-[200px] space-y-1">
        {data.map((r, i) => (
          <li key={r.name}>
            <button
              type="button"
              disabled={!onPick || r.isOther}
              onClick={() => onPick?.(r.name)}
              className="w-full flex items-center justify-between gap-2 text-xs rounded px-1.5 py-1 hover:bg-surface-50 disabled:hover:bg-transparent text-left"
            >
              <span className="flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ background: r.isOther ? OTHER : colorFor(r.name, i) }} />
                <span className="truncate text-surface-800" title={r.name}>{r.name}</span>
              </span>
              <span className="tabular-nums text-surface-600 whitespace-nowrap">
                {num(r[valueKey])} <span className="text-surface-400">· {Math.round((r[valueKey] / total) * 100)}%</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Vertical bars for a distribution (one series, so no legend). */
function DistBars({ rows, valueKey, label, color = SERIES[0], height = 200 }) {
  const total = (rows || []).reduce((a, r) => a + (r[valueKey] || 0), 0);
  if (!total) return <p className="text-xs text-surface-400 py-4">No data for this selection.</p>;
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 16, right: 4, left: 0, bottom: 0 }} barCategoryGap="18%">
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
          <XAxis dataKey="name" {...axisProps} interval={0} />
          <YAxis {...axisProps} axisLine={false} width={40} allowDecimals={false} />
          <Tooltip contentStyle={tooltipStyle} cursor={{ fill: '#f8fafc' }} formatter={(v) => [`${num(v)} (${Math.round((v / total) * 100)}%)`, label]} />
          <Bar dataKey={valueKey} fill={color} radius={[4, 4, 0, 0]} isAnimationActive={false} label={{ position: 'top', fontSize: 10, fill: '#64748b', formatter: (v) => (v ? `${Math.round((v / total) * 100)}%` : '') }} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function Heatmap({ cells }) {
  const grid = useMemo(() => {
    const g = Array.from({ length: 7 }, () => Array(24).fill(0));
    for (const c of cells || []) g[c.weekday][c.hour] += c.pageviews;
    return g;
  }, [cells]);
  const max = Math.max(1, ...grid.flat());
  return (
    <div className="overflow-x-auto">
      <table className="text-2xs">
        <thead>
          <tr>
            <th />
            {Array.from({ length: 24 }, (_, h) => (
              <th key={h} className="font-normal text-surface-400 w-6">
                {h % 3 === 0 ? h : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <tr key={d}>
              <td className="pr-2 text-surface-500">{WEEKDAYS[d]}</td>
              {grid[d].map((v, h) => (
                <td key={h} className="p-0.5">
                  <div
                    className="w-5 h-5 rounded-sm"
                    title={`${WEEKDAYS[d]} ${pad(h)}:00 – ${num(v)} page views`}
                    style={{ background: v ? `rgba(95, 56, 220, ${0.12 + (v / max) * 0.88})` : '#f1f5f9' }}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center gap-2 mt-2 text-2xs text-surface-500">
        Fewer
        <span className="h-2 w-24 rounded" style={{ background: 'linear-gradient(90deg, rgba(37,125,224,.12), rgba(37,125,224,1))' }} />
        More page views
      </div>
    </div>
  );
}

/** Sortable table with a search box. */
function DataTable({ rows, columns, searchKey, onPick, pickKey, empty = 'No data for this selection.', initialSort }) {
  const [sort, setSort] = useState(initialSort || { key: columns[1]?.key, dir: 'desc' });
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(25);
  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    const filtered = term ? rows.filter((r) => String(r[searchKey] ?? '').toLowerCase().includes(term) || String(r.title ?? '').toLowerCase().includes(term)) : rows;
    return [...filtered].sort((a, b) => {
      const x = a[sort.key] ?? -Infinity;
      const y = b[sort.key] ?? -Infinity;
      return (typeof x === 'string' ? x.localeCompare(y) : x - y) * (sort.dir === 'asc' ? 1 : -1);
    });
  }, [rows, q, sort, searchKey]);
  return (
    <div>
      {searchKey && (
        <div className="relative w-full sm:w-72 mb-3">
          <Search className="w-3.5 h-3.5 text-surface-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input className="input w-full pl-8 text-xs" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}
      {!list.length ? (
        <p className="text-xs text-surface-400 py-4">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-surface-50 text-2xs uppercase tracking-wider text-surface-500">
              <tr>
                {columns.map((c, i) => (
                  <th key={c.key} className={`font-semibold px-3 py-2 whitespace-nowrap ${i === 0 ? 'text-left' : 'text-right'}`} title={c.help}>
                    <button
                      type="button"
                      className="uppercase tracking-wider hover:text-surface-800"
                      onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key && s.dir === 'desc' ? 'asc' : 'desc' }))}
                    >
                      {c.label}
                      {sort.key === c.key ? (sort.dir === 'desc' ? ' ↓' : ' ↑') : ''}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100">
              {list.slice(0, limit).map((r, idx) => (
                <tr key={idx} className="hover:bg-surface-50/70">
                  {columns.map((c, i) => (
                    <td key={c.key} className={`px-3 py-2 ${i === 0 ? 'text-left max-w-[360px]' : 'text-right tabular-nums whitespace-nowrap text-surface-700'}`}>
                      {i === 0 && onPick ? (
                        <button type="button" className="text-left w-full truncate text-surface-800 hover:text-brand-700" title={`Filter by ${r[pickKey]}`} onClick={() => onPick(r[pickKey])}>
                          {c.render ? c.render(r) : r[c.key]}
                        </button>
                      ) : c.render ? (
                        c.render(r)
                      ) : c.format ? (
                        c.format(r[c.key], r)
                      ) : (
                        num(r[c.key])
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.length > limit && (
        <button type="button" className="mt-2 text-2xs text-brand-700 hover:underline" onClick={() => setLimit((l) => l + 50)}>
          Show more ({list.length - limit} left)
        </button>
      )}
    </div>
  );
}

// ─── Filter bar ──────────────────────────────────────────────────────────────

function AddFilter({ options, active, onAdd }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const def = FILTER_DEFS.find((f) => f.key === key);
  const values = def?.values || (options?.[key] || []).map((o) => ({ value: o.value, label: key === 'country' ? `${countryName(o.value)} (${o.value})` : o.value, sessions: o.sessions }));
  const close = () => {
    setOpen(false);
    setKey('');
    setValue('');
  };
  return (
    <div className="relative">
      <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen((v) => !v)}>
        <Plus className="w-3.5 h-3.5" /> Add filter
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={close} />
          <div className="absolute z-40 mt-1 left-0 w-80 card p-3 shadow-lg space-y-2">
            <label className="block">
              <span className="block text-2xs font-semibold uppercase tracking-wider text-surface-500 mb-1">Filter by</span>
              <select
                className="input w-full"
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                  setValue('');
                }}
                autoFocus
              >
                <option value="">Choose…</option>
                {FILTER_DEFS.filter((f) => !active[f.key]).map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            {def && (
              <label className="block">
                <span className="block text-2xs font-semibold uppercase tracking-wider text-surface-500 mb-1">{def.text ? 'Text in the address' : 'Value'}</span>
                {def.text ? (
                  <input className="input w-full" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. /blog/" />
                ) : values.length ? (
                  <select className="input w-full" value={value} onChange={(e) => setValue(e.target.value)}>
                    <option value="">Choose…</option>
                    {values.map((v) => (
                      <option key={v.value} value={v.value}>
                        {v.label || v.value}
                        {v.sessions ? ` (${num(v.sessions)})` : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-xs text-surface-400">No values in this period.</p>
                )}
              </label>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn-ghost btn-sm" onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={!key || !value.trim()}
                onClick={() => {
                  onAdd(key, value.trim());
                  close();
                }}
              >
                Apply
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Sections ────────────────────────────────────────────────────────────────

function TrendCard({ r, metric, setMetric, compare, title = 'Trend', chartType, setChartType }) {
  const m = METRICS.find((x) => x.key === metric) || METRICS[0];
  const { rows: data, startedOn } = trimLeading(
    r.trend.map((p, i) => ({ date: p.date, current: p[m.key], previous: r.trendPrevious[i]?.[m.key] ?? null, prevDate: r.trendPrevious[i]?.date, sessions: p.sessions })),
    (row) => row.sessions > 0 || (compare && row.previous)
  );
  const Chart = chartType === 'bar' ? BarChart : chartType === 'line' ? LineChart : AreaChart;
  return (
    <Card
      title={title}
      help={`${m.label} by ${r.interval}${compare ? `, compared with ${r.range.previous.startDate} → ${r.range.previous.endDate}` : ''}`}
      right={
        <div className="flex flex-wrap gap-2 justify-end">
          <select className="input text-xs py-1" value={metric} onChange={(e) => setMetric(e.target.value)} aria-label="Metric">
            {METRICS.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
          </select>
          <div className="inline-flex rounded-lg border border-surface-200 p-0.5 bg-surface-50">
            {['area', 'line', 'bar'].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setChartType(t)}
                className={`px-2 py-1 text-2xs font-medium rounded-md capitalize ${chartType === t ? 'bg-brand-600 text-white shadow-sm' : 'text-surface-500'}`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <Chart data={data} margin={{ top: 5, right: 8, left: 0, bottom: 0 }} {...(chartType === 'bar' ? { maxBarSize: 40 } : {})}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
            <XAxis dataKey="date" {...axisProps} tickFormatter={(d) => shortDate(d, r.interval)} minTickGap={24} />
            <YAxis {...axisProps} axisLine={false} width={44} allowDecimals={m.fmt !== 'num'} tickFormatter={(v) => (m.fmt === 'sec' ? secs(v) : num(v))} />
            <Tooltip
              contentStyle={tooltipStyle}
              labelFormatter={(d, items) => {
                const prev = items?.[0]?.payload?.prevDate;
                return `${shortDate(d, r.interval)}${compare && prev ? `  vs  ${shortDate(prev, r.interval)}` : ''}`;
              }}
              formatter={(v, n) => [fmtMetric(m.fmt, v), n]}
            />
            {compare && <Legend wrapperStyle={{ fontSize: 12 }} />}
            {chartType === 'bar' ? (
              <>
                {compare && <Bar dataKey="previous" name="Previous period" fill="#cbd5e1" radius={[4, 4, 0, 0]} isAnimationActive={false} />}
                <Bar dataKey="current" name="This period" fill={SERIES[0]} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </>
            ) : chartType === 'line' ? (
              <>
                {compare && <Line dataKey="previous" name="Previous period" stroke={PREVIOUS} strokeDasharray="4 4" strokeWidth={2} dot={false} isAnimationActive={false} />}
                <Line dataKey="current" name="This period" stroke={SERIES[0]} strokeWidth={2} dot={data.length < 20 ? { r: 3 } : false} activeDot={{ r: 5 }} isAnimationActive={false} />
              </>
            ) : (
              <>
                {compare && <Area dataKey="previous" name="Previous period" stroke={PREVIOUS} strokeDasharray="4 4" strokeWidth={2} fill="none" isAnimationActive={false} />}
                <Area dataKey="current" name="This period" stroke={SERIES[0]} strokeWidth={2} fill={SERIES[0]} fillOpacity={0.12} isAnimationActive={false} />
              </>
            )}
          </Chart>
        </ResponsiveContainer>
      </div>
      <StartedNote date={startedOn} interval={r.interval} />
    </Card>
  );
}

function ChannelTrend({ r }) {
  const { data, channels, startedOn } = useMemo(() => {
    const totals = new Map();
    for (const x of r.channelTrend) totals.set(x.channel, (totals.get(x.channel) || 0) + x.sessions);
    const top = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
    const shown = top.length > 6 ? top.slice(0, 5) : top;
    const names = top.length > 6 ? [...shown, 'Other'] : shown;
    const byDate = new Map(r.trend.map((p) => [p.date, Object.fromEntries([['date', p.date], ...names.map((c) => [c, 0])])]));
    for (const x of r.channelTrend) {
      const row = byDate.get(x.date);
      if (row) row[shown.includes(x.channel) ? x.channel : 'Other'] += x.sessions;
    }
    const all = [...byDate.values()];
    const trimmed = trimLeading(all, (row) => names.some((c) => row[c] > 0));
    return { data: trimmed.rows, channels: names, startedOn: trimmed.startedOn };
  }, [r]);
  if (!channels.length) return <p className="text-xs text-surface-400 py-4">No data for this selection.</p>;
  return (
    <>
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 5, right: 8, left: 0, bottom: 0 }} barCategoryGap={data.length > 40 ? '10%' : '25%'} maxBarSize={56}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
            <XAxis dataKey="date" {...axisProps} tickFormatter={(d) => shortDate(d, r.interval)} minTickGap={24} />
            <YAxis {...axisProps} axisLine={false} width={40} allowDecimals={false} />
            <Tooltip cursor={{ fill: '#f8fafc' }} content={<StackTooltip interval={r.interval} />} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {channels.map((c, i) => (
              <Bar
                key={c}
                dataKey={c}
                name={c}
                stackId="1"
                fill={c === 'Other' ? OTHER : colorFor(c, i)}
                stroke="#fff"
                strokeWidth={1}
                radius={i === channels.length - 1 ? [3, 3, 0, 0] : 0}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <StartedNote date={startedOn} interval={r.interval} />
    </>
  );
}

/** Form submissions: each sent form once, and how it was confirmed. */
function FormSubmissions({ stats, onPickPage }) {
  if (!stats) return null;
  const pluginSent = stats.browser + stats.both;
  const notSent = Math.max(0, stats.attempts - pluginSent);
  const parts = [
    { key: 'server', label: 'Confirmed by the website server', value: stats.server, color: SERIES[2], help: 'The form plugin saved the entry (passed its checks and spam protection) and the WordPress plugin reported it' },
    { key: 'browser', label: 'Confirmed by the form plugin', value: stats.browser, color: SERIES[0], help: 'The form plugin showed its “sent” message in the browser' },
    { key: 'submitOnly', label: 'Submitted (other forms)', value: stats.submitOnly, color: SERIES[3], help: 'Forms not built with a known form plugin: counted once per valid submit, repeat clicks ignored' },
    { key: 'older', label: 'Before exact counting', value: stats.older, color: OTHER, help: 'Recorded before exact form counting, when every click on Submit counted' },
  ].filter((p) => p.value > 0);
  return (
    <Card title="Form submissions" help="Each form that was actually sent counts once: failed checks, spam blocks and double clicks don't count">
      <div className="flex flex-wrap items-end gap-x-8 gap-y-3 mb-3">
        <div>
          <div className="text-3xl font-semibold text-surface-900 tabular-nums">{num(stats.total)}</div>
          <div className="text-2xs text-surface-500">forms sent</div>
        </div>
        {stats.attempts > 0 && (
          <div>
            <div className="text-lg font-semibold text-surface-900 tabular-nums">{pluginSent && stats.attempts ? `${Math.min(100, Math.round((pluginSent / stats.attempts) * 100))}%` : '—'}</div>
            <div className="text-2xs text-surface-500" title="Sent ÷ times someone pressed Submit on a plugin form">success rate · {num(notSent)} not sent</div>
          </div>
        )}
      </div>
      {stats.total > 0 && (
        <div className="flex h-2.5 rounded-full overflow-hidden gap-0.5 mb-2" role="img" aria-label="How form submissions were confirmed">
          {parts.map((p) => (
            <div key={p.key} style={{ width: `${(p.value / stats.total) * 100}%`, background: p.color }} />
          ))}
        </div>
      )}
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1 mb-4">
        {parts.map((p) => (
          <div key={p.key} className="flex items-center gap-2 text-xs" title={p.help}>
            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: p.color }} />
            <span className="text-surface-600 flex-1">{p.label}</span>
            <span className="tabular-nums font-medium text-surface-900">{num(p.value)}</span>
          </div>
        ))}
      </div>
      {stats.unlinked > 0 && (
        <p className="text-2xs text-surface-500 mb-3">
          {num(stats.unlinked)} sent from browsers where the tracking script didn&apos;t run (blocked, or before cookie consent): counted here, but not linked to a visit or channel.
        </p>
      )}
      {stats.total > 0 && stats.server === 0 && (
        <p className="text-2xs text-amber-700 bg-amber-50 rounded px-2 py-1.5 mb-3">
          No server confirmations yet. On WordPress, install the latest plugin from the Setup tab (version 1.1) so each entry is also confirmed by the website server.
        </p>
      )}
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2">
          <DataTable
            rows={stats.byForm}
            columns={[
              { key: 'name', label: 'Form', render: (x) => <span className="block truncate max-w-[260px]" title={x.name}>{x.name}</span> },
              { key: 'submissions', label: 'Sent' },
              { key: 'server', label: 'Server ✓' },
              { key: 'browser', label: 'Plugin ✓' },
              { key: 'plugin', label: 'Built with', render: (x) => <span className="text-surface-500">{x.plugin || (x.submitOnly ? 'Other form' : '—')}</span> },
              { key: 'lastAt', label: 'Last', format: (v) => (v ? new Date(v).toLocaleDateString() : '—') },
            ]}
            searchKey="name"
            initialSort={{ key: 'submissions', dir: 'desc' }}
            empty="No forms sent in this period."
          />
        </div>
        <div>
          <div className="text-2xs font-semibold uppercase tracking-wider text-surface-400 mb-2">Sent from page</div>
          <BarList rows={stats.byPage} valueKey="submissions" valueLabel="Sent" onPick={onPickPage} color={SERIES[5]} />
        </div>
      </div>
    </Card>
  );
}

/** "Dark traffic": visits whose real source was hidden from the referrer. */
function DarkTraffic({ r, onPickPage, onPickSource }) {
  const d = r.dark;
  if (!d) return null;
  const total = r.totals.sessions || 0;
  const parts = [
    { name: 'Typed or bookmarked', value: d.typed, color: SERIES[1], help: 'Direct visits that started on the home page' },
    { name: 'Likely shared link', value: d.likelyShared, color: SERIES[7], help: 'Direct visits that started on a deeper page: probably a link from Slack, a DM, Claude, Vimeo… that hid where it came from' },
    { name: 'Recovered from apps', value: d.recoveredFromApps, color: SERIES[2], help: 'Opened in TikTok, Instagram, Facebook, LinkedIn… with no referrer. GA4 would show these as Direct' },
  ];
  const sum = parts.reduce((a, p) => a + p.value, 0);
  return (
    <Card
      title="Dark traffic"
      help="Visits whose source an app or browser hid. GA4 counts all of these as Direct; studies put it at about 1 in 5 visits."
    >
      <div className="grid sm:grid-cols-3 gap-3 mb-4">
        {parts.map((p) => (
          <div key={p.name} className="rounded-xl border border-surface-200 p-3" title={p.help}>
            <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-surface-500">
              <span className="w-2.5 h-2.5 rounded-sm" style={{ background: p.color }} />
              {p.name}
            </div>
            <div className="text-xl font-semibold text-surface-900 tabular-nums mt-1">{num(p.value)}</div>
            <div className="text-2xs text-surface-500">{total ? `${((p.value / total) * 100).toFixed(1)}% of all visits` : '—'}</div>
          </div>
        ))}
      </div>
      {sum > 0 && (
        <div className="flex h-3 w-full rounded-full overflow-hidden gap-0.5 mb-1" role="img" aria-label={parts.map((p) => `${p.name}: ${p.value}`).join(', ')}>
          {parts.filter((p) => p.value > 0).map((p) => (
            <div key={p.name} style={{ width: `${(p.value / sum) * 100}%`, background: p.color }} title={`${p.name}: ${num(p.value)}`} />
          ))}
        </div>
      )}
      <p className="text-2xs text-surface-500 mb-4">
        {d.likelySharedActions > 0 && `Likely shared visits led to ${num(d.likelySharedActions)} key actions. `}
        Tip: add UTM tags to links you share in Slack, newsletters, bios and DMs so these visits get the right source.
      </p>
      <div className="grid lg:grid-cols-2 gap-6">
        <div>
          <div className="text-xs font-semibold text-surface-800 mb-1">Pages people reach through shared links</div>
          <BarList rows={d.pages} onPick={onPickPage} color={SERIES[7]} extra={(x) => (x.actions ? `${x.actions} actions` : '')} />
        </div>
        <div>
          <div className="text-xs font-semibold text-surface-800 mb-1">Recovered from in-app browsers</div>
          <BarList rows={d.apps} onPick={onPickSource} color={SERIES[2]} />
        </div>
      </div>
    </Card>
  );
}

const pageColumns = [
  {
    key: 'path',
    label: 'Page',
    render: (p) => (
      <span>
        <span className="block truncate">{p.path}</span>
        {p.title && <span className="block text-2xs text-surface-400 truncate">{p.title}</span>}
      </span>
    ),
  },
  { key: 'pageviews', label: 'Views' },
  { key: 'visitors', label: 'Visitors' },
  { key: 'avgEngagedSec', label: 'Avg. time', format: secs },
  { key: 'avgScroll', label: 'Scroll', format: (v) => `${v ?? 0}%` },
  { key: 'entries', label: 'Entries' },
  { key: 'exitRate', label: 'Exit rate', format: (v) => `${v}%` },
  { key: 'actions', label: 'Actions', help: 'Form submissions + call / email / WhatsApp clicks' },
  { key: 'rageClicks', label: 'Rage' },
  { key: 'deadClicks', label: 'Dead' },
  { key: 'errors', label: 'Errors' },
  { key: 'lcpMs', label: 'LCP', format: ms },
];

const sessionCols = [
  { key: 'name', label: 'Name' },
  { key: 'sessions', label: 'Sessions' },
  { key: 'visitors', label: 'Visitors' },
  { key: 'pageviews', label: 'Views' },
  { key: 'avgEngagedSec', label: 'Avg. time', format: secs },
  { key: 'actions', label: 'Actions' },
];

function Vital({ label, value, good, rating, help }) {
  const tone = { good: 'bg-emerald-50 text-emerald-800', ok: 'bg-amber-50 text-amber-800', poor: 'bg-rose-50 text-rose-800' }[rating] || 'bg-surface-50 text-surface-600';
  const word = { good: 'Good', ok: 'Needs work', poor: 'Poor' }[rating];
  return (
    <div className={`rounded-xl p-3 ${tone}`} title={help}>
      <div className="text-2xs font-semibold uppercase tracking-wider opacity-80">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      <div className="text-2xs opacity-80">
        {word || 'No data'}
        {good !== undefined && word ? ` · ${good}% of loads good` : ''}
      </div>
    </div>
  );
}
const rate = (v, goodMax, poorMin) => (v === null || v === undefined ? null : v <= goodMax ? 'good' : v >= poorMin ? 'poor' : 'ok');

/** Compact "Right now" panel for the Overview: who is on the site, where from, on which page. */
function LiveNow({ workspaceId, websiteId, onOpen }) {
  const { data } = useGetSiteTrackingLiveQuery({ workspaceId, websiteId }, { pollingInterval: 15000, skipPollingIfUnfocused: true });
  const live = data?.data;
  const fresh = (v) => Date.now() - new Date(v.updatedAt || v.ts).getTime() < 5 * 60 * 1000;
  const place = (v) => [v.city, countryName(v.country)].filter((x) => x && x !== '—').join(', ') || 'Unknown location';
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            {live?.activeVisitors > 0 && <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />}
            <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${live?.activeVisitors > 0 ? 'bg-emerald-500' : 'bg-surface-300'}`} />
          </span>
          Right now
        </span>
      }
      help="Last 5 minutes · updates every 15 s"
      right={
        <button type="button" className="text-2xs text-brand-700 hover:underline whitespace-nowrap" onClick={onOpen}>
          Open Live →
        </button>
      }
    >
      {!live ? (
        <div className="h-40 flex items-center justify-center text-xs text-surface-400">
          <Loader2 className="w-4 h-4 animate-spin" />
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <div className="text-4xl font-semibold text-surface-900 tabular-nums leading-none">{live.activeVisitors}</div>
            <div className="text-xs text-surface-500 mt-1">
              visitor{live.activeVisitors === 1 ? '' : 's'} on the website · {live.activePageviews} page view{live.activePageviews === 1 ? '' : 's'}
            </div>
          </div>
          {(live.cities?.length > 0 || live.countries?.length > 0) && (
            <div>
              <div className="text-2xs font-semibold uppercase tracking-wider text-surface-400 mb-1">Where from</div>
              <div className="flex flex-wrap gap-1.5">
                {(live.cities?.length ? live.cities.map((c) => ({ key: c.name, label: [c.name, c.country].filter(Boolean).join(', '), visitors: c.visitors })) : live.countries.map((c) => ({ key: c.name || 'unknown', label: countryName(c.name), visitors: c.visitors }))).map((c) => (
                  <span key={c.key} className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2 py-0.5 text-xs text-surface-700">
                    {c.label} <span className="tabular-nums text-surface-500">{c.visitors}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
          {live.pages.length > 0 && (
            <div>
              <div className="text-2xs font-semibold uppercase tracking-wider text-surface-400 mb-1">On these pages</div>
              <BarList rows={live.pages} valueKey="visitors" valueLabel="Visitors" limit={4} color={SERIES[2]} />
            </div>
          )}
          <div>
            <div className="text-2xs font-semibold uppercase tracking-wider text-surface-400 mb-1">Latest visits</div>
            <div className="divide-y divide-surface-100">
              {live.recent.slice(0, 5).map((v, i) => (
                <div key={i} className="py-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-surface-800 flex items-center gap-1.5" title={v.path}>
                      {fresh(v) && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" title="Active now" />}
                      {v.title || v.path}
                    </span>
                    <span className="text-2xs text-surface-400 whitespace-nowrap">{new Date(v.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                  <div className="text-2xs text-surface-500 truncate">
                    {place(v)} · {v.device} · {v.entry ? v.source : 'next page'}
                  </div>
                </div>
              ))}
              {!live.recent.length && <p className="text-xs text-surface-400 py-2">No visits yet.</p>}
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

function LiveSection({ workspaceId, websiteId }) {
  const { data, isLoading } = useGetSiteTrackingLiveQuery({ workspaceId, websiteId }, { pollingInterval: 15000, skipPollingIfUnfocused: true });
  const live = data?.data;
  if (isLoading || !live) return <div className="card h-40 flex items-center justify-center text-sm text-surface-500">Loading…</div>;
  return (
    <div className="grid lg:grid-cols-3 gap-4">
      <Card title="Right now" help="Visitors active in the last 5 minutes · updates every 15 s">
        <div className="text-4xl font-semibold text-surface-900 tabular-nums">{live.activeVisitors}</div>
        <div className="text-xs text-surface-500 mb-4">visitors · {live.activePageviews} page views</div>
        <BarList rows={live.pages} valueKey="visitors" valueLabel="Visitors" />
      </Card>
      <Card title="Latest page views" className="lg:col-span-2">
        <div className="divide-y divide-surface-100 max-h-[420px] overflow-y-auto">
          {live.recent.map((v, i) => (
            <div key={i} className="py-2 text-xs flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-surface-800">{v.title || v.path}</div>
                <div className="text-2xs text-surface-500 truncate">
                  {v.path} · {v.entry ? `${v.channel} (${v.source})` : 'next page'} · {[v.city, countryName(v.country)].filter(Boolean).join(', ')} · {v.device} · {v.browser}
                </div>
              </div>
              <div className="text-right text-2xs text-surface-500 whitespace-nowrap">
                {new Date(v.ts).toLocaleTimeString()}
                <div>
                  {v.engagedSec}s · {v.maxScroll}%
                </div>
              </div>
            </div>
          ))}
          {!live.recent.length && <p className="text-xs text-surface-400 py-4">No visits yet.</p>}
        </div>
      </Card>
      <Card title="Latest interactions" className="lg:col-span-3">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6">
          {live.events.map((e, i) => (
            <div key={i} className="py-1.5 text-xs border-b border-surface-100 flex justify-between gap-2">
              <span className="truncate">
                <span className="font-medium text-surface-700">{EVENT_LABELS[e.type] || e.type}</span> <span className="text-surface-500">{e.label}</span>
              </span>
              <span className="text-2xs text-surface-400 whitespace-nowrap">{new Date(e.ts).toLocaleTimeString()}</span>
            </div>
          ))}
          {!live.events.length && <p className="text-xs text-surface-400 py-4">No interactions yet.</p>}
        </div>
      </Card>
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function OwnTrackingPage() {
  const workspace = useSelector(selectActiveWorkspace);
  const workspaceId = workspace?.id;
  const { websites, isLoading: websitesLoading } = useClientWebsites(workspaceId);
  const statusQ = useGetSiteTrackingStatusQuery(workspaceId, { skip: !workspaceId });
  const tracked = useMemo(() => new Set((statusQ.data?.data || []).filter((s) => s.lastSeenAt).map((s) => s.websiteId)), [statusQ.data]);

  const [params, setParams] = useSearchParams();
  const set = (patch) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === undefined || v === '') next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true }
    );

  // Website: from the address, else the first one with data, else the first
  const sortedSites = useMemo(() => [...websites].sort((a, b) => Number(tracked.has(b.id)) - Number(tracked.has(a.id))), [websites, tracked]);
  const websiteId = params.get('site') && websites.some((w) => w.id === params.get('site')) ? params.get('site') : sortedSites[0]?.id || '';
  const section = SECTIONS.some((s) => s.id === params.get('section')) ? params.get('section') : 'overview';
  const preset = PRESETS.some((p) => p.id === params.get('range')) ? params.get('range') : '30d';
  const today = ymd(new Date());
  const from = params.get('from') || ymd(new Date(Date.now() - 29 * 864e5));
  const to = params.get('to') || today;
  const interval = ['day', 'week', 'month'].includes(params.get('interval')) ? params.get('interval') : '';
  const compare = params.get('compare') !== '0';
  const metric = METRICS.some((m) => m.key === params.get('metric')) ? params.get('metric') : 'visitors';
  const chartType = ['area', 'line', 'bar'].includes(params.get('chart')) ? params.get('chart') : 'area';
  const filters = useMemo(() => Object.fromEntries(FILTER_KEYS.filter((k) => params.get(k)).map((k) => [k, params.get(k)])), [params]);

  const range = useMemo(() => {
    if (preset === 'custom' && from <= to) return { startDate: from, endDate: to };
    const p = PRESETS.find((x) => x.id === preset);
    return { startDate: ymd(new Date(Date.now() - ((p?.days || 30) - 1) * 864e5)), endDate: today };
  }, [preset, from, to, today]);

  const skip = !workspaceId || !websiteId;
  const reportQ = useGetSiteTrackingReportQuery({ workspaceId, websiteId, ...range, ...(interval ? { interval } : {}), ...filters }, { skip });
  const optionsQ = useGetSiteTrackingFiltersQuery({ workspaceId, websiteId, ...range }, { skip });
  const r = reportQ.data?.data;
  const t = r?.totals;
  const c = r?.compare || {};
  const addFilter = (key, value) => set({ [key]: value });
  const pick = (key) => (value) => value && value !== 'Other' && addFilter(key, value);
  const site = websites.find((w) => w.id === websiteId);
  const activeFilters = Object.entries(filters);

  const kpis = t && [
    { key: 'visitors', label: 'Visitors', icon: Users, value: num(t.visitors), change: c.visitors, metric: 'visitors' },
    { key: 'sessions', label: 'Sessions', icon: Activity, value: num(t.sessions), change: c.sessions, metric: 'sessions' },
    { key: 'pageviews', label: 'Page views', icon: Eye, value: num(t.pageviews), change: c.pageviews, metric: 'pageviews' },
    { key: 'engaged', label: 'Engaged time / visit', icon: Clock, value: secs(t.avgEngagedSec), change: c.avgEngagedSec, metric: 'avgEngagedSec' },
    { key: 'bounce', label: 'Bounce rate', value: t.bounceRate === null ? '—' : `${t.bounceRate}%`, change: c.bounceRate, lowerIsBetter: true, help: 'Visits with one page and under 10 s of engagement' },
    { key: 'scroll', label: 'Avg. scroll', icon: ArrowDownToLine, value: t.avgScroll === null ? '—' : `${t.avgScroll}%`, change: c.avgScroll, metric: 'avgScroll' },
    { key: 'actions', label: 'Key actions', icon: Target, value: num(t.keyActions), change: c.keyActions, metric: 'actions', help: 'Forms + calls/emails/WhatsApp + orders + leads' },
    { key: 'conv', label: 'Conversion rate', value: t.conversionRate === null ? '—' : `${t.conversionRate}%`, change: c.conversionRate, help: 'Visits with at least one key action' },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-surface-900 flex items-center gap-2">
            <Radar className="w-5 h-5 text-brand-600" /> Own Tracking
          </h1>
          <p className="text-sm text-surface-500 mt-1">
            Visits collected by our own script on the website, so these numbers don&apos;t depend on GA4 or Clarity. Filters apply to every section.
          </p>
        </div>
        <div className="flex items-end gap-2">
          <label className="block">
            <span className="block text-xs font-medium text-surface-700 mb-1">Website</span>
            <select className="input min-w-[240px]" value={websiteId} onChange={(e) => set({ site: e.target.value })} disabled={!websites.length}>
              {!websites.length && <option value="">{websitesLoading ? 'Loading…' : 'No websites yet'}</option>}
              {sortedSites.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.domain}
                  {tracked.has(w.id) ? '' : ' (not connected)'}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn-ghost btn-sm" title="Install and settings" onClick={() => set({ section: 'setup' })}>
            <Settings2 className="w-4 h-4" /> Setup
          </button>
        </div>
      </div>

      {/* Controls: dates, grouping, compare, then filters (above the sections) */}
      {section !== 'setup' && (
        <div className="card px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="inline-flex max-w-full flex-wrap rounded-lg border border-surface-200 p-0.5 bg-surface-50">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={preset === p.id}
                  onClick={() => set({ range: p.id === '30d' ? null : p.id, ...(p.id === 'custom' ? { from: range.startDate, to: range.endDate } : { from: null, to: null }) })}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md ${preset === p.id ? 'bg-brand-600 text-white shadow-sm' : 'text-surface-500 hover:text-surface-800'}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {preset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input type="date" className="input !w-auto inline-block text-xs py-1 px-2" value={from} max={to} onChange={(e) => set({ from: e.target.value })} aria-label="From" />
                <span className="text-surface-400 text-xs">→</span>
                <input type="date" className="input !w-auto inline-block text-xs py-1 px-2" value={to} min={from} max={today} onChange={(e) => set({ to: e.target.value })} aria-label="To" />
              </div>
            )}
            <span className="hidden sm:block h-5 w-px bg-surface-200" aria-hidden="true" />
            <select className="input !w-auto inline-block text-xs py-1 pl-2 pr-7" value={interval} onChange={(e) => set({ interval: e.target.value })} aria-label="Group by">
              <option value="">Group: auto</option>
              <option value="day">By day</option>
              <option value="week">By week</option>
              <option value="month">By month</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs text-surface-700 cursor-pointer select-none">
              <input type="checkbox" className="rounded border-surface-300 text-brand-600 focus:ring-brand-500" checked={compare} onChange={(e) => set({ compare: e.target.checked ? null : '0' })} />
              Compare with previous period
            </label>
            <div className="flex-1" />
            {reportQ.isFetching && <Loader2 className="w-4 h-4 animate-spin text-surface-400" />}
            {r && (
              <span className="text-2xs text-surface-500 whitespace-nowrap">
                {r.range.startDate} → {r.range.endDate} · {r.range.days} days · {r.website.timezone}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-surface-100">
            <Filter className="w-3.5 h-3.5 text-surface-400" aria-hidden="true" />
            {activeFilters.map(([k, v]) => (
              <span key={k} className="inline-flex items-center gap-1 rounded-full bg-brand-50 border border-brand-200 text-brand-800 text-xs pl-2.5 pr-1 py-0.5">
                <span className="text-brand-600">{filterLabel(k)}:</span>
                <span className="font-medium max-w-[220px] truncate" title={v}>
                  {k === 'country' ? countryName(v) : k === 'visitor' ? (v === 'new' ? 'New' : 'Returning') : v}
                </span>
                <button type="button" className="p-0.5 rounded-full hover:bg-brand-100" onClick={() => set({ [k]: null })} aria-label={`Remove ${filterLabel(k)} filter`}>
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            <AddFilter options={optionsQ.data?.data} active={filters} onAdd={addFilter} />
            {activeFilters.length > 0 && (
              <button type="button" className="text-xs text-surface-500 hover:text-rose-600" onClick={() => set(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])))}>
                Clear all
              </button>
            )}
            {!activeFilters.length && <span className="text-2xs text-surface-400">Tip: click a row, slice or bar to filter by it.</span>}
          </div>
        </div>
      )}

      {/* Sections */}
      <div className="flex gap-1 overflow-x-auto overflow-y-hidden scrollbar-thin border-b border-surface-200">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => set({ section: s.id === 'overview' ? null : s.id })}
            className={`flex items-center gap-1.5 px-3 py-2 text-sm whitespace-nowrap border-b-2 ${section === s.id ? 'border-brand-600 text-brand-700 font-semibold' : 'border-transparent text-surface-500 hover:text-surface-800'}`}
          >
            <s.icon className="w-4 h-4" />
            {s.label}
          </button>
        ))}
      </div>

      {skip ? (
        <div className="card p-8 text-center text-sm text-surface-500">{websitesLoading ? 'Loading…' : 'Add a website first.'}</div>
      ) : section === 'live' ? (
        <LiveSection workspaceId={workspaceId} websiteId={websiteId} />
      ) : section === 'setup' ? (
        <TrackingSetup workspaceId={workspaceId} websiteId={websiteId} />
      ) : reportQ.error ? (
        <div className="card p-4 text-sm text-rose-600">{errText(reportQ.error)}</div>
      ) : !r ? (
        <div className="card h-48 flex items-center justify-center text-sm text-surface-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading…
        </div>
      ) : !tracked.has(websiteId) && !t.pageviews ? (
        <div className="card p-8 text-center space-y-3">
          <Radar className="w-8 h-8 text-brand-500 mx-auto" />
          <p className="text-sm text-surface-700">{site?.domain} isn&apos;t sending data yet.</p>
          <p className="text-xs text-surface-500">Install the script from the Setup tab, or in Integrations → Clients &amp; websites → Own Tracking.</p>
          <button type="button" className="btn-primary btn-sm inline-flex" onClick={() => set({ section: 'setup' })}>
            Set up tracking
          </button>
        </div>
      ) : (
        <div className={`space-y-4 ${reportQ.isFetching ? 'opacity-70 transition-opacity' : ''}`}>
          {/* ── Overview ── */}
          {section === 'overview' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3">
                {kpis.map((k) => (
                  <Kpi
                    key={k.key}
                    {...k}
                    change={compare ? k.change : null}
                    active={k.metric === metric}
                    onClick={k.metric ? () => set({ metric: k.metric === 'visitors' ? null : k.metric }) : undefined}
                  />
                ))}
              </div>
              <div className="grid lg:grid-cols-3 gap-4 items-start">
                <div className="lg:col-span-2">
                  <TrendCard r={r} metric={metric} setMetric={(m) => set({ metric: m })} compare={compare} chartType={chartType} setChartType={(x) => set({ chart: x === 'area' ? null : x })} />
                </div>
                <LiveNow workspaceId={workspaceId} websiteId={websiteId} onOpen={() => set({ section: 'live' })} />
              </div>
              <div className="grid lg:grid-cols-3 gap-4">
                <Card title="Channels" help="How visits started">
                  <Donut rows={r.channels} onPick={pick('channel')} />
                  {r.dark?.likelyShared > 0 && (
                    <button type="button" onClick={() => set({ section: 'acquisition' })} className="mt-3 text-2xs text-left text-surface-500 hover:text-brand-700">
                      {num(r.dark.likelyShared)} Direct visits ({r.dark.likelySharedShare}%) likely came from shared links → see Dark traffic
                    </button>
                  )}
                </Card>
                <Card title="Devices">
                  <Donut rows={r.devices} onPick={pick('device')} />
                </Card>
                <Card title="New vs returning">
                  <Donut rows={r.visitorTypes} onPick={(v) => addFilter('visitor', v === 'New' ? 'new' : 'returning')} />
                </Card>
              </div>
              <div className="grid lg:grid-cols-2 gap-4">
                <Card title="Top pages" help="Page views">
                  <BarList rows={r.pages.map((p) => ({ name: p.path, pageviews: p.pageviews }))} valueKey="pageviews" valueLabel="Views" onPick={pick('page')} />
                </Card>
                <Card title="Top sources">
                  <BarList rows={r.sources} onPick={pick('source')} color={SERIES[2]} />
                </Card>
                <Card title="Countries" help="From the visitor's time zone (approximate)">
                  <BarList rows={r.countries} onPick={pick('country')} nameFormat={(n) => countryName(n)} color={SERIES[6]} />
                </Card>
                <Card title="Key actions" help="What visitors did">
                  <BarList
                    rows={r.eventTypes.filter((e) => ['form', 'contact', 'purchase', 'lead', 'signup', 'add_to_cart', 'download'].includes(e.type)).map((e) => ({ name: EVENT_LABELS[e.type] || e.type, count: e.count })).sort((a, b) => b.count - a.count)}
                    valueKey="count"
                    valueLabel="Times"
                    color={SERIES[5]}
                  />
                </Card>
              </div>
            </>
          )}

          {/* ── Acquisition ── */}
          {section === 'acquisition' && (
            <>
              <Card title="Visits by channel over time" help={`Sessions by ${r.interval}, stacked`}>
                <ChannelTrend r={r} />
              </Card>
              <DarkTraffic r={r} onPickPage={pick('landingPage')} onPickSource={pick('source')} />
              <div className="grid lg:grid-cols-2 gap-4">
                <Card title="Channels">
                  <Donut rows={r.channels} onPick={pick('channel')} />
                </Card>
                <Card title="AI assistants" help="Visits from ChatGPT, Perplexity, Gemini, Copilot…">
                  <BarList rows={r.sources.filter((s) => r.channels.some((ch) => ch.name === 'AI Assistant') && /chatgpt|perplexity|gemini|claude|copilot|deepseek|meta ai|you\.com|grok|mistral/i.test(s.name))} onPick={pick('source')} color={SERIES[2]} />
                </Card>
              </div>
              <Card title="Sources" help="Click a name to filter">
                <DataTable rows={r.sources} columns={sessionCols} searchKey="name" onPick={pick('source')} pickKey="name" />
              </Card>
              <div className="grid lg:grid-cols-2 gap-4">
                <Card title="Campaigns" help="utm_campaign">
                  <BarList rows={r.campaigns} onPick={pick('campaign')} color={SERIES[4]} />
                </Card>
                <Card title="Referring websites">
                  <BarList rows={r.referrers} onPick={pick('referrer')} color={SERIES[6]} />
                </Card>
              </div>
              <Card title="Landing pages" help="First page of each visit">
                <DataTable rows={r.entryPages} columns={[{ ...sessionCols[0], label: 'Page' }, ...sessionCols.slice(1)]} searchKey="name" onPick={pick('landingPage')} pickKey="name" />
              </Card>
            </>
          )}

          {/* ── Audience ── */}
          {section === 'audience' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Kpi label="Visitors" icon={Users} value={num(t.visitors)} change={compare ? c.visitors : null} />
                <Kpi label="New visitors" value={num(t.newVisitors)} change={compare ? c.newVisitors : null} />
                <Kpi label="Visits per visitor" value={t.visitors ? (t.sessions / t.visitors).toFixed(2) : '—'} />
                <Kpi label="Pages per visit" value={t.pagesPerSession ?? '—'} change={compare ? c.pagesPerSession : null} />
              </div>
              <TrendCard
                r={r}
                metric={['visitors', 'newVisitors'].includes(metric) ? metric : 'visitors'}
                setMetric={(m) => set({ metric: m })}
                compare={compare}
                title="Visitors over time"
                chartType={chartType}
                setChartType={(x) => set({ chart: x === 'area' ? null : x })}
              />
              <div className="grid lg:grid-cols-3 gap-4">
                <Card title="Countries">
                  <BarList rows={r.countries} onPick={pick('country')} nameFormat={(n) => countryName(n)} />
                </Card>
                <Card title="Cities" help="Where visits started" className="lg:col-span-2">
                  <BarList rows={r.cities || []} onPick={pick('city')} nameFormat={(n, c) => cityLabel(c)} color={SERIES[2]} limit={10} />
                  <GeoCredit />
                </Card>
                <Card title="Regions / states">
                  <BarList rows={r.regions || []} onPick={pick('region')} color={SERIES[6]} />
                </Card>
                <Card title="Devices">
                  <Donut rows={r.devices} onPick={pick('device')} />
                </Card>
                <Card title="New vs returning">
                  <Donut rows={r.visitorTypes} onPick={(v) => addFilter('visitor', v === 'New' ? 'new' : 'returning')} />
                </Card>
                <Card title="Browsers">
                  <BarList rows={r.browsers} onPick={pick('browser')} color={SERIES[1]} />
                </Card>
                <Card title="Operating systems">
                  <BarList rows={r.os} onPick={pick('os')} color={SERIES[2]} />
                </Card>
                <Card title="Languages">
                  <BarList rows={r.languages} onPick={pick('language')} color={SERIES[6]} />
                </Card>
                <Card title="Screen sizes" className="lg:col-span-3">
                  <BarList rows={r.screens} onPick={pick('screen')} color={SERIES[3]} />
                </Card>
              </div>
            </>
          )}

          {/* ── Pages & content ── */}
          {section === 'pages' && (
            <>
              <Card title="All pages" help="Click a page to filter everything by it · click a column to sort">
                <DataTable rows={r.pages} columns={pageColumns} searchKey="path" onPick={pick('page')} pickKey="path" initialSort={{ key: 'pageviews', dir: 'desc' }} />
              </Card>
              <div className="grid lg:grid-cols-2 gap-4">
                <Card title="Landing pages">
                  <BarList rows={r.entryPages} onPick={pick('landingPage')} />
                </Card>
                <Card title="Exit pages" help="Last page before leaving">
                  <BarList rows={r.exitPages} valueKey="exits" valueLabel="Exits" onPick={pick('page')} color={SERIES[7]} />
                </Card>
                <Card title="Content types" help="From the WordPress plugin">
                  <Donut rows={r.contentTypes} valueKey="pageviews" onPick={pick('contentType')} />
                </Card>
                <Card title="Categories" help="From the WordPress plugin">
                  <BarList rows={r.contentGroups} valueKey="pageviews" valueLabel="Views" onPick={pick('contentGroup')} color={SERIES[2]} />
                </Card>
                <Card title="Authors" help="From the WordPress plugin" className="lg:col-span-2">
                  <BarList rows={r.authors} valueKey="pageviews" valueLabel="Views" onPick={pick('author')} color={SERIES[6]} extra={(a) => `${secs(a.avgEngagedSec)} avg`} />
                </Card>
              </div>
            </>
          )}

          {/* ── Behaviour ── */}
          {section === 'behaviour' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
                <Kpi label="Engaged time / visit" icon={Clock} value={secs(t.avgEngagedSec)} change={compare ? c.avgEngagedSec : null} />
                <Kpi label="Avg. scroll" value={t.avgScroll === null ? '—' : `${t.avgScroll}%`} change={compare ? c.avgScroll : null} />
                <Kpi label="Bounce rate" value={t.bounceRate === null ? '—' : `${t.bounceRate}%`} change={compare ? c.bounceRate : null} lowerIsBetter />
                <Kpi label="Quick exits" value={num(t.quickExits)} change={compare ? c.quickExits : null} lowerIsBetter help="Page views left within 5 seconds" />
                <Kpi label="Rage clicks" value={num(t.rageClicks)} change={compare ? c.rageClicks : null} lowerIsBetter />
                <Kpi label="JS errors" value={num(t.errors)} change={compare ? c.errors : null} lowerIsBetter />
              </div>
              <div className="grid lg:grid-cols-3 gap-4">
                <Card title="Engaged time per page view">
                  <DistBars rows={r.distributions.engagedTime} valueKey="pageviews" label="Page views" />
                </Card>
                <Card title="Scroll depth" help="How far down each page view got">
                  <DistBars rows={r.distributions.scroll} valueKey="pageviews" label="Page views" color={SERIES[2]} />
                </Card>
                <Card title="Pages per visit">
                  <DistBars rows={r.distributions.sessionDepth} valueKey="sessions" label="Visits" color={SERIES[6]} />
                </Card>
              </div>
              <div className="grid lg:grid-cols-2 gap-4">
                <Card title="When visitors come" help="Page views by weekday and hour, in the website's time zone">
                  <Heatmap cells={r.heatmap} />
                </Card>
                <Card title="By weekday">
                  <DistBars
                    rows={[1, 2, 3, 4, 5, 6, 0].map((d) => ({ name: WEEKDAYS[d], pageviews: r.heatmap.filter((h) => h.weekday === d).reduce((a, h) => a + h.pageviews, 0) }))}
                    valueKey="pageviews"
                    label="Page views"
                    height={220}
                  />
                </Card>
              </div>
              <div className="grid lg:grid-cols-3 gap-4">
                {['rage', 'dead', 'error'].map((type) => (
                  <Card key={type} title={EVENT_LABELS[type]} help={type === 'error' ? 'Errors in the website code' : 'Where it happens most'}>
                    <BarList rows={(r.eventsByType[type] || []).map((e) => ({ name: e.label, count: e.count }))} valueKey="count" valueLabel="Times" color={SERIES[7]} />
                  </Card>
                ))}
                <Card title="Site searches" help="What visitors searched for">
                  <BarList rows={(r.eventsByType.search || []).map((e) => ({ name: e.label, count: e.count }))} valueKey="count" valueLabel="Searches" color={SERIES[0]} />
                </Card>
                <Card title="Outbound links">
                  <BarList rows={(r.eventsByType.outbound || []).map((e) => ({ name: e.label, count: e.count }))} valueKey="count" valueLabel="Clicks" color={SERIES[1]} />
                </Card>
                <Card title="Downloads">
                  <BarList rows={(r.eventsByType.download || []).map((e) => ({ name: e.label, count: e.count }))} valueKey="count" valueLabel="Downloads" color={SERIES[2]} />
                </Card>
              </div>
            </>
          )}

          {/* ── Conversions ── */}
          {section === 'conversions' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
                <Kpi label="Key actions" icon={Target} value={num(t.keyActions)} change={compare ? c.keyActions : null} />
                <Kpi label="Conversion rate" value={t.conversionRate === null ? '—' : `${t.conversionRate}%`} change={compare ? c.conversionRate : null} />
                <Kpi label="Forms sent" value={num(t.forms)} change={compare ? c.forms : null} help="Each form actually sent, counted once" />
                <Kpi label="Calls · email · WhatsApp" value={num(t.contacts)} change={compare ? c.contacts : null} />
                <Kpi label="Orders" value={num(t.purchases)} change={compare ? c.purchases : null} />
                <Kpi label="Revenue" value={num(t.revenue)} change={compare ? c.revenue : null} help="WooCommerce order totals (store currency)" />
              </div>
              <FormSubmissions stats={r.formStats} onPickPage={pick('page')} />
              <TrendCard
                r={r}
                metric={['actions', 'purchases', 'revenue'].includes(metric) ? metric : 'actions'}
                setMetric={(m) => set({ metric: m })}
                compare={compare}
                title="Conversions over time"
                chartType={chartType}
                setChartType={(x) => set({ chart: x === 'area' ? null : x })}
              />
              <div className="grid lg:grid-cols-2 gap-4">
                <Card title="Actions by channel" help="Key actions from visits that started in each channel">
                  <BarList rows={[...r.channels].sort((a, b) => b.actions - a.actions)} valueKey="actions" valueLabel="Actions" onPick={pick('channel')} color={SERIES[5]} extra={(x) => `${x.sessions ? ((x.actions / x.sessions) * 100).toFixed(1) : 0}% of visits`} />
                </Card>
                <Card title="Actions by landing page">
                  <BarList rows={[...r.entryPages].sort((a, b) => b.actions - a.actions).filter((x) => x.actions > 0)} valueKey="actions" valueLabel="Actions" onPick={pick('landingPage')} color={SERIES[5]} />
                </Card>
                <Card title="Actions by page" help="Where the form or click happened">
                  <BarList rows={[...r.pages].filter((p) => p.actions > 0).sort((a, b) => b.actions - a.actions).map((p) => ({ name: p.path, actions: p.actions }))} valueKey="actions" valueLabel="Actions" onPick={pick('page')} color={SERIES[5]} />
                </Card>
                <Card title="All interactions" help="Every kind of action recorded">
                  <BarList rows={r.eventTypes.map((e) => ({ name: EVENT_LABELS[e.type] || e.type, count: e.count })).sort((a, b) => b.count - a.count)} valueKey="count" valueLabel="Times" color={SERIES[0]} limit={15} />
                </Card>
              </div>
              <Card title="Details" help="Forms, contact clicks, orders and custom events by name">
                <DataTable
                  rows={['form', 'contact', 'purchase', 'add_to_cart', 'lead', 'signup', 'custom'].flatMap((type) => (r.eventsByType[type] || []).map((e) => ({ ...e, typeLabel: EVENT_LABELS[type] })))}
                  columns={[
                    { key: 'label', label: 'What', render: (e) => <span className="block truncate" title={e.label}>{e.label || '—'}</span> },
                    { key: 'typeLabel', label: 'Type', render: (e) => <span className="text-surface-500">{e.typeLabel}</span> },
                    { key: 'count', label: 'Times' },
                    { key: 'sessions', label: 'Visits' },
                    { key: 'value', label: 'Value', format: (v) => (v ? num(v) : '—') },
                    { key: 'lastAt', label: 'Last', format: (v) => new Date(v).toLocaleDateString() },
                  ]}
                  searchKey="label"
                  initialSort={{ key: 'count', dir: 'desc' }}
                  empty="No conversions in this selection."
                />
              </Card>
            </>
          )}

          {/* ── Page speed ── */}
          {section === 'speed' && (
            <>
              <Card title="Core Web Vitals (real visitors)" help={`Averages from ${num(r.speed.samples)} page loads. Google's “good” limits: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1`}>
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                  <Vital label="LCP" value={ms(r.speed.lcpMs)} good={r.speed.lcpGood} rating={rate(r.speed.lcpMs, 2500, 4000)} help="Largest Contentful Paint: when the main content appears" />
                  <Vital label="INP" value={ms(r.speed.inpMs)} good={r.speed.inpGood} rating={rate(r.speed.inpMs, 200, 500)} help="Interaction to Next Paint: how fast the page reacts" />
                  <Vital label="CLS" value={r.speed.cls ?? '—'} good={r.speed.clsGood} rating={rate(r.speed.cls, 0.1, 0.25)} help="Cumulative Layout Shift: how much the page jumps" />
                  <Vital label="TTFB" value={ms(r.speed.ttfbMs)} rating={rate(r.speed.ttfbMs, 800, 1800)} help="Time to first byte: server response" />
                  <Vital label="FCP" value={ms(r.speed.fcpMs)} rating={rate(r.speed.fcpMs, 1800, 3000)} help="First Contentful Paint" />
                  <Vital label="Full load" value={ms(r.speed.loadMs)} help="Until the browser's load event" />
                </div>
              </Card>
              <Card title="Share of page loads rated good">
                <DistBars
                  rows={[
                    { name: 'LCP good', pct: r.speed.lcpGood },
                    { name: 'INP good', pct: r.speed.inpGood },
                    { name: 'CLS good', pct: r.speed.clsGood },
                  ]}
                  valueKey="pct"
                  label="% good"
                  color={SERIES[5]}
                  height={180}
                />
              </Card>
              <Card title="Speed by page" help="Slowest first · filter by device to compare mobile and desktop">
                <DataTable
                  rows={r.pages.filter((p) => p.lcpMs !== null)}
                  columns={[
                    pageColumns[0],
                    { key: 'lcpMs', label: 'LCP', render: (p) => <span className={rate(p.lcpMs, 2500, 4000) === 'poor' ? 'text-rose-600 font-medium' : rate(p.lcpMs, 2500, 4000) === 'ok' ? 'text-amber-700' : ''}>{ms(p.lcpMs)}</span> },
                    { key: 'inpMs', label: 'INP', format: ms },
                    { key: 'cls', label: 'CLS', format: (v) => v ?? '—' },
                    { key: 'pageviews', label: 'Views' },
                  ]}
                  searchKey="path"
                  onPick={pick('page')}
                  pickKey="path"
                  initialSort={{ key: 'lcpMs', dir: 'desc' }}
                />
              </Card>
            </>
          )}

          {/* Table view of the trend (every section with a graph) */}
          {['overview', 'audience', 'conversions'].includes(section) && (
            <details className="card p-4">
              <summary className="text-sm font-semibold text-surface-900 cursor-pointer flex items-center gap-2">
                <Table2 className="w-4 h-4 text-surface-400" /> Trend as a table
              </summary>
              <div className="mt-3">
                <DataTable
                  rows={r.trend}
                  columns={[
                    { key: 'date', label: r.interval === 'day' ? 'Day' : r.interval === 'week' ? 'Week of' : 'Month', render: (p) => shortDate(p.date, r.interval) },
                    { key: 'visitors', label: 'Visitors' },
                    { key: 'sessions', label: 'Sessions' },
                    { key: 'pageviews', label: 'Views' },
                    { key: 'newVisitors', label: 'New' },
                    { key: 'avgEngagedSec', label: 'Avg. time', format: secs },
                    { key: 'avgScroll', label: 'Scroll', format: (v) => `${v ?? 0}%` },
                    { key: 'actions', label: 'Actions' },
                    { key: 'purchases', label: 'Orders' },
                  ]}
                  initialSort={{ key: 'date', dir: 'asc' }}
                />
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
