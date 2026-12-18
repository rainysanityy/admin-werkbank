/**
 * Kopie von backend/src/offboardingTemplates.ts für den Demo-Modus (ein Test prüft, dass beide gleich sind).
 * Standard-Vorlage für das Offboarding (eine für alle Rollen). Admins und Rollen mit „Offboarding: Bearbeiten“
 * passen sie unter Offboarding → Vorlage an (Tabelle offboarding_templates); ohne gespeicherte Vorlage gilt diese hier.
 * Phasen: before = vor dem letzten Tag, lastday = letzter Tag, after = danach.
 * Zuständig: it = IT/Admins, uhd = User-Help-Desk, lead = Führungskraft.
 */
export const OFF_PHASES = ['before', 'lastday', 'after'] as const;
export const OFF_OWNERS = ['it', 'uhd', 'lead'] as const;
export type OffPhase = (typeof OFF_PHASES)[number];
export type OffOwner = (typeof OFF_OWNERS)[number];
export interface OffTemplateStep { phase: OffPhase; title: string; description: string; owner: OffOwner; link: string }

const s = (phase: OffPhase, owner: OffOwner, title: string, description = '', link = ''): OffTemplateStep => ({ phase, owner, title, description, link });

export const DEFAULT_OFFBOARDING: OffTemplateStep[] = [
  s('before', 'lead', 'Austritt und letzten Arbeitstag bestätigen', 'Ticket oder Personalmeldung als Nachweis in der Notiz festhalten.'),
  s('before', 'lead', 'Übergabe besprechen: Aufgaben, Projekte, laufende Tickets', 'Offene Aufgaben oben unter „Was noch offen ist“ an die Nachfolge übertragen.', '/aufgaben'),
  s('before', 'lead', 'Doku-Verantwortung übertragen', 'Dokumente der Person bekommen eine neue verantwortliche Person (Wiedervorlage geht sonst ins Leere).', '/werkzeuge/doku'),
  s('before', 'lead', 'Vertretungen und Rufbereitschaft nach dem letzten Tag neu planen', '', '/werkzeuge/anwesenheit'),
  s('before', 'it', 'Wissen sichern: Zugänge und Kennwörter notieren, die die Person kennt', 'Nur auflisten, nicht weitergeben. Die Liste braucht es nach dem letzten Tag zum Ändern.'),
  s('lastday', 'uhd', 'Geräte zurücknehmen, auf Wunsch mit Unterschrift', 'Lager → Personen → Sammelrücknahme. Fehlende Geräte im Ticket vermerken.', '/lager/personen'),
  s('lastday', 'uhd', 'Transponder und Schlüssel zurücknehmen', 'Nicht zurückgegebene als verloren melden und im Schließsystem sperren.', '/lager/transponder'),
  s('lastday', 'it', 'Konto sperren und Sitzungen beenden', 'Mit dem Knopf „Konto sperren“ oben, oder unter Einstellungen → Nutzer.', '/einstellungen'),
  s('lastday', 'it', 'Postfach: Abwesenheitsnotiz oder Weiterleitung einrichten', 'Nach Vorgabe der Führungskraft und des Datenschutzes.'),
  s('after', 'it', 'Persönliche SSH-Schlüssel und RDP-Zugänge im Vault löschen', 'Und die öffentlichen Schlüssel auf den Servern entfernen (authorized_keys).', '/vault'),
  s('after', 'it', 'Kennwörter ändern, die die Person kannte', 'Liste aus „Wissen sichern“. Gemeinsame Zugänge, Notfallkennwörter, Gerätekennwörter.', '/vault'),
  s('after', 'it', 'Gruppen, Verteiler und Freigaben entfernen', 'Keycloak-Gruppen, Mail-Verteiler, Dateifreigaben, Lizenzen.'),
  s('after', 'it', 'Konto nach Ablauf der Aufbewahrungsfrist löschen', 'Einstellungen → Nutzer → Konto löschen.', '/einstellungen'),
];
