// Preload derlemesi: sandbox preload'ı ESM ve yerel require kullanamaz; tek CJS dosyaya paketlenir.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: fileURLToPath(new URL('./dist/preload', import.meta.url)),
    // false: `tsc -p tsconfig.build.json` aynı klasöre dogrulama.js üretir; silinirse Electron açılmaz.
    emptyOutDir: false,
    target: 'chrome140',
    minify: false,
    sourcemap: false,
    lib: {
      entry: fileURLToPath(new URL('./src/preload/index.ts', import.meta.url)),
      formats: ['cjs'],
      fileName: () => 'index.cjs',
    },
    rolldownOptions: { external: ['electron'] },
  },
  clearScreen: false,
});
