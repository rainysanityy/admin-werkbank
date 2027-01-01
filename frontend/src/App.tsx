import { lazy, Suspense } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { pageLevel, useAuth } from './auth/AuthProvider';
import { AppShell } from './components/AppShell';
import { EmptyState, PageLoader } from './components/ui';
import Home from './pages/Home';

const Dashboard = lazy(() => import('./pages/Dashboard'));

const MonitorDetail = lazy(() => import('./pages/MonitorDetail'));
const Inventory = lazy(() => import('./pages/Inventory'));
const SubnetDetail = lazy(() => import('./pages/SubnetDetail'));
const Vault = lazy(() => import('./pages/Vault'));
const Infrastructure = lazy(() => import('./pages/Infrastructure'));
const Tools = lazy(() => import('./pages/Tools'));
const Stock = lazy(() => import('./pages/Stock'));
const Links = lazy(() => import('./pages/Links'));
const Settings = lazy(() => import('./pages/Settings'));
const Tasks = lazy(() => import('./pages/Tasks'));
const Maintenance = lazy(() => import('./pages/Maintenance'));
const Docs = lazy(() => import('./pages/Docs'));
const SshTerminal = lazy(() => import('./pages/Ssh').then((m) => ({ default: m.SshTerminalPage })));
const HostProfile = lazy(() => import('./pages/HostProfile'));
const Certificates = lazy(() => import('./pages/Certificates'));
const Security = lazy(() => import('./pages/Security'));
const SshMulti = lazy(() => import('./pages/SshMulti'));
const SshSnippetsPage = lazy(() => import('./pages/SshSnippetsPage'));
const SshStart = lazy(() => import('./pages/Ssh').then((m) => ({ default: m.SshStart })));
const RdpSession = lazy(() => import('./pages/Rdp').then((m) => ({ default: m.RdpSessionPage })));
const RdpStart = lazy(() => import('./pages/Rdp').then((m) => ({ default: m.RdpStart })));

function NotFound() {
  return (
    <EmptyState icon="search" title="Seite nicht gefunden">
      <Link className="btn tonal" to="/">Zur Startseite</Link>
    </EmptyState>
  );
}

const taskRoutes = (
  <>
    <Route path="/aufgaben" element={<Tasks />} />
    <Route path="/aufgaben/liste" element={<Tasks view="list" />} />
    <Route path="/aufgaben/zeitstrahl" element={<Tasks view="timeline" />} />
    <Route path="/aufgaben/wiederkehrend" element={<Tasks view="recurring" />} />
  </>
);
const uptimeRoutes = (
  <>
    <Route path="/uptime" element={<Dashboard />} />
    <Route path="/uptime/wartung" element={<Maintenance />} />
    <Route path="/monitore/:id" element={<MonitorDetail />} />
  </>
);
const serverRoutes = (
  <>
    <Route path="/inventar" element={<Inventory />} />
    <Route path="/inventar/netze" element={<Inventory tab="subnets" />} />
    <Route path="/inventar/netze/:id" element={<SubnetDetail />} />
    <Route path="/inventar/patches" element={<MovedTo to="/sicherheit/patches" />} />
    <Route path="/inventar/server/:id" element={<HostProfile />} />
  </>
);
const OnboardingList = lazy(() => import('./pages/Onboarding').then((m) => ({ default: m.OnboardingList })));
const OnboardingDetail = lazy(() => import('./pages/Onboarding').then((m) => ({ default: m.OnboardingDetail })));
const OnboardingTemplates = lazy(() => import('./pages/Onboarding').then((m) => ({ default: m.OnboardingTemplates })));
const OffboardingList = lazy(() => import('./pages/Offboarding').then((m) => ({ default: m.OffboardingList })));
const OffboardingDetail = lazy(() => import('./pages/Offboarding').then((m) => ({ default: m.OffboardingDetail })));
const OffboardingTemplate = lazy(() => import('./pages/Offboarding').then((m) => ({ default: m.OffboardingTemplate })));
const stockRoutes = (
  <>
    <Route path="/lager" element={<Stock />} />
    <Route path="/lager/geraete" element={<Stock tab="devices" />} />
    <Route path="/lager/personen" element={<Stock tab="people" />} />
    <Route path="/lager/transponder" element={<Stock tab="transponder" />} />
    <Route path="/lager/prognose" element={<Stock tab="forecast" />} />
    <Route path="/lager/journal" element={<Stock tab="journal" />} />
  </>
);
// Sicherheit (Härtung, Patch-Stand, Anmeldungen, Sitzungen) sowie SSH und RDP: Admins aller Dienststellen, nicht freigebbar
const securityRoutes = (
  <>
    <Route path="/inventar/ssh" element={<Navigate to="/sicherheit/ssh-sitzungen" replace />} />
    <Route path="/inventar/rdp" element={<Navigate to="/sicherheit/rdp-sitzungen" replace />} />
    <Route path="/rdp" element={<RdpStart />} />
    <Route path="/rdp/sitzung" element={<RdpSession />} />
    <Route path="/ssh" element={<SshStart />} />
    <Route path="/ssh/terminal" element={<SshTerminal />} />
    <Route path="/ssh/mehrere" element={<SshMulti />} />
    <Route path="/ssh/schnellbefehle" element={<SshSnippetsPage />} />
    <Route path="/sicherheit" element={<Security />} />
    <Route path="/sicherheit/patches" element={<Security tab="patches" />} />
    <Route path="/sicherheit/anmeldungen" element={<Security tab="logins" />} />
    <Route path="/sicherheit/honeypot" element={<Security tab="decoys" />} />
    <Route path="/sicherheit/koeder" element={<Navigate to="/sicherheit/honeypot" replace />} />
    <Route path="/sicherheit/honeypod" element={<Navigate to="/sicherheit/honeypot" replace />} />
    <Route path="/sicherheit/ssh-sitzungen" element={<Security tab="ssh" />} />
    <Route path="/sicherheit/rdp-sitzungen" element={<Security tab="rdp" />} />
  </>
);
const onboardingRoutes = (
  <>
    <Route path="/werkzeuge/onboarding" element={<OnboardingList />} />
    <Route path="/werkzeuge/onboarding/vorlagen" element={<OnboardingTemplates />} />
    <Route path="/werkzeuge/onboarding/:id" element={<OnboardingDetail />} />
  </>
);
const offboardingRoutes = (
  <>
    <Route path="/werkzeuge/offboarding" element={<OffboardingList />} />
    <Route path="/werkzeuge/offboarding/vorlage" element={<OffboardingTemplate />} />
    <Route path="/werkzeuge/offboarding/:id" element={<OffboardingDetail />} />
  </>
);
const MeetingList = lazy(() => import('./pages/Meetings').then((m) => ({ default: m.MeetingList })));
const MeetingDetail = lazy(() => import('./pages/Meetings').then((m) => ({ default: m.MeetingDetail })));
const TeamCalendar = lazy(() => import('./pages/TeamCalendar').then((m) => ({ default: m.TeamCalendar })));
// Leitungsebene: Besprechungen und Anwesenheit & Vertretung (freigebbar unter Einstellungen → Rollen)
const meetingRoutes = (
  <>
    <Route path="/werkzeuge/besprechungen" element={<MeetingList />} />
    <Route path="/werkzeuge/besprechungen/:id" element={<MeetingDetail />} />
  </>
);
const docRoutes = (
  <>
    <Route path="/werkzeuge/doku" element={<Docs />} />
    <Route path="/werkzeuge/doku/:id" element={<Docs />} />
  </>
);

/** Verschobene Seite (z. B. Patch-Stand unter Sicherheit): Adresse mit ?host=… mitnehmen */
function MovedTo({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={`${to}${search}`} replace />;
}

/** Besprechungen, Anwesenheit, Doku und Onboarding liegen seit Dezember 2026 unter Werkzeuge: alte Adressen weiterleiten */
function MovedPrefix({ from, to }: { from: string; to: string }) {
  const { pathname, search } = useLocation();
  return <Navigate to={`${to}${pathname.slice(from.length)}${search}`} replace />;
}

/** Alte Adresse /tresor (z. B. Links in älteren Benachrichtigungen) → /vault */
function TresorRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/vault${search}`} replace />;
}

export default function App() {
  const { me } = useAuth();
  if (me.role === 'admin' && !me.main) {
    // Admin einer anderen Dienststelle: nur Bereiche, die je Dienststelle getrennt sind. Das Backend weist alles andere ab.
    return (
      <AppShell>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/links" element={<Links />} />
            <Route path="/infrastruktur" element={<Infrastructure />} />
            {stockRoutes}
            {uptimeRoutes}
            {taskRoutes}
            {serverRoutes}
            {docRoutes}
            {meetingRoutes}
            {onboardingRoutes}
            {offboardingRoutes}
            <Route path="/werkzeuge/anwesenheit" element={<TeamCalendar />} />
            <Route path="/links/abteilung" element={<Links scope="team" />} />
            {securityRoutes}
            <Route path="/zertifikate" element={<Certificates />} />
            <Route path="/vault" element={<Vault />} />
            <Route path="/tresor" element={<TresorRedirect />} />
            <Route path="/werkzeuge" element={<Tools />} />
            <Route path="/werkzeuge/:tool" element={<Tools />} />
            <Route path="/protokoll" element={<Navigate to="/einstellungen/protokoll" replace />} />
            <Route path="/einstellungen/protokoll" element={<Settings tab="audit" />} />
            <Route path="/einstellungen/standorte" element={<Settings tab="sites" />} />
            <Route path="/einstellungen" element={<Navigate to="/einstellungen/standorte" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
    );
  }
  if (me.role === 'uhd' || me.role === 'lead' || me.role === 'extern') {
    // UHD und Abteilungsleiter: Startseite, eigene Links, freigegebene Werkzeuge und die Seiten, die ihnen
    // unter Einstellungen → Rollen freigegeben sind. Das Backend weist alles andere ohnehin ab.
    return (
      <AppShell>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/links" element={<Links />} />
            <Route path="/infrastruktur" element={<Infrastructure />} />
            <Route path="/links/abteilung" element={me.role === 'extern' ? <Navigate to="/links" replace /> : <Links scope="team" />} />
            {pageLevel(me, 'lager') ? stockRoutes : null}
            {pageLevel(me, 'aufgaben') ? taskRoutes : null}
            {pageLevel(me, 'uptime') ? uptimeRoutes : null}
            {pageLevel(me, 'server') ? serverRoutes : null}
            {pageLevel(me, 'doku') ? docRoutes : null}
            {pageLevel(me, 'onboarding') ? onboardingRoutes : null}
            {pageLevel(me, 'offboarding') ? offboardingRoutes : null}
            {pageLevel(me, 'besprechungen') ? meetingRoutes : null}
            {pageLevel(me, 'anwesenheit') ? <Route path="/werkzeuge/anwesenheit" element={<TeamCalendar />} /> : null}
            {pageLevel(me, 'zertifikate') ? <Route path="/zertifikate" element={<Certificates />} /> : null}
            <Route path="/besprechungen/*" element={<MovedPrefix from="/besprechungen" to="/werkzeuge/besprechungen" />} />
            <Route path="/anwesenheit" element={<Navigate to="/werkzeuge/anwesenheit" replace />} />
            <Route path="/doku/*" element={<MovedPrefix from="/doku" to="/werkzeuge/doku" />} />
            <Route path="/onboarding/*" element={<MovedPrefix from="/onboarding" to="/werkzeuge/onboarding" />} />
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
          <Route path="/" element={<Home />} />
          <Route path="/links" element={<Links />} />
          <Route path="/infrastruktur" element={<Infrastructure />} />
          <Route path="/links/abteilung" element={<Links scope="team" />} />
          {taskRoutes}
          {uptimeRoutes}
          {serverRoutes}
          <Route path="/zertifikate" element={<Certificates />} />
          {securityRoutes}
          <Route path="/sicherheit/log-server" element={<Security tab="logserver" />} />
          <Route path="/sicherheit/zugriffe" element={<Security tab="access" />} />
          {docRoutes}
          <Route path="/vault" element={<Vault />} />
          <Route path="/tresor" element={<TresorRedirect />} />
          <Route path="/besprechungen/*" element={<MovedPrefix from="/besprechungen" to="/werkzeuge/besprechungen" />} />
            <Route path="/anwesenheit" element={<Navigate to="/werkzeuge/anwesenheit" replace />} />
            <Route path="/doku/*" element={<MovedPrefix from="/doku" to="/werkzeuge/doku" />} />
            <Route path="/onboarding/*" element={<MovedPrefix from="/onboarding" to="/werkzeuge/onboarding" />} />
            <Route path="/werkzeuge" element={<Tools />} />
          <Route path="/werkzeuge/:tool" element={<Tools />} />
          {stockRoutes}
          {onboardingRoutes}
          {offboardingRoutes}
          {meetingRoutes}
          <Route path="/werkzeuge/anwesenheit" element={<TeamCalendar />} />
          <Route path="/protokoll" element={<Navigate to="/einstellungen/protokoll" replace />} />
          <Route path="/einstellungen/protokoll" element={<Settings tab="audit" />} />
          <Route path="/einstellungen" element={<Settings />} />
          <Route path="/einstellungen/rollen" element={<Settings tab="roles" />} />
          <Route path="/einstellungen/standorte" element={me.sitesOn ? <Settings tab="sites" /> : <Navigate to="/einstellungen" replace />} />
          <Route path="/startseite/rolle/:role" element={<Home />} />
          <Route path="/einstellungen/haertung" element={<Settings tab="hardening" />} />
          <Route path="/einstellungen/statusseite" element={<Settings tab="status" />} />
          <Route path="/einstellungen/zertifikat" element={<Settings tab="certificate" />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}
