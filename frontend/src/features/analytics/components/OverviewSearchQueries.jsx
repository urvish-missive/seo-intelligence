// frontend/src/features/analytics/components/OverviewSearchQueries.jsx
// "Search queries: branded vs non-branded" on the Overview page. Overview
// covers every website, so this section picks its own website (from the
// client chosen in the header) and period, and remembers both.

import React, { useEffect, useState } from 'react';
import QueryPerformance from './QueryPerformance.jsx';
import { useClientWebsites } from '../../clients/clientFilterSlice.js';

const STORAGE_KEY = 'missive.overview.queries';
const PERIODS = [
  { id: '1m', label: 'This month', months: 1 },
  { id: '3m', label: 'Last 3 months', months: 3 },
  { id: '6m', label: 'Last 6 months', months: 6 },
  { id: '12m', label: 'Last 12 months', months: 12 },
];
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** First day of the month (n-1) months ago → yesterday. */
function rangeFor(id) {
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const months = PERIODS.find((p) => p.id === id)?.months || 3;
  return { startDate: ymd(new Date(y.getFullYear(), y.getMonth() - (months - 1), 1)), endDate: ymd(y) };
}

function loadSaved() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

export default function OverviewSearchQueries({ workspaceId }) {
  const saved = loadSaved();
  const [websiteId, setWebsiteId] = useState(saved.websiteId || '');
  const [period, setPeriod] = useState(saved.period || '3m');
  const { websites, isLoading } = useClientWebsites(workspaceId);

  // Default to the first website, or fix one that's no longer in the list
  useEffect(() => {
    if (websites.length && !websites.some((w) => w.id === websiteId)) setWebsiteId(websites[0].id);
  }, [websites, websiteId]);
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ websiteId, period }));
  }, [websiteId, period]);

  if (!isLoading && !websites.length) return null;

  const controls = (
    <>
      <select className="input py-1.5 text-xs w-48" value={websiteId} onChange={(e) => setWebsiteId(e.target.value)} aria-label="Website">
        {websites.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name} ({w.domain})
          </option>
        ))}
      </select>
      <select className="input py-1.5 text-xs w-36" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Period">
        {PERIODS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>
    </>
  );

  return <QueryPerformance id="overview-queries" args={{ workspaceId, websiteId, ...rangeFor(period) }} controls={controls} />;
}
