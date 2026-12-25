/**
 * Infrastruktur: Oberflächen hinter dem vCenter-Bastion (vCenter, ISP, ISP Plus, Proxy …) als Kacheln.
 * Zeigt nur, was dem Konto freigegeben ist; den Zugriff prüft der Bastion selbst (Kennwort + TOTP, Gruppe je Oberfläche).
 */
import { useAuth } from '../auth/AuthProvider';
import { Icon } from '../components/Icon';
import { EmptyState, PageHead } from '../components/ui';

/** Symbol je Kurzname des Bastions; neue Oberflächen bekommen das allgemeine Server-Symbol */
export function infraIcon(name: string): string {
  if (/^(isp|ppdm)/.test(name)) return 'database';
  if (/proxy|squid/.test(name)) return 'world';
  return 'server';
}

export default function Infrastructure() {
  const { me } = useAuth();
  const apps = me.bastion?.apps ?? [];
  return (
    <>
      <PageHead title="Infrastruktur" sub="Verwaltungsoberflächen im Management-Netz. Sie öffnen sich in einem neuen Tab, angemeldet wird dort mit Kennwort und zweitem Faktor." />
      {apps.length ? (
        <div className="grid cols-3">
          {apps.map((a) => (
            <a key={a.name} href={a.url} target="_blank" rel="noopener noreferrer" className="card outlined interactive category-tile tool-tile">
              <span className="tile-icon tone-primary"><Icon name={infraIcon(a.name)} size={28} /></span>
              <div className="stack gap-xs">
                <span className="title-l row gap-xs">{a.title} <Icon name="external" size={18} /><span className="sr-only">(neuer Tab)</span></span>
                <p className="body-m muted">{hostOf(a.url)}</p>
              </div>
            </a>
          ))}
        </div>
      ) : (
        <EmptyState icon="server" title="Keine Oberfläche freigegeben"><p className="muted">Den Zugang vergibt eine Admin-Person unter Einstellungen → Nutzer.</p></EmptyState>
      )}
    </>
  );
}

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}
