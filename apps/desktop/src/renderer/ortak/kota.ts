// Üst bar kota gösterimi (plan §9.3): Claude penceresi `7g %87 · 5s %12`, kaynak tarihi görünür,
// eski ya da hiç gözlenmemiş değer canlı sanılmaz; null pencere "bilinmiyor" der.
import type { HesapGorunumu, KotaPenceresi, SimdiKotasi } from '@ofis/contracts';

/** Bu süreden eski gözlem "eski veri" etiketi alır. */
export const ESKI_VERI_ESIGI_MS = 60 * 60 * 1000;

const MODEL_PENCERESI = /^seven_day_model:(.+)$/;
const AILE_PENCERESI = /^seven_day_(opus|sonnet)$/;

export function pencereEtiketi(ad: string): string {
  // Model bazlı 7g pencereleri genel 7g dalından önce: üst bar SIRA'sı yalnız düz '7g'yi tanır.
  const model = MODEL_PENCERESI.exec(ad) ?? AILE_PENCERESI.exec(ad);
  if (model?.[1] !== undefined) return `7g ${model[1].charAt(0).toUpperCase()}${model[1].slice(1)}`;
  if (ad === 'enDolu') return 'en dolu';
  if (/seven|week|7_?d|haft/i.test(ad)) return '7g';
  if (/five|5_?h|saat/i.test(ad)) return '5s';
  return ad;
}

export interface KotaSatiri {
  etiket: string;
  /** 0..100 tam yüzde; null = bilinmiyor. */
  yuzde: number | null;
  sifirlanma: number | null;
  durum: KotaPenceresi['durum'];
}

export interface KotaOzeti {
  satirlar: KotaSatiri[];
  /** Gözlem zamanı; hiç yoksa null. */
  gozlem: number | null;
  eski: boolean;
  ofisDur: boolean;
  tasarruf: boolean;
  saglik: HesapGorunumu['saglik'];
  limitBitis: number | null;
}

const SIRA: Readonly<Record<string, number>> = { '7g': 0, '5s': 1 };

/** İlk Claude hesabının özeti; Claude hesabı yoksa null. Üst bar yalnız 7g/5s gösterir (model satırları Hesaplar'da). */
export function claudeKotaOzeti(hesaplar: readonly HesapGorunumu[], simdi: number): KotaOzeti | null {
  const h = hesaplar.find((x) => x.saglayici === 'claude');
  if (h === undefined) return null;
  const satirlar = h.pencereler
    .filter((p) => !pencereEtiketi(p.ad).startsWith('7g '))
    .map((p): KotaSatiri => ({
      etiket: pencereEtiketi(p.ad),
      yuzde: p.kullanim === null ? null : Math.round(p.kullanim * 100),
      sifirlanma: p.sifirlanma,
      durum: p.durum,
    }))
    .sort((a, b) => (SIRA[a.etiket] ?? 9) - (SIRA[b.etiket] ?? 9));
  return {
    satirlar,
    gozlem: h.gozlemTs,
    eski: h.gozlemTs === null || simdi - h.gozlemTs > ESKI_VERI_ESIGI_MS,
    ofisDur: h.ofisDurUstunde,
    tasarruf: h.tasarrufUstunde,
    saglik: h.saglik,
    limitBitis: h.limitBitis,
  };
}

export function kotaMetni(o: KotaOzeti | null): string {
  if (o === null || o.satirlar.length === 0) return 'Kota bilinmiyor';
  return o.satirlar.map((s) => `${s.etiket} ${s.yuzde === null ? 'bilinmiyor' : `%${s.yuzde}`}`).join(' · ');
}

/**
 * `simdi.durum` kotası host'un SAKLANAN gözlemidir (sağlayıcı süreci başlatmaz). `ofisDur`/tasarruf eşikleri bu
 * yanıtta yok: false sayılır; eşik yalnız elle "Yokla" ya da görev kapısında (host) değerlendirilir.
 */
export function saklanmisKotaGorunumu(k: SimdiKotasi): HesapGorunumu {
  return {
    hesapId: k.hesapId, saglayici: k.saglayici, saglik: k.saglik,
    pencereler: k.pencereler.map((p) => ({
      ad: p.ad, kullanim: p.kullanim, sifirlanma: p.sifirlanma, durum: p.durum, ...(p.grup == null ? {} : { grup: p.grup }),
    })),
    haftalik: null, limitBitis: k.limitBitis, gozlemTs: k.observedAt, kaynak: k.source,
    ofisDurUstunde: false, tasarrufUstunde: false, not: null,
    ...(k.kredi == null ? {} : { kredi: k.kredi }),
  };
}

/** `hesap.durum` olayı sağlık ve limit bitişini günceller; pencere yüzdelerine dokunmaz (yeni gözlem değildir). */
export function hesapDurumunuUygula(
  hesaplar: readonly HesapGorunumu[], hesapId: string, saglik: HesapGorunumu['saglik'], limitBitis: number | null,
): HesapGorunumu[] {
  return hesaplar.map((h) => (h.hesapId === hesapId ? { ...h, saglik, limitBitis } : h));
}

const TAKMA_HESAP = /^Hesap \d+$/;

/** Kayıt modunda ham hesap kimliklerine kararlı takma ad üretir; host'un verdiği `Hesap N` korunur. */
export function hesapTakmaAdlari(hesapIdleri: readonly (string | null | undefined)[]): ReadonlyMap<string, string> {
  const harita = new Map<string, string>();
  const kullanilan = new Set<string>();
  for (const id of hesapIdleri) {
    if (typeof id === 'string' && TAKMA_HESAP.test(id)) {
      harita.set(id, id);
      kullanilan.add(id);
    }
  }
  let sayac = 1;
  for (const id of hesapIdleri) {
    if (typeof id !== 'string' || id.length === 0 || harita.has(id)) continue;
    while (kullanilan.has(`Hesap ${sayac}`)) sayac += 1;
    const takma = `Hesap ${sayac}`;
    harita.set(id, takma);
    kullanilan.add(takma);
    sayac += 1;
  }
  return harita;
}

/** Kayıt modunda serbest hesap etiketi veya ham kimlik sızmaz; yalnız kararlı takma ad gösterilir. */
export function hesapGorunenAdi(
  hesapId: string | null,
  hesapEtiketi: string | null,
  kayitModu: boolean,
  harita: ReadonlyMap<string, string>,
): string {
  if (!kayitModu) return hesapEtiketi ?? hesapId ?? 'bilinmiyor';
  if (hesapId !== null) {
    if (TAKMA_HESAP.test(hesapId)) return hesapId;
    return harita.get(hesapId) ?? 'Hesap';
  }
  if (hesapEtiketi !== null && TAKMA_HESAP.test(hesapEtiketi)) return hesapEtiketi;
  return 'bilinmiyor';
}
