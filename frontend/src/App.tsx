import { lazy, Suspense } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthProvider';
import { AppShell } from './components/AppShell';
import { EmptyState, PageLoader } from './components/ui';
import Dashboard from './pages/Dashboard';

const MonitorDetail = lazy(() => import('./pages/MonitorDetail'));
const Inventory = lazy(() => import('./pages/Inventory'));
const SubnetDetail = lazy(() => import('./pages/SubnetDetail'));
const Vault = lazy(() => import('./pages/Vault'));
const Tools = lazy(() => import('./pages/Tools'));
const AuditLog = lazy(() => import('./pages/AuditLog'));
const Stock = lazy(() => import('./pages/Stock'));

function NotFound() {
  return (
    <EmptyState icon="search" title="Seite nicht gefunden">
      <Link className="btn tonal" to="/">Zur Übersicht</Link>
    </EmptyState>
  );
}

const stockRoutes = (
  <>
    <Route path="/lager" element={<Stock />} />
    <Route path="/lager/geraete" element={<Stock tab="devices" />} />
    <Route path="/lager/journal" element={<Stock tab="journal" />} />
  </>
);

export default function App() {
  const { me } = useAuth();
  if (me.role === 'uhd') {
    // User-Help-Desk: nur das Lager (das Backend weist alles andere ohnehin ab)
    return (
      <AppShell>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            {stockRoutes}
            <Route path="*" element={<Navigate to="/lager" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
    );
  }
  return (
    <AppShell>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/monitore/:id" element={<MonitorDetail />} />
          <Route path="/inventar" element={<Inventory />} />
          <Route path="/inventar/netze" element={<Inventory tab="subnets" />} />
          <Route path="/inventar/netze/:id" element={<SubnetDetail />} />
          <Route path="/tresor" element={<Vault />} />
          <Route path="/werkzeuge" element={<Tools />} />
          <Route path="/werkzeuge/:tool" element={<Tools />} />
          {stockRoutes}
          <Route path="/protokoll" element={<AuditLog />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}
