import { defineConfig } from 'vitest/config';

// Die DB-Tests (*.db.test.ts) teilen sich eine Test-Datenbank (z. B. page_grants) –
// Testdateien deshalb nacheinander ausführen, damit sie sich nicht gegenseitig stören.
export default defineConfig({
  test: { fileParallelism: false },
});
