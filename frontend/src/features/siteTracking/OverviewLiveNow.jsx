// frontend/src/features/siteTracking/OverviewLiveNow.jsx
// Live "Right now" box on the main Overview, for websites connected to Own Tracking.
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useClientWebsites } from '../clients/clientFilterSlice.js';
import { useGetSiteTrackingStatusQuery } from './siteTrackingApi.js';
import LiveNowCard from './LiveNowCard.jsx';

export default function OverviewLiveNow({ workspaceId }) {
  const { websites } = useClientWebsites(workspaceId);
  const { data } = useGetSiteTrackingStatusQuery(workspaceId, { skip: !workspaceId, pollingInterval: 60000 });
  const tracked = useMemo(() => {
    const status = new Map((data?.data || []).filter((s) => s.enabled && s.lastSeenAt).map((s) => [s.websiteId, s]));
    return websites
      .filter((w) => status.has(w.id))
      .map((w) => ({ ...w, pageviews24h: status.get(w.id).pageviews24h }))
      .sort((a, b) => b.pageviews24h - a.pageviews24h);
  }, [data, websites]);
  const [picked, setPicked] = useState('');
  const websiteId = tracked.some((w) => w.id === picked) ? picked : tracked[0]?.id || '';

  // Nothing connected to Own Tracking (for this client): show nothing
  if (!websiteId) return null;

  const picker =
    tracked.length > 1 ? (
      <select className="input py-1 text-xs max-w-[220px] ml-auto mr-3" value={websiteId} onChange={(e) => setPicked(e.target.value)} aria-label="Website">
        {tracked.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name || w.domain}
          </option>
        ))}
      </select>
    ) : (
      <span className="text-xs text-surface-500 ml-auto mr-3 truncate">{tracked[0].name || tracked[0].domain}</span>
    );

  const footer = (
    <div className="mt-3 pt-2 border-t border-surface-100 text-right">
      <Link to={`/own-analytics?site=${websiteId}`} className="text-xs font-medium text-brand-600 hover:underline">
        Open Own Analytics →
      </Link>
    </div>
  );

  return <LiveNowCard workspaceId={workspaceId} websiteId={websiteId} picker={picker} footer={footer} />;
}
