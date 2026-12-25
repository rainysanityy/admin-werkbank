import { defineConfig } from 'vitest/config';

// Die DB-Tests (*.db.test.ts) teilen sich eine Test-Datenbank (z. B. page_grants) –
// Testdateien deshalb nacheinander ausführen, damit sie sich nicht gegenseitig stören.
export default defineConfig({
  // Dienststellen sind zurückgestellt, ihre Tests laufen mit eingeschaltetem Schalter weiter; singleSite.db.test.ts prüft den Normalfall
  test: { fileParallelism: false, env: { SITES_ENABLED: process.env.SITES_ENABLED ?? '1' } },
});
