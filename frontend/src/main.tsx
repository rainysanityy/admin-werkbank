import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter, MemoryRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './auth/AuthProvider';
import { SnackbarProvider } from './components/ui';
import { ThemeProvider } from './theme/ThemeProvider';
import Pickup, { isPickupUrl } from './pages/Pickup';
import PublicStatus, { isStatusUrl } from './pages/PublicStatus';
import './theme/tokens.css';
import './theme/app.css';
import './theme/prism.css';
import './theme/werkbank.css';
import './theme/terminal.css';
import './theme/motion.css';

// Eigenständige Demo-Datei (file://): Routen im #-Teil der Adresse
// Dateivorschau (abgeschotteter iframe mit about:srcdoc): die Adresse lässt sich nicht ändern, Routen nur im Speicher
function hashRoutesWork(): boolean {
  try { window.history.replaceState(window.history.state, '', window.location.hash || '#/'); return true; } catch { return false; }
}
const Router = import.meta.env.VITE_HASH_ROUTER !== '1' ? BrowserRouter : hashRoutesWork() ? HashRouter : MemoryRouter;

const root = document.getElementById('root');
if (!root) throw new Error('#root fehlt');

// Abholseite und öffentliche Statusseite: ohne Keycloak, ohne App-Rahmen
const publicPage = isPickupUrl() ? <Pickup /> : isStatusUrl() ? <PublicStatus /> : null;
createRoot(root).render(publicPage ? (
  <StrictMode>
    <ThemeProvider>
      {publicPage}
    </ThemeProvider>
  </StrictMode>
) : (
  <StrictMode>
    <ThemeProvider>
      <SnackbarProvider>
        <Router>
          <AuthProvider>
            <App />
          </AuthProvider>
        </Router>
      </SnackbarProvider>
    </ThemeProvider>
  </StrictMode>
));
