// Service worker derlemesi: tek dosya `dist/sw.js` (iife); PWA derlemesinin üzerine yazmaz.
import { defineConfig } from 'vite';

const KAYNAK_KOSULLARI = ['@ofis/kaynak', 'module', 'browser', 'development|production'];

export default defineConfig({
  root: '.',
  publicDir: false,
  resolve: { conditions: KAYNAK_KOSULLARI },
  // Her derlemede yeni kabuk önbelleği adı: eski önbellek etkinleşmede silinir.
  define: { __CEP_SURUMU__: JSON.stringify(Date.now().toString(36)) },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    target: 'chrome120',
    sourcemap: false,
    lib: { entry: 'src/sw/sw.ts', formats: ['iife'], name: 'meanvalCepSw', fileName: () => 'sw.js' },
  },
  clearScreen: false,
});
