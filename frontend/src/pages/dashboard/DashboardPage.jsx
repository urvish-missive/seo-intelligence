// frontend/src/pages/dashboard/DashboardPage.jsx
import React from 'react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import {
  selectCurrentUser,
  selectActiveWorkspace,
  selectCurrentRole,
} from '../../features/auth/authSlice.js';
import { useGetWorkspaceStatsQuery } from '../../features/workspace/workspaceApi.js';
import {
  Building2,
  Globe,
  Users,
  Plus,
  ArrowRight,
  Shield,
} from 'lucide-react';
import AgencyOverviewTable from '../../features/analytics/components/AgencyOverviewTable.jsx';
import OverviewSearchQueries from '../../features/analytics/components/OverviewSearchQueries.jsx';
import { selectActiveClientId } from '../../features/clients/clientFilterSlice.js';
import OverviewLiveNow from '../../features/siteTracking/OverviewLiveNow.jsx';

export default function DashboardPage() {
  const user = useSelector(selectCurrentUser);
  const workspace = useSelector(selectActiveWorkspace);
  const activeClientId = useSelector(selectActiveClientId);
  const role = useSelector(selectCurrentRole);

  const { data: statsData, isLoading } = useGetWorkspaceStatsQuery(workspace?.id, {
    skip: !workspace?.id,
  });

  const metrics = statsData?.data?.metrics || {
    totalClients: 0,
    activeClients: 0,
    totalWebsites: 0,
    activeWebsites: 0,
    totalMembers: 0,
  };


  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Welcome Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-2 border-b border-surface-200">
        <div>
          <h1 className="text-2xl font-bold text-surface-900 tracking-tight">
            Agency Overview
          </h1>
          <p className="text-sm text-surface-500 mt-1">
            Welcome back, <span className="font-semibold text-surface-700">{user?.name}</span> ·{' '}
            <span className="text-brand-600 font-medium">{workspace?.name || 'Workspace'}</span> (
            {role?.name || role?.slug})
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link to="/clients" className="btn-secondary">
            <Building2 className="w-4 h-4 text-surface-500" />
            <span>Manage Clients</span>
          </Link>
          <Link to="/websites" className="btn-primary">
            <Plus className="w-4 h-4" />
            <span>Add Website</span>
          </Link>
        </div>
      </div>

      {/* Primary Agency Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-surface-400 uppercase tracking-wider">
              Total Clients
            </span>
            <div className="w-8 h-8 rounded-lg bg-brand-50 text-brand-600 flex items-center justify-center">
              <Building2 className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-surface-900 mt-2">
            {isLoading ? '…' : metrics.totalClients}
          </div>
          <div className="text-xs text-surface-500 mt-1 flex items-center gap-1.5">
            <span className="font-medium text-emerald-600">{metrics.activeClients} active</span>
          </div>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-surface-400 uppercase tracking-wider">
              Tracked Websites
            </span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Globe className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-surface-900 mt-2">
            {isLoading ? '…' : metrics.totalWebsites}
          </div>
          <div className="text-xs text-surface-500 mt-1 flex items-center gap-1.5">
            <span className="font-medium text-emerald-600">{metrics.activeWebsites} active</span>
          </div>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-surface-400 uppercase tracking-wider">
              Team Members
            </span>
            <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-surface-900 mt-2">
            {isLoading ? '…' : metrics.totalMembers}
          </div>
          <div className="text-xs text-surface-500 mt-1">Multi-tenant RBAC enabled</div>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-surface-400 uppercase tracking-wider">
              Security Status
            </span>
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <Shield className="w-4 h-4" />
            </div>
          </div>
          <div className="text-base font-bold text-surface-900 mt-2 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            Local Protected
          </div>
          <div className="text-xs text-surface-500 mt-1">Air-gapped AI & Encrypted Auth</div>
        </div>
      </div>

      {/* Live visitors on websites connected to Own Tracking */}
      {workspace?.id && <OverviewLiveNow workspaceId={workspace.id} />}

      {/* Multi-Client & Multi-Website SEO Intelligence Overview */}
      <AgencyOverviewTable workspaceId={workspace?.id} filterClientId={activeClientId || undefined} />

      {/* Search queries: branded vs non-branded (for one website at a time) */}
      {workspace?.id && <OverviewSearchQueries workspaceId={workspace.id} />}
    </div>
  );
}
