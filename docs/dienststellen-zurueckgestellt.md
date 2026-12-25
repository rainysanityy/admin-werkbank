# Dienststellen: zurückgestellt

Stand: 25.12.2026. Die Trennung der Werkbank nach Dienststellen ist abgeschaltet und soll später wieder eingebaut werden.

## Was jetzt gilt

- `SITES_ENABLED` ist leer oder `0` (Vorgabe in `docker-compose.yml`). Die Werkbank arbeitet wie für einen Standort: Jede Person sieht, was ihre Rolle erlaubt.
- Neue Einträge gehören zur Haupt-Dienststelle. Einträge anderer Dienststellen erscheinen, außer im Vault, in denselben Listen, die gespeicherte Dienststelle bleibt unverändert.
- **Ausnahme Vault:** Einträge bleiben getrennt (`vaultSites` in `backend/src/sites.ts`). Sehen und nutzen dürfen sie nur Admins der Dienststelle, zu der sie gehören. Admins ohne Zuordnung zählen zur Haupt-Dienststelle. Hat eine Dienststelle keine Admins mehr, sieht die Haupt-Dienststelle ihre Einträge. Das gilt auch für Suche, Zertifikats-Ablauf, Glocke, Startseite, Honeypots und Zertifikats-Ausrollen. Neue Einträge von Admins einer anderen Dienststelle gehören zu deren Dienststelle.
- **Protokoll:** Admins der Haupt-Dienststelle sehen es vollständig, also auch Namen von Vault-Einträgen anderer Dienststellen. Für alle anderen und für Personen mit eingeschränkter Sicht fehlen diese Vorgänge, und der Export ist gesperrt.
- Die Zuordnungen lassen sich nur mit eingeschalteter Trennung ändern. Wer die Admin-Rolle verliert, verliert auch die Zuordnung.
- `?site=` und `site_id` in Anfragen werden ignoriert, Antworten nennen immer die Haupt-Dienststelle (`backend/src/sitesSwitch.ts`). Die Routen unter `/api/sites` und der Vault-Austausch sind nicht eingebunden.
- Das Service-Portal funktioniert mit und ohne `siteId`. Sein früherer Abgleich `POST /api/integration/sites` richtet nichts an.
- Migrationen 057 bis 068 bleiben. Das Update braucht keine Schritte, egal ob der Server die Trennung schon hatte.

## Was gespeichert bleibt

- Tabelle `sites`, Zuordnungen von Personen, eingeschränkte Sichten und die Spalten `site_id`.
- Übernommene Vault-Einträge sind gewöhnliche Einträge. Noch nicht angenommene Übergaben laufen nach ihrer Frist ab; das Original liegt weiter beim absendenden Eintrag.

## Wieder einschalten

Der vollständige Stand vor dem Abschalten samt Handbuch, Konzepten und Screenshots liegt im Branch `claude/dienststellen-stand-2026-12-25`.

1. `SITES_ENABLED=1` in `.env` und `DEMO_SITES = true` in `frontend/src/api/demo.ts`. In `frontend/src/api/demoAccounts.ts` das Konto der Außenstelle aus dem Branch zurückholen.
2. Handbuch, Konzepte und Screenshots aus dem Branch übernehmen.
3. Service-Portal: die dort zurückgenommene Anbindung wieder einbauen. Die Werkbank zuerst aktualisieren.
4. Vor dem Freigeben auf dem Server prüfen:
   - Alles, was in der Zwischenzeit angelegt wurde, gehört zur Haupt-Dienststelle und muss gegebenenfalls umgezogen werden.
   - Verweise zwischen Einträgen verschiedener Dienststellen (Server an Aufgaben, Vault-Einträge an Servern, Projekte) waren in der Zwischenzeit erlaubt.
   - Personen mit neuem Zugang haben noch keine Zuordnung.

Die Datenbanktests laufen mit eingeschalteter Trennung (`backend/vitest.config.ts`), der abgeschaltete Zustand steht in `backend/test/singleSite.db.test.ts`.
