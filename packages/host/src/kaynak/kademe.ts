// Saf kademe kuralları ve histerezis: bellek baskısı + takas ve disk boş alanı.
import type { KaynakKademesi } from '@ofis/contracts';

export const GIB = 1024 ** 3;
export const DISK_KRITIK_ESIK_BAYT = 5 * GIB;
export const DISK_UYARI_ESIK_BAYT = 10 * GIB;
export const DISK_HISTEREZIS_BAYT = 1 * GIB;
export const TAKAS_UYARI_ORANI = 0.75;
export const BELLEK_KRITIK_CIKIS_MS = 60_000;

export interface BellekKademeGirdisi {
  readonly basincDuzeyi: number | null;
  readonly takasKullanilanBayt: number | null;
  readonly takasToplamBayt: number | null;
}

export interface BellekHisterezisDurumu {
  readonly kademe: KaynakKademesi;
  /** Kritik kademedeyken ilk kritik-dışı ölçüm zamanı (ms); 60 sn kesintisiz kalınca çıkar. */
  readonly kritikDisiBaslangic: number | null;
}

export const BASLANGIC_BELLEK_DURUMU: BellekHisterezisDurumu = {
  kademe: 'normal',
  kritikDisiBaslangic: null,
};

/** Histerezissiz ham bellek kademesi: düzey 4 → kritik; düzey 2 ya da takas ≥ %75 → uyarı; yoksa normal. */
export function hamBellekKademesi(g: BellekKademeGirdisi): KaynakKademesi {
  if (g.basincDuzeyi === 4) return 'kritik';
  if (g.basincDuzeyi === 2) return 'uyari';
  if (
    g.takasToplamBayt !== null &&
    g.takasToplamBayt > 0 &&
    g.takasKullanilanBayt !== null &&
    g.takasKullanilanBayt / g.takasToplamBayt >= TAKAS_UYARI_ORANI
  ) {
    return 'uyari';
  }
  return 'normal';
}

/** Bellek kademesi güncellemesi: ölçüm okunamazsa önceki korunur; kritikten çıkış için 60 sn kesintisiz kritik-dışı şart. */
export function bellekKademesiGuncelle(
  onceki: BellekHisterezisDurumu,
  g: BellekKademeGirdisi,
  simdi: number,
): BellekHisterezisDurumu {
  if (g.basincDuzeyi === null) return onceki;
  const ham = hamBellekKademesi(g);
  if (ham === 'kritik') return { kademe: 'kritik', kritikDisiBaslangic: null };
  if (onceki.kademe !== 'kritik') return { kademe: ham, kritikDisiBaslangic: null };
  const baslangic = onceki.kritikDisiBaslangic ?? simdi;
  if (simdi - baslangic >= BELLEK_KRITIK_CIKIS_MS) {
    return { kademe: ham, kritikDisiBaslangic: null };
  }
  return { kademe: 'kritik', kritikDisiBaslangic: baslangic };
}

/**
 * Disk kademesi (histerezisli): kritik < 5 GiB, uyarı < 10 GiB; bir üst kademeye dönüş için eşiğin 1 GiB
 * üstüne (kritik → uyarı ≥ 6 GiB, uyarı/kritik → normal ≥ 11 GiB) çıkmalı. Boş alan bilinmiyorsa önceki korunur.
 */
export function diskKademesiGuncelle(onceki: KaynakKademesi, bosBayt: number | null): KaynakKademesi {
  if (bosBayt === null) return onceki;
  if (bosBayt < DISK_KRITIK_ESIK_BAYT) return 'kritik';
  if (onceki === 'kritik') {
    if (bosBayt >= DISK_UYARI_ESIK_BAYT + DISK_HISTEREZIS_BAYT) return 'normal';
    if (bosBayt >= DISK_KRITIK_ESIK_BAYT + DISK_HISTEREZIS_BAYT) return 'uyari';
    return 'kritik';
  }
  if (onceki === 'uyari') {
    return bosBayt >= DISK_UYARI_ESIK_BAYT + DISK_HISTEREZIS_BAYT ? 'normal' : 'uyari';
  }
  return bosBayt < DISK_UYARI_ESIK_BAYT ? 'uyari' : 'normal';
}
