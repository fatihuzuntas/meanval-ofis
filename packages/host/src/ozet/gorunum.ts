import { redact, sunum } from '@ofis/contracts';
import type { GunlukPencere } from '../zamanlayici/gunluk.js';

export const TELEGRAM_METIN_SINIRI = 4096;
export const KISISEL_KURUM = 'kisisel';

export interface OzetProjesi {
  id: string;
  ad?: string;
  hassas: boolean;
  durum: 'aktif' | 'gecici' | 'beklemede' | 'arsiv' | null;
  rol: string;
}

export interface OzetKurumu {
  id: string;
  ad: string;
  biten: number;
  bekleyen: number;
  calisan: number;
  vade: number;
  projeler: readonly OzetProjesi[];
  /** Yalnız `kisisel`: takvim/yapılacaklar blokları (v4 §27.3, §27.5); kayıt modunda hiç yazılmaz. */
  ekBloklar?: readonly string[];
}

const DURUMLAR = { aktif: 'Aktif', gecici: 'Geçici', beklemede: 'Beklemede', arsiv: 'Arşiv' } as const;
const ETIKET = /^[\p{L}\p{M}\p{N} _()&’'-]+$/u;
const PROJE_KIMLIGI = /^[a-zA-Z0-9_-]{1,96}$/;

function etiket(deger: string, varsayilan: string, takmaAdlar: Readonly<Record<string, string>> | null): string {
  const gorunen = takmaAdlar === null ? deger : sunum(deger, { kayitModu: true, takmaAdlar });
  if (typeof gorunen !== 'string' || (takmaAdlar !== null && gorunen.toLocaleLowerCase('tr').includes(deger.toLocaleLowerCase('tr')))) {
    return varsayilan;
  }
  const temiz = redact(gorunen.trim());
  return temiz.length <= 96 && ETIKET.test(temiz) ? temiz : varsayilan;
}

function kurumBlogu(kurum: OzetKurumu, takmaAdlar: Readonly<Record<string, string>> | null, sinir: number): string | null {
  const { id, ad, biten, bekleyen, calisan, vade, projeler } = kurum;
  if (id === KISISEL_KURUM) {
    if (takmaAdlar !== null) return null;
    const parcalar = [...(vade === 0 ? [] : [`Vade: ${vade}`]), ...(kurum.ekBloklar ?? []).map(b => redact(b))];
    if (parcalar.length === 0) return null;
    const blok = `Kişisel\n${parcalar.join('\n\n')}`;
    return blok.length <= sinir ? blok : `${blok.slice(0, Math.max(0, sinir - 1))}…`;
  }
  if (biten + bekleyen + calisan + vade + projeler.length === 0) return null;

  let metin = `${etiket(ad, 'Kurum', takmaAdlar)}\nBiten iş: ${biten} · Bekleyen iş: ${bekleyen}\nÇalışan uygulama: ${calisan} · Vade: ${vade}`;
  const kisaltmaPayi = `\n+ ${projeler.length} proje`.length;
  for (const [i, p] of projeler.entries()) {
    const ad = p.hassas ? p.id : p.ad ?? p.id;
    const guvenliAd = p.hassas && takmaAdlar === null && PROJE_KIMLIGI.test(ad) ? redact(ad) : etiket(ad, 'Proje', takmaAdlar);
    const satir = `\n• ${guvenliAd} · ${p.durum === null ? 'Durum bilinmiyor' : DURUMLAR[p.durum]} · ${etiket(p.rol, 'Sorumlu', takmaAdlar)}`;
    if (metin.length + satir.length + kisaltmaPayi > sinir) return `${metin}\n+ ${projeler.length - i} proje`;
    metin += satir;
  }
  return metin;
}

export function gunlukOzetParcasi(
  pencere: GunlukPencere,
  kurumlar: readonly OzetKurumu[],
  takmaAdlar: Readonly<Record<string, string>> | null,
  imlec: string | null,
): { text: string; sonrakiImlec?: string } | null {
  const baslik = pencere.ilkGun === pencere.sonGun
    ? `Günlük özet · ${pencere.sonGun}`
    : `Telafi özeti · ${pencere.ilkGun} – ${pencere.sonGun}`;
  const sinir = TELEGRAM_METIN_SINIRI - baslik.length - 2;
  // Kişisel sonda; diğer blokların sırası yeniden başlatmada da aynı anahtarla sürer.
  const sirali = kurumlar.map((kurum) => ({ kurum, anahtar: kurum.id === KISISEL_KURUM ? '~' : kurum.id }))
    .sort((a, b) => (a.anahtar < b.anahtar ? -1 : Number(a.anahtar > b.anahtar)));
  let metin = baslik;
  let sonAnahtar: string | undefined;
  for (const { kurum, anahtar } of sirali) {
    if (imlec !== null && anahtar <= imlec) continue;
    const blok = kurumBlogu(kurum, takmaAdlar, sinir);
    if (blok === null) continue;
    if (metin.length + 2 + blok.length > TELEGRAM_METIN_SINIRI && sonAnahtar !== undefined) {
      return { text: metin, sonrakiImlec: sonAnahtar };
    }
    metin += `\n\n${blok}`;
    sonAnahtar = anahtar;
  }
  if (sonAnahtar !== undefined) return { text: metin };
  return imlec === null ? { text: `${baslik}\n\nBu dönem için kayıt yok.` } : null;
}
