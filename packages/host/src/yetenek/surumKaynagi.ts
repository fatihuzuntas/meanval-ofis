// Sağlayıcı sürüm kaynağı (yetenek bayatlaması): masaüstünün runtime keşfinde yazdığı runtime.json `surumler`
// alanı ile son özellik yoklamasının `--version` sonucu; hangisi daha yeniyse o geçer. Süreç başlatmaz.
// runtime.json her açılışta yenilenmez: ilk yoklamadan önceki boşluğu kapatır, CLI yükseltmesini yoklama görür.
import { readFileSync, statSync } from 'node:fs';
import { YETENEK_SAGLAYICILARI, type YetenekSaglayici } from '@ofis/contracts';
import type { YetenekDeposu } from './depo.js';

type Surumler = Partial<Record<YetenekSaglayici, string>>;

/** runtime.json içeriğinden sağlayıcı sürümleri; bozuk ya da eksik alan atlanır. */
export function runtimeSurumleri(json: string): Surumler {
  try {
    const v: unknown = JSON.parse(json);
    const s = typeof v === 'object' && v !== null ? (v as Record<string, unknown>)['surumler'] : null;
    if (typeof s !== 'object' || s === null) return {};
    const sonuc: Surumler = {};
    for (const p of YETENEK_SAGLAYICILARI) {
      const d = (s as Record<string, unknown>)[p];
      if (typeof d === 'string' && d.length > 0 && d.length <= 64) sonuc[p] = d;
    }
    return sonuc;
  } catch {
    return {};
  }
}

export function surumKaynagiKur(
  depo: Pick<YetenekDeposu, 'sonSurumler'>, runtimeYolu?: string,
): () => Partial<Record<YetenekSaglayici, string | null>> {
  let onbellek: { zaman: number; surumler: Surumler } | null = null;
  const runtime = (): { zaman: number; surumler: Surumler } | null => {
    if (runtimeYolu === undefined) return null;
    try {
      const zaman = statSync(runtimeYolu).mtimeMs;
      if (onbellek?.zaman !== zaman) onbellek = { zaman, surumler: runtimeSurumleri(readFileSync(runtimeYolu, 'utf8')) };
      return onbellek;
    } catch {
      return null;
    }
  };
  return () => {
    const r = runtime();
    const db = depo.sonSurumler();
    const sonuc: Partial<Record<YetenekSaglayici, string | null>> = {};
    for (const s of YETENEK_SAGLAYICILARI) {
      const rs = r?.surumler[s];
      const d = db[s];
      if (rs !== undefined && r !== null && (d === undefined || r.zaman >= d.zaman)) sonuc[s] = rs;
      else if (d !== undefined) sonuc[s] = d.surum;
    }
    return sonuc;
  };
}
