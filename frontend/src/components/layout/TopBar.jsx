// frontend/src/components/layout/TopBar.jsx
import React, { useState, useRef, useEffect } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { useGetClientsQuery } from '../../features/clients/clientsApi.js';
import { useGetWebsitesQuery } from '../../features/websites/websitesApi.js';
import { selectActiveClientId, setActiveClient } from '../../features/clients/clientFilterSlice.js';
import {
  selectCurrentUser,
  selectActiveWorkspace,
  selectCurrentRole,
  selectUserWorkspaces,
} from '../../features/auth/authSlice.js';
import { useSwitchWorkspaceMutation } from '../../features/workspace/workspaceApi.js';
import { useLogoutMutation } from '../../features/auth/authApi.js';
import { ChevronDown, Building, LogOut, Shield, Check, Menu, X, Users } from 'lucide-react';

/** Header client switcher: "All clients" or one client; pages follow it. */
function ClientSwitcher({ workspaceId }) {
  const dispatch = useDispatch();
  const activeClientId = useSelector(selectActiveClientId);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const { data: clientsData } = useGetClientsQuery({ workspaceId, limit: 100 }, { skip: !workspaceId });
  const { data: websitesData } = useGetWebsitesQuery({ workspaceId }, { skip: !workspaceId });
  const clients = (clientsData?.data || []).filter((c) => c.status !== 'ARCHIVED');
  const websites = websitesData?.data || [];
  const siteCount = (clientId) => websites.filter((w) => !clientId || w.clientId === clientId).length;
  const active = clients.find((c) => c.id === activeClientId);

  useEffect(() => {
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  // A remembered client that was deleted or archived: fall back to all clients
  useEffect(() => {
    if (clientsData && activeClientId && !active) dispatch(setActiveClient({ workspaceId, clientId: '' }));
  }, [clientsData, activeClientId, active, workspaceId, dispatch]);

  const pick = (clientId) => {
    dispatch(setActiveClient({ workspaceId, clientId }));
    setOpen(false);
  };

  if (!workspaceId) return null;
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-lg border text-xs sm:text-sm font-medium transition-colors max-w-[150px] sm:max-w-xs ${
          active ? 'border-brand-300 bg-brand-50 text-brand-800 hover:bg-brand-100' : 'border-surface-200 text-surface-800 hover:border-surface-300 hover:bg-surface-50'
        }`}
        title="Show data for one client or all clients"
      >
        <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-brand-600 flex-shrink-0" />
        <span className="truncate">{active ? active.name : 'All clients'}</span>
        <ChevronDown className="w-3.5 h-3.5 text-surface-400 flex-shrink-0" />
      </button>
      {open && (
        <div className="absolute left-0 mt-1.5 w-64 rounded-lg bg-white border border-surface-200 shadow-dropdown py-1.5 z-30 max-h-[70vh] overflow-y-auto">
          <div className="px-3 py-1.5 text-2xs font-semibold text-surface-400 uppercase tracking-wider">Clients ({clients.length})</div>
          {[{ id: '', name: 'All clients' }, ...clients].map((c) => (
            <button
              key={c.id || 'all'}
              type="button"
              onClick={() => pick(c.id)}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 text-sm text-left hover:bg-surface-50 text-surface-800 transition-colors"
            >
              <div className="min-w-0">
                <div className={`truncate ${c.id ? 'font-medium' : 'font-semibold'}`}>{c.name}</div>
                <div className="text-xs text-surface-400">
                  {siteCount(c.id)} website{siteCount(c.id) === 1 ? '' : 's'}
                </div>
              </div>
              {(c.id || '') === activeClientId && <Check className="w-4 h-4 text-brand-600 flex-shrink-0" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function TopBar({ onToggleMobileMenu, isMobileMenuOpen }) {
  const user = useSelector(selectCurrentUser);
  const activeWorkspace = useSelector(selectActiveWorkspace);
  const role = useSelector(selectCurrentRole);
  const workspaces = useSelector(selectUserWorkspaces);

  const [switchWorkspace, { isLoading: isSwitching }] = useSwitchWorkspaceMutation();
  const [logout] = useLogoutMutation();

  const [isWorkspaceMenuOpen, setIsWorkspaceMenuOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);

  const wsMenuRef = useRef(null);
  const profileMenuRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(e) {
      if (wsMenuRef.current && !wsMenuRef.current.contains(e.target)) {
        setIsWorkspaceMenuOpen(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target)) {
        setIsProfileMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectWorkspace = async (wsId) => {
    if (wsId === activeWorkspace?.id) {
      setIsWorkspaceMenuOpen(false);
      return;
    }
    try {
      await switchWorkspace(wsId).unwrap();
      setIsWorkspaceMenuOpen(false);
    } catch (err) {
      console.error('Failed to switch workspace:', err);
    }
  };

  return (
    <header className="relative h-16 bg-white border-b border-surface-200 flex items-center justify-between px-3 sm:px-6 z-[35] flex-shrink-0">
      {/* Left: Mobile Menu Toggle & Active Workspace Selector */}
      <div className="flex items-center gap-1 sm:gap-2">
        <button
          type="button"
          onClick={onToggleMobileMenu}
          className="md:hidden p-1.5 rounded-lg text-surface-600 hover:text-surface-900 hover:bg-surface-100 transition-colors"
          aria-label="Toggle navigation menu"
        >
          {isMobileMenuOpen ? <X className="w-5 h-5 text-surface-800" /> : <Menu className="w-5 h-5 text-surface-800" />}
        </button>

        <div className="relative" ref={wsMenuRef}>
          <button
            onClick={() => setIsWorkspaceMenuOpen(!isWorkspaceMenuOpen)}
            className="flex items-center gap-1.5 sm:gap-2.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-surface-200 hover:border-surface-300 hover:bg-surface-50 text-xs sm:text-sm font-medium text-surface-800 transition-colors max-w-[150px] sm:max-w-xs"
            disabled={isSwitching}
          >
            <Building className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-brand-600 flex-shrink-0" />
            <span className="truncate">{activeWorkspace?.name || 'Workspace'}</span>
            <ChevronDown className="w-3.5 h-3.5 text-surface-400 flex-shrink-0" />
          </button>

          {isWorkspaceMenuOpen && (
            <div className="absolute left-0 mt-1.5 w-60 rounded-lg bg-white border border-surface-200 shadow-dropdown py-1.5 z-30">
              <div className="px-3 py-1.5 text-2xs font-semibold text-surface-400 uppercase tracking-wider">
                Workspaces ({workspaces.length})
              </div>
              {workspaces.map((ws) => (
                <button
                  key={ws.id}
                  onClick={() => handleSelectWorkspace(ws.id)}
                  className="w-full flex items-center justify-between px-3 py-2 text-sm text-left hover:bg-surface-50 text-surface-800 transition-colors"
                >
                  <div>
                    <div className="font-medium">{ws.name}</div>
                    <div className="text-xs text-surface-400">{ws.role}</div>
                  </div>
                  {ws.id === activeWorkspace?.id && (
                    <Check className="w-4 h-4 text-brand-600" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        <ClientSwitcher workspaceId={activeWorkspace?.id} />
      </div>

      {/* Right: User Profile & Actions */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Role Badge */}
        {role && (
          <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-brand-50 text-brand-700 border border-brand-200">
            <Shield className="w-3 h-3" />
            {role.name || role.slug}
          </span>
        )}

        {/* User Menu */}
        <div className="relative" ref={profileMenuRef}>
          <button
            onClick={() => setIsProfileMenuOpen(!isProfileMenuOpen)}
            className="flex items-center gap-1.5 sm:gap-2.5 p-1 rounded-lg hover:bg-surface-50 transition-colors"
          >
            <div className="w-8 h-8 rounded-full bg-brand-600 text-white font-medium flex items-center justify-center text-sm shadow-xs flex-shrink-0">
              {user?.name ? user.name.charAt(0).toUpperCase() : 'U'}
            </div>
            <div className="text-left hidden lg:block">
              <div className="text-xs font-semibold text-surface-800 leading-tight">{user?.name}</div>
              <div className="text-2xs text-surface-400 leading-tight">{user?.email}</div>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-surface-400" />
          </button>

          {isProfileMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-52 rounded-lg bg-white border border-surface-200 shadow-dropdown py-1 z-30">
              <div className="px-4 py-2 border-b border-surface-100">
                <div className="text-sm font-semibold text-surface-900">{user?.name}</div>
                <div className="text-xs text-surface-500 truncate">{user?.email}</div>
                {role && (
                  <div className="sm:hidden text-2xs text-brand-600 font-medium mt-0.5">
                    Role: {role.name || role.slug}
                  </div>
                )}
              </div>
              <button
                onClick={() => logout()}
                className="w-full flex items-center gap-2 px-4 py-2 text-sm text-danger-500 hover:bg-danger-50 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
