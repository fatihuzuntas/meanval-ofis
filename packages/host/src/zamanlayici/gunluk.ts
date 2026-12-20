import { gunFarki, istanbulZamani, tarihOnlyNormalize } from '../finans/tarih.js';

const GUN_MS = 86_400_000;
const DAKIKA_MS = 60_000;
/** Varsayılan günlük özet saati (İstanbul); `telegram.gunlukOzet` verilirse o kullanılır (kusur 11). */
export const VARSAYILAN_OZET_SAATI = '09:00';

export interface GunlukPencere {
  ilkGun: string;
  sonGun: string;
}

export function gunEkle(gun: string, fark: number): string {
  if (tarihOnlyNormalize(gun) !== gun) throw new RangeError('Geçersiz İstanbul günü');
  return new Date(Date.parse(`${gun}T00:00:00Z`) + fark * GUN_MS).toISOString().slice(0, 10);
}

function saatCoz(saat: string): { s: number; d: number } {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(saat);
  if (!m) throw new RangeError('Geçersiz özet saati');
  return { s: Number(m[1]), d: Number(m[2]) };
}

/** Verilen İstanbul gününün özet anı (varsayılan 09:00). */
export function gunlukOzetAni(gun: string, saat: string = VARSAYILAN_OZET_SAATI): number {
  const { s, d } = saatCoz(saat);
  const tahmin = Date.parse(`${gun}T${saat}:00Z`);
  const yerel = istanbulZamani(tahmin);
  const fark = gunFarki(yerel.gun, gun) * 1440 + (yerel.saat - s) * 60 + (yerel.dakika - d);
  return tahmin - fark * DAKIKA_MS;
}

/** Verilen andan sonraki ilk İstanbul özet anı. */
export function sonraki(simdi: number, saat?: string): number {
  const { gun } = istanbulZamani(simdi);
  const bugun = gunlukOzetAni(gun, saat);
  return simdi < bugun ? bugun : gunlukOzetAni(gunEkle(gun, 1), saat);
}

/** Etkinleştirme gününden başlayarak henüz kuyruğa alınmamış günleri birleştirir. */
export function gunlukPencere(
  simdi: number, etkinlesme: number, kuyruktakiSonGun: string | null, saat?: string,
): GunlukPencere | null {
  if (simdi < etkinlesme) return null;
  const { gun } = istanbulZamani(simdi);
  const sonGun = simdi < gunlukOzetAni(gun, saat) ? gunEkle(gun, -1) : gun;
  const etkinlesmeGunu = istanbulZamani(etkinlesme).gun;
  const ilkGun = kuyruktakiSonGun === null || kuyruktakiSonGun < etkinlesmeGunu
    ? etkinlesmeGunu
    : gunEkle(kuyruktakiSonGun, 1);
  return ilkGun <= sonGun ? { ilkGun, sonGun } : null;
}
