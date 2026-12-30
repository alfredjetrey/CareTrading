/**
 * Routing. Pages are lazy-loaded (code splitting) so the first paint only
 * downloads what the login screen needs.
 */
import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { RequireAuth } from './auth/RequireAuth';
import { Spinner } from './components/Spinner';
import { ErrorBoundary } from './components/ErrorBoundary';

const LoginPage = lazy(() => import('./pages/LoginPage'));
const RegisterPage = lazy(() => import('./pages/RegisterPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const TradePage = lazy(() => import('./pages/TradePage'));
const OrdersPage = lazy(() => import('./pages/OrdersPage'));
const AdminUsersPage = lazy(() => import('./pages/AdminUsersPage'));
const OversightPage = lazy(() => import('./pages/OversightPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

export default function App() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/" element={<RequireAuth><DashboardPage /></RequireAuth>} />
            <Route path="/trade" element={<RequireAuth roles={['trader']}><TradePage /></RequireAuth>} />
            <Route path="/orders" element={<RequireAuth roles={['trader']}><OrdersPage /></RequireAuth>} />
            <Route path="/admin/users" element={<RequireAuth roles={['admin']}><AdminUsersPage /></RequireAuth>} />
            <Route path="/oversight" element={<RequireAuth roles={['admin', 'auditor']}><OversightPage /></RequireAuth>} />
            <Route path="/profile" element={<RequireAuth><ProfilePage /></RequireAuth>} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
