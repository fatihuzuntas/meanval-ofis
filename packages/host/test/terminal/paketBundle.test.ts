// Paketlenmiş host.mjs'den node-pty çözümü (S16 §2). Yalnız taze bundle sonrası koşar:
// `pnpm --filter @ofis/host test:paket` (önce esbuild.config.mjs, sonra OFIS_PAKET_TESTI=1 ile bu dosya).
import { accessSync, constants } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { NodePty } from '../../src/terminal/ptyYukle.js';

const KOK = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const PAKET = join(KOK, 'packages', 'host', 'dist', 'paket');
const HOST_MJS = join(PAKET, 'host.mjs');
const PREBUILD = `prebuilds/${process.platform}-${process.arch}`;

function dumanCikisi(pty: NodePty): Promise<number> {
  return new Promise((tamam, hata) => {
    const zaman = setTimeout(() => hata(new Error('pty çıkmadı')), 10_000);
    pty.spawn('/usr/bin/true', [], {}).onExit(({ exitCode }) => {
      clearTimeout(zaman);
      tamam(exitCode);
    });
  });
}

describe.runIf(process.env.OFIS_PAKET_TESTI === '1')('bundle çıktısı (dist/paket)', () => {
  it('host.mjs konumundan çözülen node-pty kopyanın içinde; /usr/bin/true 0 ile çıkar', async () => {
    const gerekli = createRequire(HOST_MJS);
    const giris = gerekli.resolve('node-pty');
    expect(relative(PAKET, giris).startsWith('..')).toBe(false);
    expect(() => accessSync(join(PAKET, 'node_modules', 'node-pty', PREBUILD, 'spawn-helper'), constants.X_OK)).not.toThrow();
    expect(await dumanCikisi(gerekli('node-pty') as NodePty)).toBe(0);
  });
});
