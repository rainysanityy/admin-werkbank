import { defineConfig } from 'vitest/config';

// Tests für Logik ohne Oberfläche (Sitzung, Warteschlangen). Getrennt von vite.config.ts (Build und Dev-Proxy).
export default defineConfig({ test: { include: ['test/**/*.test.ts'] } });
