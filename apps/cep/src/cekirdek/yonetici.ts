// Yönetici (kök) komut isteklerinin Cep durumu: yonetici.liste uygulanışı ve seçiciler (yalnız bellek, önbelleğe yazılmaz).
import {
  cwdGecerliMi, komutGecerliMi, YONETICI_ROZETLERI, yoneticiRozetleri, type YoneticiIstegi, type YoneticiListeYuku,
  type YoneticiRozeti,
} from '@ofis/mobil-protokol';
import type { CepAnlik, OnbellekDilimi, UygulamaSonucu } from './durum.js';

export type YoneticiKurulumu = YoneticiListeYuku['kurulum']['durum'] | 'bilinmiyor';
export type ParmakIziEslesmesi = 'eslesiyor' | 'eslesmiyor' | 'bilinmiyor';
export type GecersizlikNedeni = 'bitmis' | 'suresi_doldu' | 'sure_uzun' | 'komut' | 'cwd';

/** Host 2 dk ömür verir; saat kayması payıyla bitiş telefon saatinden en çok 150 sn ilerde olabilir (zaman bombası yok). */
export const YONETICI_BITIS_EN_COK_MS = 150_000;
/** Cep'in aynı anda onaylanabilir gösterdiği en çok bekleyen istek; fazlası yalnız Reddet (host sınırına güvenilmez). */
export const YONETICI_ONAYLANABILIR_EN_COK = 3;
/** İmzaya giren alanlar: onay adımında dondurulur, herhangi biri değişirse adım kapanır. */
export const IMZA_ALANLARI = ['komut', 'cwd', 'nonce', 'sureSn', 'bitis', 'makineId', 'istekId'] as const;

/** Kayıt modu: kurulum durumu kalır, istekler (komut, cwd, çıktı) silinir. */
export function yoneticiMaskele(y: YoneticiListeYuku | null): YoneticiListeYuku | null {
  return y === null || y.istekler.length === 0 ? y : { ...y, istekler: [] };
}

/** Gelen listeyi uygular; eski rev yenisini ezmez (aynı nesne döner). Kayıt modunda istek tutulmaz. */
export function yoneticiListeUygula(mevcut: YoneticiListeYuku | null, y: YoneticiListeYuku, kayitAcik: boolean): YoneticiListeYuku | null {
  if (mevcut !== null && y.rev < mevcut.rev) return mevcut;
  return kayitAcik ? yoneticiMaskele(y) : y;
}

/** durum.ts macYukUygula dalı: eski rev ya da değişmeyen liste atılır (null). */
export function yoneticiYukUygula(temel: CepAnlik, y: YoneticiListeYuku, metaDilim: OnbellekDilimi[]): UygulamaSonucu {
  const yonetici = yoneticiListeUygula(temel.yonetici, y, temel.kayit.acik);
  return yonetici === temel.yonetici ? null : { anlik: { ...temel, yonetici }, dilimler: metaDilim, hassasSil: false };
}

/** Ekrandaki istekler (bitmiş ve süresi geçmiş dahil); kayıt modunda boş. */
export function yoneticiIstekleri(a: Pick<CepAnlik, 'yonetici' | 'kayit'>): YoneticiIstegi[] {
  if (a.kayit.acik || a.yonetici === null) return [];
  return a.yonetici.istekler;
}

/** Sonucu gelmemiş ve süresi dolmamış istekler. */
export function bekleyenIstekler(a: Pick<CepAnlik, 'yonetici' | 'kayit'>, simdi: number): YoneticiIstegi[] {
  return yoneticiIstekleri(a).filter((i) => i.sonuc === undefined && i.bitis > simdi);
}

export function kalanSaniye(istek: Pick<YoneticiIstegi, 'bitis'>, simdi: number): number {
  return Math.max(0, Math.ceil((istek.bitis - simdi) / 1000));
}

/** İmzadan önceki son denetim; null ise istek imzalanabilir. Süre: 0 < bitis − simdi ≤ 150 sn. */
export function gecersizlikNedeni(istek: YoneticiIstegi, simdi: number): GecersizlikNedeni | null {
  if (istek.sonuc !== undefined) return 'bitmis';
  if (istek.bitis <= simdi) return 'suresi_doldu';
  if (istek.bitis - simdi > YONETICI_BITIS_EN_COK_MS) return 'sure_uzun';
  if (!komutGecerliMi(istek.komut)) return 'komut';
  if (!cwdGecerliMi(istek.cwd)) return 'cwd';
  return null;
}

/** Onay (imza) verilebilir mi: sonuç yok, süre aralıkta, komut ve cwd temiz. Değilse yalnız Reddet. */
export function onaylanabilirMi(istek: YoneticiIstegi, simdi: number): boolean {
  return gecersizlikNedeni(istek, simdi) === null;
}

/** Sıradaki ilk 3 bekleyenin dışında kalan bekleyen istek kimlikleri (yalnız Reddet + "Çok fazla istek"). */
export function fazlaIstekler(istekler: readonly YoneticiIstegi[], simdi: number): ReadonlySet<string> {
  const bekleyen = istekler.filter((i) => i.sonuc === undefined && i.bitis > simdi);
  return new Set(bekleyen.slice(YONETICI_ONAYLANABILIR_EN_COK).map((i) => i.istekId));
}

/** Host'un rozetleri ∪ komut metninden yerel hesaplanan rozetler (host rozet kaldıramaz). */
export function gorunenRozetler(istek: Pick<YoneticiIstegi, 'komut' | 'rozetler'>): YoneticiRozeti[] {
  const hepsi = new Set<YoneticiRozeti>([...istek.rozetler, ...yoneticiRozetleri(istek.komut)]);
  return YONETICI_ROZETLERI.filter((r) => hepsi.has(r));
}

/** Dondurulmuş istek ile güncel istek imza alanlarında aynı mı. */
export function imzaAlanlariAyniMi(a: YoneticiIstegi, b: YoneticiIstegi): boolean {
  return IMZA_ALANLARI.every((alan) => a[alan] === b[alan]);
}

export function kurulumDurumu(a: Pick<CepAnlik, 'yonetici'>): YoneticiKurulumu {
  return a.yonetici?.kurulum.durum ?? 'bilinmiyor';
}

/** Mac'te kurulu anahtarın parmak izi yerel anahtarınkiyle aynı mı (yerel: YoneticiAnahtari.parmakIzi()). */
export function parmakIziEslesmesi(a: Pick<CepAnlik, 'yonetici'>, yerel: string | null): ParmakIziEslesmesi {
  const mac = a.yonetici?.kurulum.parmakIzi;
  if (mac === undefined || yerel === null || a.yonetici?.kurulum.durum !== 'kurulu') return 'bilinmiyor';
  return mac === yerel ? 'eslesiyor' : 'eslesmiyor';
}
