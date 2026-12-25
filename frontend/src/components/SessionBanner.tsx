import { useCallback, useSyncExternalStore } from 'react';
import { authSession, keycloak } from '../auth/keycloak';
import type { SessionState } from '../auth/session';
import { Icon } from './Icon';

/** Hinweis, solange Keycloak nicht erreichbar ist: Die Seite bleibt stehen, die Anmeldung wird im Hintergrund erneuert. */
export function SessionBanner() {
  const session = authSession();
  const subscribe = useCallback((fn: () => void) => session?.subscribe(fn) ?? (() => undefined), [session]);
  const state = useSyncExternalStore<SessionState>(subscribe, () => session?.getState() ?? 'ok');
  return (
    <div className="session-banner-host" role="status" aria-live="polite">
      {state === 'offline' ? (
        <div className="banner tone-warning session-banner">
          <Icon name="warning" />
          <div className="body-m"><strong>Anmeldung gerade nicht erreichbar.</strong> Sie können auf der Seite bleiben: Eingaben und offene SSH- und RDP-Sitzungen bleiben erhalten, ein neuer Versuch läuft von selbst.</div>
          <button type="button" className="btn text" onClick={session?.retryNow}>Jetzt versuchen</button>
        </div>
      ) : state === 'ended' ? (
        <div className="banner tone-error session-banner">
          <Icon name="lock" />
          <div className="body-m"><strong>Sitzung beendet.</strong> Bitte melden Sie sich neu an.</div>
          <button type="button" className="btn text" onClick={() => void keycloak().login()}>Neu anmelden</button>
        </div>
      ) : null}
    </div>
  );
}
