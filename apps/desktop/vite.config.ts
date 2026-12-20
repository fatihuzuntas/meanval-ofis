// Renderer derlemesi. Build'de CSP meta etiketi eklenir (file:// yüklemede başlık yoktur);
// geliştirmede politika main'in başlığından gelir (src/ortak/csp.ts).
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { metaCspMetni } from './src/ortak/csp.js';

const kok = fileURLToPath(new URL('./src/renderer', import.meta.url));
const cikti = fileURLToPath(new URL('./dist/renderer', import.meta.url));

function cspMeta(): Plugin {
  return {
    name: 'ofis-csp-meta',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: metaCspMetni() }, injectTo: 'head-prepend' },
    ],
  };
}

// Workspace paketleri (sahne-model, yerlesim, contracts) derlenmiş dist yerine kaynaktan çözülür:
// `pnpm dev` bayat dist yüzünden sahneyi bozmaz, ayrı derleme adımı gerekmez.
const KAYNAK_KOSULLARI = ['@ofis/kaynak', 'module', 'browser', 'development|production'];

export default defineConfig({
  root: kok,
  resolve: { conditions: KAYNAK_KOSULLARI },
  base: './',
  plugins: [react(), cspMeta()],
  build: { outDir: cikti, emptyOutDir: true, target: 'chrome140', sourcemap: false },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  clearScreen: false,
});
