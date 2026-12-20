// 3B sürükle-bırak (plan §13, M12 kabul 4): proje sorumlusu bir bölge zeminine bırakılınca
// `proje.durumDegistir` isteği. Karakter ekranda baş noktasına yakınlıkla seçilir. Three'siz, saf.
import type { ProjeYasami } from '@ofis/sahne-model';
import type { Dikdortgen, Yerlesim } from '@ofis/yerlesim';

const BOLGE_DURUMU: Readonly<Record<'gecici' | 'salon' | 'arsiv', ProjeYasami>> = { gecici: 'gecici', salon: 'beklemede', arsiv: 'arsiv' };
export const DURUM_ADI: Readonly<Record<ProjeYasami, string>> = {
  aktif: 'Ana ofis', gecici: 'Geçici Ofis', beklemede: 'Bekleme Salonu', arsiv: 'Arşiv',
};
/** Ekranda karakter seçimi: gövde ortasına bu kadar pikselden yakın tıklama. */
export const SECIM_YARICAP_PX = 30;

const icinde = (s: Dikdortgen, x: number, z: number): boolean => x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1;

/** Zemin noktası hangi yaşam bölgesinde: ortak alan bölgeleri, kanatlar = aktif; omurga ve dışarısı null. */
export function birakmaDurumu(y: Yerlesim, x: number, z: number): ProjeYasami | null {
  for (const b of y.yanBina.bolgeler) if (icinde(b.sinir, x, z)) return BOLGE_DURUMU[b.id];
  if (icinde(y.sinirlar.yan, x, z)) return null;
  return icinde(y.sinirlar.ana, x, z) ? 'aktif' : null;
}

export interface EkranAdayi {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/**
 * Arşivdeki projeler karakter olarak çizilmez, rafta kutudur (bulgu d8): kutunun 3B ortası da tutma adayıdır;
 * böylece arşivden çıkış 3B sürükle-bırakla da başlatılır. Kutu yüksekliği mobilya örnekleriyle aynı.
 */
export function arsivKutuAdaylari(
  y: Yerlesim, durum: (id: string) => ProjeYasami | undefined,
): Array<{ readonly id: string; readonly x: number; readonly y: number; readonly z: number }> {
  return y.yerler.flatMap((r) => (
    r.tur === 'raf-kutu' && r.projeId !== null && durum(r.projeId) === 'arsiv'
      ? [{ id: r.projeId, x: r.x, y: 0.12 + r.seviye * 0.45 + 0.15, z: r.z }]
      : []
  ));
}

/** İmlece en yakın aday (yarıçap içinde); yoksa null. */
export function karakterSec(adaylar: readonly EkranAdayi[], x: number, y: number, yaricap = SECIM_YARICAP_PX): string | null {
  let enIyi: string | null = null;
  let enAz = yaricap;
  for (const a of adaylar) {
    const d = Math.hypot(a.x - x, a.y - y);
    if (d <= enAz) {
      enAz = d;
      enIyi = a.id;
    }
  }
  return enIyi;
}

export interface DurumIstegi {
  readonly projeId: string;
  readonly durum: ProjeYasami;
  readonly oncekiDurum: ProjeYasami;
}

/** Bırakma isteği: yalnız proje sorumlusu, gerçekten farklı bir bölgeye bırakıldıysa. */
export function birakmaIstegi(projeId: string, mevcut: ProjeYasami | undefined, hedef: ProjeYasami | null): DurumIstegi | null {
  if (mevcut === undefined || hedef === null || hedef === mevcut) return null;
  return { projeId, durum: hedef, oncekiDurum: mevcut };
}
