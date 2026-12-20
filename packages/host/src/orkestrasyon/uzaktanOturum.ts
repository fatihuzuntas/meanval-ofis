import { GorevUzaktanAdresParamsSemasi, redact, type GorevUzaktanAdresSonucu } from '@ofis/contracts';
import type { Db } from '../db.js';
import type { IpcSunucusu } from '../ipc/sunucu.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { GorevDeposu } from './depo.js';

interface UzaktanOturumSecenekleri {
  db: Db;
  kayitModuAcik: () => boolean;
}

interface UzaktanOturumDeposu {
  yaz(runId: string, url: string | null): void;
  oku(runId: string): GorevUzaktanAdresSonucu;
}

export function uzaktanOturumDeposuKur(k: UzaktanOturumSecenekleri): UzaktanOturumDeposu {
  const adresler = new Map<string, string>();
  const gorevler = new GorevDeposu(k.db);
  return {
    yaz(runId, url) {
      if (url === null) adresler.delete(runId);
      else adresler.set(runId, url);
    },
    oku(runId) {
      try {
        const url = adresler.get(runId);
        if (url === undefined || k.kayitModuAcik() || gorevler.kosuHassasiyeti(runId) !== 'is' || redact(url) !== url) {
          return { url: null };
        }
        return { url };
      } catch {
        return { url: null };
      }
    },
  };
}

export function uzaktanOturumMetoduKaydet(
  sunucu: Pick<IpcSunucusu, 'metotKaydet'>, depo: UzaktanOturumDeposu,
): void {
  sunucu.metotKaydet('gorev.uzaktanAdres', async params => {
    const p = GorevUzaktanAdresParamsSemasi.safeParse(params);
    if (!p.success) throw new IpcHatasi('gecersiz_istek', redact('Parametreler geçersiz'));
    return depo.oku(p.data.kosuId);
  }, { roller: ['ui'] });
}
