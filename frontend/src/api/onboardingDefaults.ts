/* Kopie von backend/src/onboardingTemplates.ts – nur für den Demo-Modus */
/**
 * Standard-Vorlagen für das Onboarding je Rolle. Admins können sie unter Onboarding → Vorlagen anpassen
 * (Tabelle onboarding_templates); ohne gespeicherte Vorlage gilt diese hier.
 * Phasen: before = vor dem ersten Tag, day1 = erster Tag, week1 = erste Woche, month1 = erster Monat.
 * Zuständig: it = IT/Admins, person = die neue Person selbst, mentor = Pate/Patin, lead = Führungskraft.
 */
export const PHASES = ['before', 'day1', 'week1', 'month1'] as const;
export const OWNERS = ['it', 'person', 'mentor', 'lead'] as const;
export type Phase = (typeof PHASES)[number];
export type Owner = (typeof OWNERS)[number];
export type OnboardingRole = 'admin' | 'uhd' | 'lead';
export interface TemplateStep { phase: Phase; title: string; description: string; owner: Owner; link: string }

const s = (phase: Phase, owner: Owner, title: string, description = '', link = ''): TemplateStep => ({ phase, owner, title, description, link });

export const DEFAULT_TEMPLATES: Record<OnboardingRole, TemplateStep[]> = {
  admin: [
    s('before', 'it', 'Konto anlegen und Zugang „Admin“ vergeben', 'Einstellungen → Nutzer. Temporäres Kennwort persönlich übergeben, nicht per E-Mail.', '/einstellungen'),
    s('before', 'lead', 'Verpflichtung auf Vertraulichkeit und Datenschutz unterschreiben', 'Vor dem ersten Zugriff auf Systeme; Nachweis zur Personalakte.'),
    s('before', 'it', 'Laptop, Headset und Zubehör ausgeben', 'Lager → Geräte, Ausgabe mit Ticketnummer.', '/lager/geraete'),
    s('before', 'it', 'Türtransponder ausgeben (inkl. Serverraum)', 'Schließprofil nach Funktion; Lager → Transponder.', '/lager/transponder'),
    s('day1', 'person', 'Erste Anmeldung: eigenes Kennwort und Authenticator-App einrichten', 'Keycloak verlangt beides bei der ersten Anmeldung.'),
    s('day1', 'person', 'Vault-TOTP einrichten', 'Eigener zweiter Code nur für den Vault (Vault öffnen → QR-Code scannen).', '/vault'),
    s('day1', 'mentor', 'Rundgang: Startseite, Glocke, Uptime, Aufgaben', 'Wo landen Störungen, wer kümmert sich um was.', '/'),
    s('day1', 'person', 'Benutzerhandbuch der Werkbank lesen', '', '/werkzeuge/doku'),
    s('week1', 'mentor', 'Einweisung Notfallhandbuch und Eskalation', 'Wer wird wann angerufen, wo liegt das ausgedruckte Notfallhandbuch.', '/werkzeuge/doku'),
    s('week1', 'person', 'Informationssicherheitskonzept lesen und bestätigen', 'Bestätigung als Kommentar oder Unterschrift beim ISB.', '/werkzeuge/doku'),
    s('week1', 'it', 'SSH-Schlüssel erzeugen und im Vault ablegen', 'Öffentlichen Schlüssel auf den Servern hinterlegen; Web-SSH testen.', '/ssh'),
    s('week1', 'mentor', 'Patch-Tag, Wartungsfenster und Patch-Stand erklären', '', '/sicherheit/patches'),
    s('week1', 'mentor', 'Backup und Restore zeigen', 'Wo liegen Backups, wie wird wiederhergestellt (Betriebskonzept).'),
    s('month1', 'person', 'Erste eigene Aufgaben übernehmen und abschließen', '', '/aufgaben'),
    s('month1', 'mentor', 'Restore-Test gemeinsam durchführen', ''),
    s('month1', 'lead', 'Feedbackgespräch nach dem ersten Monat', 'Offene Fragen, weitere Schulungen, Rezertifizierung im Kalender.'),
  ],
  uhd: [
    s('before', 'it', 'Konto anlegen und Zugang „User-Help-Desk“ vergeben', 'Einstellungen → Nutzer.', '/einstellungen'),
    s('before', 'lead', 'Verpflichtung auf Vertraulichkeit und Datenschutz unterschreiben', ''),
    s('before', 'it', 'Arbeitsplatz, Headset und Türtransponder bereitstellen', '', '/lager/transponder'),
    s('day1', 'person', 'Erste Anmeldung: eigenes Kennwort und Authenticator-App einrichten', ''),
    s('day1', 'mentor', 'Einweisung Lager: Bestand, Geräte ausgeben und zurücknehmen', 'Jede Ausgabe mit Ticketnummer; Journal ist unveränderlich.', '/lager'),
    s('day1', 'mentor', 'Einweisung Türtransponder: Ausgabe, Rückgabe, Verlust', 'Verlust sofort im Schließsystem sperren und bestätigen.', '/lager/transponder'),
    s('day1', 'person', 'Abteilungs-Links und eigene Links ansehen', '', '/links/abteilung'),
    s('week1', 'mentor', 'Service-Portal: Tickets annehmen, Rückfragen, Abschluss', ''),
    s('week1', 'person', 'Erste Geräteausgabe unter Aufsicht', '', '/lager/geraete'),
    s('week1', 'mentor', 'Datenschutz bei der Rücknahme: Datenträger löschen bzw. vernichten', 'Ausmustern erst nach Löschnachweis.'),
    s('month1', 'person', 'Bei der Inventur mitmachen', '', '/lager'),
    s('month1', 'lead', 'Feedbackgespräch nach dem ersten Monat', ''),
  ],
  lead: [
    s('before', 'it', 'Konto anlegen und Zugang „Abteilungsleiter“ vergeben', 'Einstellungen → Nutzer.', '/einstellungen'),
    s('before', 'it', 'Freigaben für die Rolle prüfen (Seiten und Werkzeuge)', 'Einstellungen → Rollen.', '/einstellungen/rollen'),
    s('day1', 'person', 'Erste Anmeldung: eigenes Kennwort und Authenticator-App einrichten', ''),
    s('day1', 'it', 'Überblick: Startseite, freigegebene Werkzeuge, Glocke', '', '/'),
    s('day1', 'person', 'Abteilungs-Links ansehen', '', '/links/abteilung'),
    s('week1', 'it', 'Transponder der Abteilung gemeinsam durchgehen', 'Jährliche Prüfung der Zutrittsberechtigungen erklären (CSV-Export).', '/lager/transponder'),
    s('week1', 'it', 'Rezertifizierung der Zugänge erklären', 'Halbjährlich: wer braucht welchen Zugang noch?'),
    s('week1', 'person', 'Ansprechpersonen kennen: IT, ISB, Datenschutz', ''),
    s('month1', 'it', 'Rückmeldung: fehlen Werkzeuge oder Freigaben?', ''),
  ],
};
