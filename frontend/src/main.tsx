import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './auth/AuthProvider';
import { SnackbarProvider } from './components/ui';
import { ThemeProvider } from './theme/ThemeProvider';
import Pickup, { isPickupUrl } from './pages/Pickup';
import PublicStatus, { isStatusUrl } from './pages/PublicStatus';
import './theme/tokens.css';
import './theme/app.css';
import './theme/omarchy.css';
import './theme/prism.css';
import './theme/werkbank.css';

// Eigenständige Demo-Datei (file://): Routen im #-Teil der Adresse
const Router = import.meta.env.VITE_HASH_ROUTER === '1' ? HashRouter : BrowserRouter;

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
