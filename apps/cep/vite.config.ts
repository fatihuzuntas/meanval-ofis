// Meanval Cep PWA derlemesi. Build'de CSP meta etiketi eklenir (röle başlığıyla aynı politika, §8);
// `frame-ancestors` meta içinde geçmez, yalnız röle başlığında.
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Workspace paketleri derlenmiş dist yerine kaynaktan çözülür (masaüstü renderer ile aynı koşullar).
const KAYNAK_KOSULLARI = ['@ofis/kaynak', 'module', 'browser', 'development|production'];

export const CSP_META = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function cspMeta(): Plugin {
  return {
    name: 'cep-csp-meta',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP_META }, injectTo: 'head-prepend' },
    ],
  };
}

export default defineConfig({
  root: '.',
  base: '/',
  resolve: { conditions: KAYNAK_KOSULLARI },
  plugins: [react(), cspMeta()],
  build: { outDir: 'dist', emptyOutDir: true, target: 'chrome120', sourcemap: false, assetsInlineLimit: 0 },
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    proxy: { '/v1': { target: 'http://127.0.0.1:8787', ws: true, changeOrigin: false } },
  },
  clearScreen: false,
});
