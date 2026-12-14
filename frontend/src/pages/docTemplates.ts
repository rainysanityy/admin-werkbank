/** Vorlagen für neue Dokumentationsseiten (Gliederungen angelehnt an BSI-Standard 200-2 / 200-4). */
export const DOC_TEMPLATES: { id: string; name: string; desc: string; content: (title: string) => string }[] = [
  { id: 'leer', name: 'Leere Seite', desc: 'Ohne Gliederung beginnen', content: (t) => `# ${t}\n\n` },
  {
    id: 'isk', name: 'Informationssicherheitskonzept', desc: 'Gliederung nach BSI-Standard 200-2 (Standard-Absicherung)',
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
    id: 'betrieb', name: 'Betriebshandbuch', desc: 'Betrieb eines Systems oder Dienstes',
    content: (t) => `# ${t}

## Überblick

- **Zweck:**
- **Verantwortlich:**
- **Server:**
- **Abhängigkeiten:**

## Architektur

## Regelbetrieb

### Tägliche Aufgaben
- [ ] Monitoring prüfen

### Wöchentliche Aufgaben
- [ ] Updates einspielen (Wartungsfenster)

## Datensicherung und Wiederherstellung

| Was | Wie oft | Aufbewahrung | Wiederherstellung getestet |
|---|---|---|---|

## Zugänge

Zugangsdaten liegen im **Tresor** der Werkbank, nicht in diesem Dokument.

## Bekannte Störungen und Lösungen

## Ansprechpartner
`,
  },
  {
    id: 'notfall', name: 'Notfallhandbuch', desc: 'Sofortmaßnahmen und Wiederanlauf (BSI 200-4)',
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
];
