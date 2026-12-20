// `hatirlatma.liste` yanıtının renderer tarafı tolere edici ayrıştırıcısı (v4 §27.1).
// Host işleyicisi ve `@ofis/contracts` şeması M1b-ilaç ile gelir; o zamana dek sonuç burada daraltılır
// (bilinmeyen alan düşer, kapalı küme dışı değer "bilinmiyor" olur). Ad/doz/not yalnız panelde gösterilir.

export type HatirlatmaDurumu = 'planlandi' | 'bildirildi' | 'ertelendi' | 'alindi' | 'atlandi' | 'kacirildi';
export type HatirlatmaDilimi = 'sabah' | 'ogle' | 'aksam' | 'gece' | 'ek1' | 'ek2' | 'ek3' | 'ek4';

export const HATIRLATMA_DURUM_ETIKETLERI: Readonly<Record<HatirlatmaDurumu, string>> = {
  planlandi: 'Planlandı', bildirildi: 'Bildirildi', ertelendi: 'Ertelendi', alindi: 'Alındı', atlandi: 'Atlandı', kacirildi: 'Kaçırıldı',
};
export const HATIRLATMA_DILIM_ETIKETLERI: Readonly<Record<HatirlatmaDilimi, string>> = {
  sabah: 'Sabah', ogle: 'Öğle', aksam: 'Akşam', gece: 'Gece', ek1: 'Ek 1', ek2: 'Ek 2', ek3: 'Ek 3', ek4: 'Ek 4',
};

export interface Hatirlatma {
  readonly id: string;
  readonly dilim: HatirlatmaDilimi | null;
  readonly durum: HatirlatmaDurumu | null;
  /** Epoch ms; yoksa null. */
  readonly zaman: number | null;
  readonly ad: string | null;
  readonly doz: string | null;
  readonly not: string | null;
  /** Revizyon denetimli yanıt için (host `hatirlatma.yanitla`); yoksa null. */
  readonly revizyon: number | null;
  /** Host'un şu an izin verdiği eylemler; bilinmiyorsa null. */
  readonly eylemler: readonly string[] | null;
}

const DURUMLAR = new Set<string>(Object.keys(HATIRLATMA_DURUM_ETIKETLERI));
const DILIMLER = new Set<string>(Object.keys(HATIRLATMA_DILIM_ETIKETLERI));

function nesne(d: unknown): Record<string, unknown> | null {
  return typeof d === 'object' && d !== null && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
}

function metin(d: unknown, sinir = 300): string | null {
  return typeof d === 'string' && d.length > 0 && d.length <= sinir ? d : null;
}

function kalem(d: unknown): Hatirlatma | null {
  const o = nesne(d);
  const id = metin(o?.['id'], 200);
  if (o === null || id === null) return null;
  const dilim = typeof o['dilim'] === 'string' && DILIMLER.has(o['dilim']) ? (o['dilim'] as HatirlatmaDilimi) : null;
  const durum = typeof o['durum'] === 'string' && DURUMLAR.has(o['durum']) ? (o['durum'] as HatirlatmaDurumu) : null;
  const z = o['zaman'];
  return {
    id, dilim, durum,
    zaman: typeof z === 'number' && Number.isFinite(z) ? z : null,
    ad: metin(o['ad']), doz: metin(o['doz']), not: metin(o['not'], 1000),
    revizyon: typeof o['revizyon'] === 'number' && Number.isInteger(o['revizyon']) && o['revizyon'] > 0 ? o['revizyon'] : null,
    eylemler: Array.isArray(o['eylemler']) ? o['eylemler'].filter((e): e is string => typeof e === 'string') : null,
  };
}

/** Yanıt `{hatirlatmalar: [...]}` ya da doğrudan dizi olabilir; ayrıştırılamazsa başarısız. */
export const hatirlatmaListesiSemasi = {
  safeParse(d: unknown): { success: true; data: readonly Hatirlatma[] } | { success: false } {
    const o = nesne(d);
    const dizi = Array.isArray(d) ? d : o !== null && Array.isArray(o['hatirlatmalar']) ? (o['hatirlatmalar'] as unknown[]) : null;
    if (dizi === null) return { success: false };
    return { success: true, data: dizi.map(kalem).filter((k): k is Hatirlatma => k !== null) };
  },
};
