// Geliştirme koşucusu: Vite sunucusu + Electron. main/preload ve host önceden derlenmiş olmalı
// (`pnpm dev` bunu yapar). Electron çıkınca Vite kapanır; host detached olduğu için yaşar.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import electronYolu from 'electron';
import { createServer } from 'vite';

const kok = fileURLToPath(new URL('..', import.meta.url));
const sunucu = await createServer({ configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)) });
await sunucu.listen();
const url = sunucu.resolvedUrls?.local[0];
if (url === undefined) throw new Error('Vite adresi alınamadı');

// React Refresh önsözü satır içi betiktir; CSP'de 'unsafe-inline' yerine yalnız onun özeti.
const onsoz = react.preambleCode.replace('__BASE__', '/');
const ozet = `sha256-${createHash('sha256').update(onsoz).digest('base64')}`;

const ortam = { ...process.env, OFIS_RENDERER_URL: url, OFIS_GELISTIRME_BETIK_OZETI: ozet };
delete ortam.ELECTRON_RUN_AS_NODE;
console.log(`[gelistir] renderer ${url}`);
const electron = spawn(electronYolu, ['.'], { cwd: kok, stdio: 'inherit', env: ortam });

const bitir = async (kod) => {
  await sunucu.close();
  process.exit(kod);
};
electron.on('exit', (kod) => void bitir(kod ?? 0));
for (const sinyal of ['SIGINT', 'SIGTERM']) process.on(sinyal, () => electron.kill(sinyal));
