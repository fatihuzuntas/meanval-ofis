// Kişisel finans (MK3) renderer yardımcıları: `{sinif:'finans', deger}` zarfını açar ve gövdeyi doğrular.
// Finans verisi yalnız yerel rapordur; sağlayıcıya giden önizleme/izin yolu kaldırıldı (öneri 2).
import { KfinansRaporSemasi, KfinansSonucSemasi, KfinansVeriSemasi, type KfinansRapor } from '@ofis/contracts';
import type { Sema } from '../../durum/istemci.js';

type Daralt<T> = { safeParse(d: unknown): { success: true; data: T } | { success: false } };

/** Zarfı açıp `deger`i verilen şemayla doğrular; sınıfı `finans` olmayan yanıt reddedilir. */
export function finansZarfi<T>(deger: Daralt<T>): Sema<T> {
  return {
    safeParse(d) {
      const z = KfinansSonucSemasi.safeParse(d);
      if (!z.success) return { success: false };
      return deger.safeParse(z.data.deger);
    },
  };
}

export interface FinansSatiri {
  id: string;
  tarih: string;
  yon: 'gelir' | 'gider';
  tutarKurus: number;
  paraBirimi: string;
  odeyenKurum: string | null;
  kategori: string;
  karsiTaraf: string | null;
  not: string | null;
  billId: string | null;
}

export interface FinansToplami { paraBirimi: string; gelir: number; gider: number }

function nesne(d: unknown): Record<string, unknown> | null {
  return typeof d === 'object' && d !== null && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
}

export const satirListesi: Daralt<FinansSatiri[]> = {
  safeParse(d) {
    if (!Array.isArray(d)) return { success: false };
    const sonuc: FinansSatiri[] = [];
    for (const o of d) {
      const n = nesne(o);
      if (n === null || typeof n['id'] !== 'string' || typeof n['tarih'] !== 'string') return { success: false };
      const { id, tarih, ...veri } = n;
      const v = KfinansVeriSemasi.safeParse(veri);
      if (!v.success) return { success: false };
      sonuc.push({ id, tarih, ...v.data });
    }
    return { success: true, data: sonuc };
  },
};

export const toplamListesi: Daralt<FinansToplami[]> = {
  safeParse(d) {
    if (!Array.isArray(d)) return { success: false };
    const sonuc: FinansToplami[] = [];
    for (const o of d) {
      const n = nesne(o);
      if (n === null || typeof n['paraBirimi'] !== 'string' || typeof n['gelir'] !== 'number' || typeof n['gider'] !== 'number') {
        return { success: false };
      }
      sonuc.push({ paraBirimi: n['paraBirimi'], gelir: n['gelir'], gider: n['gider'] });
    }
    return { success: true, data: sonuc };
  },
};

export const raporSemasi: Daralt<KfinansRapor> = KfinansRaporSemasi;

const IKI = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM` → ayın ilk ve son günü (takvim tarihi; saat dilimi kayması yok). */
export function ayDonemi(ay: string): { baslangic: string; bitis: string } | null {
  const e = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(ay);
  if (e === null) return null;
  const yil = Number(e[1]);
  const m = Number(e[2]);
  const son = new Date(Date.UTC(yil, m, 0)).getUTCDate();
  return { baslangic: `${e[1]}-${e[2]}-01`, bitis: `${e[1]}-${e[2]}-${IKI(son)}` };
}

export function simdikiAy(): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
  return `${p.find(x => x.type === 'year')?.value ?? '1970'}-${p.find(x => x.type === 'month')?.value ?? '01'}`;
}
