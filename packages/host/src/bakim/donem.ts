// Artık gün her yıl köke göre hesaplanır.
export function yilEkle(kok: string, k: number): string {
  const tarih = new Date(`${kok}T00:00:00.000Z`);
  const ay = tarih.getUTCMonth();
  const gun = tarih.getUTCDate();
  const yil = tarih.getUTCFullYear() + k;
  tarih.setUTCFullYear(yil, ay + 1, 0);
  const sonGun = tarih.getUTCDate();
  tarih.setUTCFullYear(yil, ay, Math.min(gun, sonGun));
  return tarih.toISOString().split('T')[0] ?? '';
}

export interface Donem { k: number; baslangic: string; bitis: string }

export function donemSinirlari(kok: string, k: number): Donem {
  if (!Number.isInteger(k) || k < 1) throw new RangeError('Dönem indeksi geçersiz');
  return { k, baslangic: yilEkle(kok, k - 1), bitis: yilEkle(kok, k) };
}

export function donemIndeksi(kok: string, bitis: string): number | null {
  const k = Number(bitis.slice(0, 4)) - Number(kok.slice(0, 4));
  return k >= 0 && yilEkle(kok, k) === bitis ? k : null;
}

export function mevcutDonem(kok: string, bugun: string): number {
  if (bugun < kok) return 0;
  const fark = Number(bugun.slice(0, 4)) - Number(kok.slice(0, 4));
  return bugun < yilEkle(kok, fark) ? fark : fark + 1;
}
