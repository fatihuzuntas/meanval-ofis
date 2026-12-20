// Paket vitest yapılandırmalarının ortak tabanı.
import { defineProject } from 'vitest/config';

// Workspace paketleri build'siz, kaynaktan (src/index.ts) çözülsün.
const kosullar = ['@ofis/kaynak', 'module', 'node', 'development|production'];

/** Kökten `pnpm test` tüm projeleri paralel koşar (çekirdek başına bir işçi; başka koşular da
 *  aynı anda olabilir): süreç başlatan ve jsdom render eden testler yükte 5 sn varsayılanını aşabiliyordu.
 *  Testin kendi beklemeleri ve sınadığı süreler değişmez; yalnız dış güvenlik payı genişler. */
export const TEST_ZAMAN_ASIMI_MS = 20_000;

export function paketYapilandirmasi(ad: string, ek: { setupFiles?: string[] } = {}) {
  return defineProject({
    resolve: { conditions: kosullar },
    ssr: { resolve: { conditions: kosullar, externalConditions: kosullar } },
    test: {
      name: ad,
      environment: 'node',
      include: ['test/**/*.test.ts'],
      // node:sqlite deneysel uyarısını sustur; host da bu bayrakla başlar (plan §3.3).
      execArgv: ['--disable-warning=ExperimentalWarning'],
      testTimeout: TEST_ZAMAN_ASIMI_MS,
      hookTimeout: TEST_ZAMAN_ASIMI_MS,
      ...(ek.setupFiles === undefined ? {} : { setupFiles: ek.setupFiles }),
    },
  });
}
