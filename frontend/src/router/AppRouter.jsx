// frontend/src/router/AppRouter.jsx
// Complete application router with authenticated layouts and guards.

import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { selectIsAuthenticated, selectCurrentUser } from '../features/auth/authSlice.js';
import { canOpenPage, pageKeyForPath, firstAllowedHref } from '../features/auth/pageAccess.js';
import { useEffectivePages } from '../features/auth/useEffectivePages.js';
import LoadingScreen from '../components/common/LoadingScreen.jsx';
import AppLayout from '../components/layout/AppLayout.jsx';

// Lazy-loaded pages
const LoginPage = lazy(() => import('../pages/auth/LoginPage.jsx'));
const RegisterPage = lazy(() => import('../pages/auth/RegisterPage.jsx'));
const AcceptInvitationPage = lazy(() => import('../pages/auth/AcceptInvitationPage.jsx'));
const SetPasswordPage = lazy(() => import('../pages/auth/SetPasswordPage.jsx'));
const DashboardPage = lazy(() => import('../pages/dashboard/DashboardPage.jsx'));
const ClientsPage = lazy(() => import('../pages/clients/ClientsPage.jsx'));
const ClientDetailPage = lazy(() => import('../pages/clients/ClientDetailPage.jsx'));
const WebsitesPage = lazy(() => import('../pages/websites/WebsitesPage.jsx'));
const WebsiteDetailPage = lazy(() => import('../pages/websites/WebsiteDetailPage.jsx'));
const MembersPage = lazy(() => import('../pages/members/MembersPage.jsx'));
const IntegrationsPage = lazy(() => import('../pages/integrations/IntegrationsPage.jsx'));
const AIAssistantPage = lazy(() => import('../pages/ai/AIAssistantPage.jsx'));
const ReportsPage = lazy(() => import('../pages/reports/ReportsPage.jsx'));
const ChartsPage = lazy(() => import('../pages/charts/ChartsPage.jsx'));
const OwnTrackingPage = lazy(() => import('../pages/siteTracking/OwnTrackingPage.jsx'));

// Old Own Analytics links open the same view on Own Tracking
function OwnAnalyticsRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/site-tracking${search}`} replace />;
}
const InsightsPage = lazy(() => import('../pages/insights/InsightsPage.jsx'));
const ContentTrackerPage = lazy(() => import('../pages/tracker/ContentTrackerPage.jsx'));

const AiSearchPage = lazy(() => import('../pages/aiSearch/AiSearchPage.jsx'));
const BlogStudioPage = lazy(() => import('../pages/blog/BlogStudioPage.jsx'));

function ProtectedRoute({ children }) {
  const isAuthenticated = useSelector(selectIsAuthenticated);
  const user = useSelector(selectCurrentUser);
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  // Accounts created with a temporary password must choose their own first
  if (user?.mustChangePassword) {
    return <Navigate to="/set-password" replace />;
  }
  return children;
}

// Pages an admin hasn't allowed this member go to the first page they can open
function PageAccessGuard({ children }) {
  const { pathname } = useLocation();
  const allowedPages = useEffectivePages();
  if (canOpenPage(allowedPages, pageKeyForPath(pathname))) return children;
  const fallback = firstAllowedHref(allowedPages);
  if (fallback && fallback !== pathname) return <Navigate to={fallback} replace />;
  return (
    <div className="max-w-md mx-auto mt-24 text-center text-sm text-surface-500">
      You don't have access to any pages in this workspace yet. Ask an administrator to give you access.
    </div>
  );
}

// First sign-in screen: only for signed-in accounts still on a temporary password
function FirstLoginRoute({ children }) {
  const isAuthenticated = useSelector(selectIsAuthenticated);
  const user = useSelector(selectCurrentUser);
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (!user?.mustChangePassword) return <Navigate to="/" replace />;
  return children;
}

export default function AppRouter() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Routes>
        {/* Public Authentication Routes */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
        <Route
          path="/set-password"
          element={
            <FirstLoginRoute>
              <SetPasswordPage />
            </FirstLoginRoute>
          }
        />

        {/* Protected Agency Application Routes */}
        <Route
          path="/"
          element={
            <ProtectedRoute>
              <PageAccessGuard>
                <AppLayout />
              </PageAccessGuard>
            </ProtectedRoute>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="clients" element={<ClientsPage />} />
          <Route path="clients/:clientId" element={<ClientDetailPage />} />
          <Route path="websites" element={<WebsitesPage />} />
          <Route path="websites/:websiteId" element={<WebsiteDetailPage />} />
          <Route path="members" element={<MembersPage />} />
          {/* Roles were replaced by Super Admin / Member with per-member access */}
          <Route path="settings/roles" element={<Navigate to="/members" replace />} />
          <Route path="settings/integrations" element={<IntegrationsPage />} />
          <Route path="integrations" element={<Navigate to="/settings/integrations" replace />} />
          <Route path="ai-assistant" element={<AIAssistantPage />} />
          <Route path="reports" element={<ReportsPage />} />
          <Route path="charts" element={<ChartsPage />} />
          <Route path="insights" element={<InsightsPage />} />
          <Route path="tracker" element={<ContentTrackerPage />} />
          <Route path="ai-search" element={<AiSearchPage />} />
          <Route path="blog" element={<BlogStudioPage />} />
          <Route path="site-tracking" element={<OwnTrackingPage />} />
          {/* Own Analytics was merged into Own Tracking; keep old links working */}
          <Route path="own-analytics" element={<OwnAnalyticsRedirect />} />
          <Route path="selected-pages" element={<Navigate to="/tracker#selected-pages" replace />} />
        </Route>

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
