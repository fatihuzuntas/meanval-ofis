// node-pty yükleyici: spawn-helper'ı çalıştırılabilir olan ilk kopyayı seçer (S16 §1-2).
// node-pty 1.1.0 yardımcıyı yalnız kendi `prebuilds/<platform>-<arch>/spawn-helper` yolundan çözer, değiştirme
// seçeneği yoktur. pnpm deposundaki kopya 0644 gelir (posix_spawnp failed) ve depo sabit bağ olduğu için
// ona chmod yapılmaz. Paketli düzende host.mjs yanındaki kopya (esbuild.config.mjs 0755 yapar) kullanılır;
// geliştirmede (tsx, dist/main.js, vitest) aynı hazır kopya `packages/host/dist/paket` altından çözülür.
import { accessSync, constants, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type NodePty = typeof import('node-pty');

const PAKET = 'node-pty';
/** node-pty `loadNativeModule` arama sırası (lib/utils.js); yardımcı, bulunan pty.node'un yanındadır. */
const YEREL_DIZINLER = ['build/Release', 'build/Debug', `prebuilds/${process.platform}-${process.arch}`] as const;

/** Paketin kullanacağı spawn-helper yolu; pty.node hiç yoksa null. */
export function spawnYardimcisiYolu(paketKoku: string): string | null {
  for (const dizin of YEREL_DIZINLER) {
    if (existsSync(join(paketKoku, dizin, 'pty.node'))) return join(paketKoku, dizin, 'spawn-helper');
  }
  return null;
}

/** Aday paket kökleri: önce Node çözümü (paketli: host.mjs yanı), sonra geliştirmedeki hazır kopya. */
export function ptyAdaylari(modulUrl: string): string[] {
  const adaylar: string[] = [];
  try {
    adaylar.push(dirname(createRequire(modulUrl).resolve(`${PAKET}/package.json`)));
  } catch {
    // Çözülemedi; hazır kopya denenir.
  }
  // Kaynak `src/terminal/ptyYukle.ts` ya da `dist/terminal/ptyYukle.js`: iki üst dizin paket köküdür.
  const hostKoku = resolve(dirname(fileURLToPath(modulUrl)), '..', '..');
  adaylar.push(join(hostKoku, 'dist', 'paket', 'node_modules', PAKET));
  return [...new Set(adaylar)];
}

const calistirilabilir = (yol: string): boolean => {
  try {
    accessSync(yol, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** spawn-helper'ı çalıştırılabilir ilk aday; yoksa ne yapılacağını söyleyen hata. */
export function ptyPaketiSec(adaylar: readonly string[]): string {
  const yoklanan: string[] = [];
  for (const kok of adaylar) {
    const yardimci = spawnYardimcisiYolu(kok);
    if (yardimci === null) continue;
    if (calistirilabilir(yardimci)) return kok;
    yoklanan.push(yardimci);
  }
  const ayrinti = yoklanan.length > 0 ? ` Çalıştırılamayan: ${yoklanan.join(', ')}.` : '';
  throw new Error(
    `node-pty kullanılamıyor: spawn-helper çalıştırılabilir kopya bulunamadı.${ayrinti} ` +
      'Geliştirmede önce `pnpm --filter @ofis/host bundle` çalıştırın (hazır kopyayı dist/paket altına kurar).',
  );
}

let onbellek: NodePty | undefined;

/** node-pty'yi bir kez yükler; sonraki çağrılar aynı modülü döndürür. */
export function ptyYukle(modulUrl: string = import.meta.url): NodePty {
  if (onbellek !== undefined) return onbellek;
  const kok = ptyPaketiSec(ptyAdaylari(modulUrl));
  onbellek = createRequire(modulUrl)(kok) as NodePty;
  return onbellek;
}
