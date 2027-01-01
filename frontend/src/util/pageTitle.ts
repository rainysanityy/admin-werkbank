/** Titel des Browser-Tabs: „Server & IPs – Werkbank“. Der Zähler der Glocke „(3) “ am Anfang bleibt erhalten. */
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const APP = 'Admin-Werkbank';
const COUNT = /^\(\d+\)\s*/;

/** Seitenname je Adresse; der längste passende Anfang gewinnt */
const TITLES: Record<string, string> = {
  '/aufgaben': 'Aufgaben',
  '/aufgaben/liste': 'Aufgabenliste',
  '/aufgaben/zeitstrahl': 'Aufgaben-Zeitstrahl',
  '/aufgaben/wiederkehrend': 'Wiederkehrende Aufgaben',
  '/uptime': 'Uptime',
  '/uptime/wartung': 'Wartungsfenster',
  '/monitore': 'Monitor',
  '/inventar': 'Server & IPs',
  '/inventar/netze': 'Netze',
  '/inventar/server': 'Server',
  '/ssh': 'SSH',
  '/ssh/terminal': 'SSH-Sitzung',
  '/ssh/mehrere': 'SSH auf mehreren Servern',
  '/ssh/schnellbefehle': 'SSH-Schnellbefehle',
  '/rdp': 'RDP',
  '/rdp/sitzung': 'RDP-Sitzung',
  '/vault': 'Vault',
  '/infrastruktur': 'Bastion',
  '/sicherheit': 'Server-Härtung',
  '/sicherheit/patches': 'Patches',
  '/sicherheit/anmeldungen': 'Anmeldungen',
  '/sicherheit/zugriffe': 'Zugriffsprüfung',
  '/sicherheit/log-server': 'Log-Server',
  '/sicherheit/honeypot': 'Honeypot',
  '/sicherheit/ssh-sitzungen': 'SSH-Sitzungen',
  '/sicherheit/rdp-sitzungen': 'RDP-Sitzungen',
  '/zertifikate': 'Zertifikate',
  '/lager': 'Lager',
  '/lager/geraete': 'Lager: Geräte',
  '/lager/personen': 'Lager: Personen',
  '/lager/transponder': 'Transponder',
  '/lager/prognose': 'Lager: Prognose',
  '/lager/journal': 'Lagerjournal',
  '/werkzeuge': 'Werkzeuge',
  '/werkzeuge/csv-ersteller': 'CSV-Ersteller',
  '/werkzeuge/whiteboard': 'Whiteboard',
  '/werkzeuge/zertifikat': 'Zertifikat auslesen',
  '/werkzeuge/firewall-antrag': 'Firewall-Antrag',
  '/werkzeuge/doku': 'Dokumentation',
  '/werkzeuge/onboarding': 'Onboarding',
  '/werkzeuge/onboarding/vorlagen': 'Onboarding-Vorlagen',
  '/werkzeuge/offboarding': 'Offboarding',
  '/werkzeuge/offboarding/vorlage': 'Offboarding-Vorlage',
  '/werkzeuge/besprechungen': 'Besprechungen',
  '/werkzeuge/anwesenheit': 'Anwesenheit & Vertretung',
  '/links': 'Links',
  '/links/abteilung': 'Links der Abteilung',
  '/einstellungen': 'Nutzer',
  '/einstellungen/rollen': 'Rollen',
  '/einstellungen/standorte': 'Dienststellen',
  '/einstellungen/haertung': 'Härtung',
  '/einstellungen/statusseite': 'Statusseite',
  '/einstellungen/zertifikat': 'Zertifikat der Werkbank',
  '/einstellungen/protokoll': 'Protokoll',
  '/startseite/rolle': 'Startseite je Rolle',
};

export function sectionTitle(path: string): string {
  for (let p = path.replace(/\/+$/, ''); p; p = p.slice(0, p.lastIndexOf('/'))) {
    const t = TITLES[p];
    if (t) return `${t} – Werkbank`;
  }
  return APP;
}

const current = (): string => document.title.replace(COUNT, '');

export function setTitle(title: string): void {
  document.title = `${COUNT.exec(document.title)?.[0] ?? ''}${title}`;
}

/**
 * Vollständiger Titel, solange die Komponente angezeigt wird; danach wieder der Seitenname.
 * AppShell setzt den Seitennamen im Layout-Effekt, also immer vor diesem Hook.
 */
export function useWindowTitle(title: string | undefined): void {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!title) return;
    setTitle(title);
    // Nach einem Seitenwechsel hat AppShell den neuen Namen schon gesetzt: den nicht überschreiben
    return () => { if (current() === title) setTitle(sectionTitle(pathname)); };
  }, [title, pathname]);
}

/** Name des geöffneten Eintrags voranstellen, z. B. „srv-db01 – Werkbank“ */
export function useDetailTitle(name: string | undefined): void {
  useWindowTitle(name ? `${name} – Werkbank` : undefined);
}
