// frontend/src/components/layout/Sidebar.jsx
import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Building2,
  Globe,
  Users,
  BarChart3,
  BarChart4,
  Lightbulb,
  ClipboardList,
  PenLine,
  Search,
  Sparkles,
  FileText,
  Plug,
  Radar,
  Trophy,
  X,
} from 'lucide-react';
import Logo from '../common/Logo.jsx';
import { useEffectivePages } from '../../features/auth/useEffectivePages.js';
import { canOpenPage, pageKeyForPath } from '../../features/auth/pageAccess.js';

export default function Sidebar({ isOpen = false, onClose }) {
  const allowedPages = useEffectivePages();

  const mainNavigation = [
    { name: 'Overview', href: '/', icon: LayoutDashboard },
    { name: 'Compare Tool', href: '/charts', icon: BarChart4 },
    { name: 'Insights', href: '/insights', icon: Lightbulb },
    { name: 'AI Search', href: '/ai-search', icon: Trophy },
    { name: 'Content tracker', href: '/tracker', icon: ClipboardList },
    { name: 'Blog Studio', href: '/blog', icon: PenLine },
    { name: 'Own Tracking', href: '/site-tracking', icon: Radar },
    { name: 'Clients', href: '/clients', icon: Building2 },
    { name: 'Websites', href: '/websites', icon: Globe },
    { name: 'AI Assistant', href: '/ai-assistant', icon: Sparkles },
    { name: 'Reports', href: '/reports', icon: FileText },
    { name: 'Integrations', href: '/settings/integrations', icon: Plug },
    { name: 'Team Members', href: '/members', icon: Users },
  ].filter((item) => canOpenPage(allowedPages, pageKeyForPath(item.href)));

  const comingPhasesNav = [
    { name: 'SEO Performance', icon: BarChart3, badge: 'Phase 6' },
    { name: 'Keywords', icon: Search, badge: 'Phase 7' },
  ];

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-surface-950/50 backdrop-blur-xs z-40 md:hidden transition-opacity"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      {/* Main Sidebar Aside */}
      <aside
        className={`
          fixed md:static inset-y-0 left-0 z-50
          w-64 bg-brand-950 border-r border-brand-950
          flex flex-col flex-shrink-0 h-full
          transition-transform duration-300 ease-in-out
          ${isOpen ? 'translate-x-0 shadow-dropdown md:shadow-none' : '-translate-x-full md:translate-x-0'}
        `}
      >
        {/* Brand Header */}
        <div className="h-16 flex items-center justify-between px-5 border-b border-white/10 flex-shrink-0">
          <Logo onDark />

          {/* Close button on mobile */}
          <button
            type="button"
            onClick={onClose}
            className="md:hidden p-1.5 text-brand-200 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
            aria-label="Close sidebar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Primary Navigation */}
        <div className="flex-1 px-4 py-5 space-y-6 overflow-y-auto scrollbar-thin sidebar-scroll">
          <div>
            <p className="px-3 text-2xs font-semibold text-brand-300/80 uppercase tracking-wider mb-2">
              Agency Management
            </p>
            <nav className="space-y-1">
              {mainNavigation.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.name}
                    to={item.href}
                    end={item.href === '/'}
                    onClick={() => onClose?.()}
                    className={({ isActive }) =>
                      isActive
                        ? 'sidebar-link sidebar-link-active'
                        : 'sidebar-link'
                    }
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.name}</span>
                  </NavLink>
                );
              })}
            </nav>
          </div>

          {/* Future Phase Capability Roadmap */}
          <div>
            <p className="px-3 text-2xs font-semibold text-brand-300/80 uppercase tracking-wider mb-2">
              Intelligence Suite
            </p>
            <div className="space-y-1">
              {comingPhasesNav.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.name}
                    className="flex items-center justify-between px-3 py-2 text-xs font-medium text-brand-200/60 rounded-md cursor-not-allowed select-none"
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4 opacity-70" />
                      <span>{item.name}</span>
                    </div>
                    <span className="text-2xs bg-white/10 text-brand-200 px-1.5 py-0.5 rounded">
                      {item.badge}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Local Infrastructure Status */}
        <div className="p-4 border-t border-white/10 flex-shrink-0">
          <div className="p-3 bg-white/5 rounded-lg border border-white/10">
            <div className="flex items-center justify-between text-xs font-medium text-brand-100">
              <span>Local Engine</span>
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
            </div>
            <p className="text-2xs text-brand-300/80 mt-1">
              Privacy-First · Air-Gapped AI
            </p>
          </div>
        </div>
      </aside>
    </>
  );
}
