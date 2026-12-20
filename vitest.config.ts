// Kökte `pnpm test` tüm paketleri koşar; her paket kendi vitest.config.ts'ine sahip.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // `tools/*` dizinleri açık yazılır: aynı dizindeki betik dosyaları (ör. showcase-token.mjs) proje sayılmasın.
    projects: ['apps/*', 'packages/*', 'tools/sahte-cli', 'tools/ofis-mac'],
  },
});
