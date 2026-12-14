import { lazy, Suspense } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthProvider';
import { AppShell } from './components/AppShell';
import { EmptyState, PageLoader } from './components/ui';
import Home from './pages/Home';

const Dashboard = lazy(() => import('./pages/Dashboard'));

const MonitorDetail = lazy(() => import('./pages/MonitorDetail'));
const Inventory = lazy(() => import('./pages/Inventory'));
const SubnetDetail = lazy(() => import('./pages/SubnetDetail'));
const Vault = lazy(() => import('./pages/Vault'));
const Tools = lazy(() => import('./pages/Tools'));
const AuditLog = lazy(() => import('./pages/AuditLog'));
const Stock = lazy(() => import('./pages/Stock'));
const Links = lazy(() => import('./pages/Links'));
const Settings = lazy(() => import('./pages/Settings'));
const Tasks = lazy(() => import('./pages/Tasks'));

function NotFound() {
  return (
    <EmptyState icon="search" title="Seite nicht gefunden">
      <Link className="btn tonal" to="/">Zur Startseite</Link>
    </EmptyState>
  );
}

const stockRoutes = (
  <>
    <Route path="/lager" element={<Stock />} />
    <Route path="/lager/geraete" element={<Stock tab="devices" />} />
    <Route path="/lager/journal" element={<Stock tab="journal" />} />
    <Route path="/" element={<Home />} />
    <Route path="/links" element={<Links />} />
  </>
);

export default function App() {
  const { me } = useAuth();
  if (me.role === 'uhd' || me.role === 'lead') {
    // User-Help-Desk: Startseite, Lager, freigegebene Werkzeuge, eigene Links.
    // Abteilungsleiter: Startseite, freigegebene Werkzeuge, eigene Links. Das Backend weist alles andere ohnehin ab.
    return (
      <AppShell>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            {me.role === 'uhd' ? stockRoutes : <><Route path="/" element={<Home />} /><Route path="/links" element={<Links />} /></>}
            <Route path="/werkzeuge" element={<Tools />} />
            <Route path="/werkzeuge/:tool" element={<Tools />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
    );
  }
  return (
    <AppShell>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/aufgaben" element={<Tasks />} />
          <Route path="/aufgaben/liste" element={<Tasks view="list" />} />
          <Route path="/uptime" element={<Dashboard />} />
          <Route path="/monitore/:id" element={<MonitorDetail />} />
          <Route path="/inventar" element={<Inventory />} />
          <Route path="/inventar/netze" element={<Inventory tab="subnets" />} />
          <Route path="/inventar/netze/:id" element={<SubnetDetail />} />
          <Route path="/tresor" element={<Vault />} />
          <Route path="/werkzeuge" element={<Tools />} />
          <Route path="/werkzeuge/:tool" element={<Tools />} />
          {stockRoutes}
          <Route path="/protokoll" element={<AuditLog />} />
          <Route path="/einstellungen" element={<Settings />} />
          <Route path="/einstellungen/haertung" element={<Settings tab="hardening" />} />
          <Route path="/einstellungen/statusseite" element={<Settings tab="status" />} />
          <Route path="/einstellungen/zertifikat" element={<Settings tab="certificate" />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}
