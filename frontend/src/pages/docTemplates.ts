/** Vorlagen für neue Dokumentationsseiten (Gliederungen angelehnt an BSI-Standard 200-2 / 200-4 und IT-Grundschutz OPS.1.1.2/DER.2.1). */
import type { HostItem } from '../api/types';

/** Angaben für die Vorlage (Serverdoku: ausgewählter Server aus „Server & IPs“) */
export interface TemplateCtx { host?: HostItem | null; owner?: string }
export interface DocTemplate {
  id: string; name: string; desc: string; icon: string;
  /** vorgeschlagenes Prüfintervall in Monaten (null = keine Wiedervorlage, z. B. Störungsbericht) */
  review: number | null;
  /** Serverdoku: Server auswählen und Felder vorbelegen */
  host?: boolean;
  content: (title: string, ctx?: TemplateCtx) => string;
}
const ENV: Record<string, string> = { prod: 'Produktion', test: 'Test', dev: 'Entwicklung', other: 'Sonstige' };
const cell = (v: string | null | undefined) => (v ?? '').replace(/\|/g, '/').replace(/\n/g, ' ');

export const DOC_TEMPLATES: DocTemplate[] = [
  { id: 'leer', name: 'Leere Seite', desc: 'Ohne Gliederung beginnen', icon: 'file', review: null, content: (t) => `# ${t}\n\n` },
  {
    id: 'server', name: 'Serverdokumentation', desc: 'Steckbrief, Dienste, Sicherung, Wartung – Angaben aus „Server & IPs“ vorbelegt', icon: 'server', review: 12, host: true,
    content: (t, ctx) => {
      const h = ctx?.host;
      return `# ${t}

| | |
|---|---|
| Servername | ${cell(h?.hostname)} |
| IP-Adresse | ${cell(h?.ip)}${h?.subnet_name ? ` (${cell(h.subnet_name)}${h.vlan ? `, VLAN ${h.vlan}` : ''})` : ''} |
| Betriebssystem | ${cell(h?.os)} |
| Umgebung | ${h ? ENV[h.environment] ?? cell(h.environment) : ''} |
| Standort | ${cell(h?.location)} |
| Zweck | ${cell(h?.purpose)} |
| Verantwortlich | ${cell(h?.responsible || ctx?.owner)} |
| Vertretung | |
| Schutzbedarf (V / I / A) | normal / normal / normal |

## 1 Aufgabe und Abhängigkeiten

Wofür wird der Server gebraucht, wer nutzt ihn, welche anderen Systeme hängen davon ab?

| Abhängig von | Benötigt von |
|---|---|
| | |

## 2 Hardware bzw. Virtualisierung

| Merkmal | Wert |
|---|---|
| Plattform (physisch / VM / Container-Host) | |
| CPU / RAM | |
| Datenträger | |
| Hersteller-Support bis | |

## 3 Dienste und Ports

| Dienst | Port | Erreichbar aus | Überwacht (Uptime) |
|---|---|---|---|
| | | | |

## 4 Konfiguration und Härtung

- Härtungsstand: siehe Werkbank → Sicherheit → Härtung
- Abweichungen von der Standardhärtung mit Begründung:

## 5 Datensicherung

| Was | Wie oft | Aufbewahrung | Letzter Restore-Test |
|---|---|---|---|
| | | | |

## 6 Wartung und Updates

- Wartungsfenster:
- Patchday-Welle:
- Neustart nötig bei Kernel-Updates: ja / nein

## 7 Zugänge

Zugangsdaten liegen im **Vault** der Werkbank, nicht in diesem Dokument.

## 8 Änderungen

| Datum | Änderung | Wer |
|---|---|---|
| | | |
`;
    },
  },
  {
    id: 'isk', name: 'Informationssicherheitskonzept', desc: 'Gliederung nach BSI-Standard 200-2 (Standard-Absicherung)', icon: 'shield_check', review: 12,
    content: (t) => `# ${t}

| | |
|---|---|
| Geltungsbereich | |
| Verantwortlich (ISB) | |
| Version / Stand | |
| Nächste Überprüfung | |

## 1 Einleitung und Geltungsbereich

Beschreiben Sie, welcher Informationsverbund betrachtet wird und welche Ziele verfolgt werden.

## 2 Strukturanalyse

### 2.1 Geschäftsprozesse und Anwendungen
### 2.2 IT-Systeme
### 2.3 Räume und Gebäude
### 2.4 Kommunikationsverbindungen

## 3 Schutzbedarfsfeststellung

| Objekt | Vertraulichkeit | Integrität | Verfügbarkeit | Begründung |
|---|---|---|---|---|
| | normal | normal | normal | |

## 4 Modellierung (IT-Grundschutz-Bausteine)

| Zielobjekt | Baustein | Bemerkung |
|---|---|---|
| | ISMS.1 | |

## 5 IT-Grundschutz-Check

- [ ] Basis-Anforderungen geprüft
- [ ] Standard-Anforderungen geprüft
- [ ] Abweichungen dokumentiert

## 6 Risikoanalyse (BSI 200-3)

| Gefährdung | Eintritt | Schaden | Risiko | Behandlung |
|---|---|---|---|---|

## 7 Realisierungsplan

| Maßnahme | Verantwortlich | Termin | Status |
|---|---|---|---|

## 8 Restrisiken und Freigabe

> Die Leitung hat die Restrisiken zur Kenntnis genommen und getragen.
`,
  },
  {
    id: 'betrieb', name: 'Betriebshandbuch', desc: 'Regelbetrieb eines Dienstes: Aufgaben, Sicherung, Störungen, Ansprechpartner', icon: 'book', review: 12,
    content: (t, ctx) => `# ${t}

| | |
|---|---|
| Dienst / Verfahren | |
| Verantwortlich | ${cell(ctx?.owner)} |
| Vertretung | |
| Betriebszeiten / Servicezeiten | |
| Server | |

## 1 Überblick

Wozu dient der Dienst, wer nutzt ihn, was passiert, wenn er ausfällt?

## 2 Architektur und Abhängigkeiten

| Komponente | Server | Abhängig von |
|---|---|---|
| | | |

## 3 Regelbetrieb

### Täglich
- [ ] Monitoring und Glocke prüfen
- [ ] Datensicherung der Nacht kontrollieren

### Wöchentlich
- [ ] Härtungs- und Patch-Stand ansehen

### Monatlich
- [ ] Zertifikate mit weniger als 60 Tagen Restlaufzeit verlängern
- [ ] Restore-Test (Stichprobe)

Tipp: Regelmäßige Aufgaben unter Aufgaben → Wiederkehrend hinterlegen, dann legt die Werkbank sie selbst an.

## 4 Starten, Stoppen, Neustart

| Aktion | Befehl / Vorgehen | Hinweis |
|---|---|---|
| Starten | | |
| Stoppen | | |
| Status prüfen | | |

## 5 Datensicherung und Wiederherstellung

| Was | Wie oft | Aufbewahrung | Wiederherstellung getestet |
|---|---|---|---|

## 6 Updates und Wartung

- Wartungsfenster:
- Ankündigung über die Statusseite: ja / nein

## 7 Zugänge

Zugangsdaten liegen im **Vault** der Werkbank, nicht in diesem Dokument.

## 8 Bekannte Störungen und Lösungen

| Symptom | Ursache | Lösung |
|---|---|---|
| | | |

## 9 Ansprechpartner und Eskalation

| Rolle | Name | Erreichbar |
|---|---|---|
| Betrieb | | |
| Hersteller / Dienstleister | | |
`,
  },
  {
    id: 'notfall', name: 'Notfallhandbuch', desc: 'Sofortmaßnahmen und Wiederanlauf (BSI 200-4)', icon: 'lifebuoy', review: 6,
    content: (t) => `# ${t}

> Im Notfall zuerst: Ruhe bewahren, Lage erfassen, Notfallverantwortlichen informieren.

## Alarmierung

| Rolle | Name | Telefon | Vertretung |
|---|---|---|---|
| Notfallbeauftragte/r | | | |
| IT-Leitung | | | |

## Sofortmaßnahmen

1. Betroffene Systeme vom Netz trennen (nicht ausschalten, wenn forensische Sicherung nötig ist).
2. Notfallverantwortliche/n informieren.
3. Lage dokumentieren (Uhrzeit, Beobachtung, Maßnahme).

## Wiederanlaufpläne

### Priorität 1 (maximal tolerierbare Ausfallzeit < 4 h)

### Priorität 2 (< 24 h)

## Wiederherstellung

## Nachbereitung

- [ ] Ursachenanalyse
- [ ] Lessons Learned
- [ ] Notfallhandbuch aktualisiert
`,
  },
  {
    id: 'stoerung', name: 'Störungsbericht', desc: 'Verlauf, Auswirkung, Ursache und Maßnahmen nach einer Störung (DER.2.1)', icon: 'alert_triangle', review: null,
    content: (t, ctx) => `# ${t}

| | |
|---|---|
| Betroffener Dienst / Server | |
| Beginn | TT.MM.JJJJ hh:mm |
| Ende | TT.MM.JJJJ hh:mm |
| Dauer | |
| Schweregrad | niedrig / mittel / hoch / kritisch |
| Ticket | |
| Bericht von | ${cell(ctx?.owner)} |

## 1 Zusammenfassung

Was ist passiert, in zwei bis drei Sätzen?

## 2 Auswirkung

- Wer oder was war betroffen?
- Gab es Datenverlust? ja / nein
- Meldepflicht (Datenschutz, Informationssicherheit) geprüft: ja / nein

## 3 Zeitlicher Ablauf

| Uhrzeit | Ereignis / Maßnahme | Wer |
|---|---|---|
| | Erste Meldung (Monitor, Glocke, Anruf) | |
| | | |
| | Dienst wieder verfügbar | |

## 4 Ursache

Technische Ursache und warum sie nicht früher aufgefallen ist.

## 5 Behebung

Was wurde getan, um den Dienst wiederherzustellen?

## 6 Maßnahmen gegen Wiederholung

| Maßnahme | Verantwortlich | Termin | Aufgabe |
|---|---|---|---|
| | | | #… |

## 7 Lessons Learned

- Was lief gut?
- Was lief schlecht?
- Was ändern wir am Notfall- oder Betriebshandbuch?
`,
  },
];
