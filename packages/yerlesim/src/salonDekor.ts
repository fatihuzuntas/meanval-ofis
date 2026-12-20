// Bekleme Salonu dekoru: bina derinliği salonu uzattığında fazlası boş halı kalmaz (22 Kas 2026).
// Kanepe gruplarıyla aynı ızgarada hücreler; dar artık şeride bitki sırası. Saf ve deterministik.
import { dikdortgen, yuvarla } from './sabitler.js';
import type { Dikdortgen, SalonDekoru, SalonDekorTuru } from './tipler.js';

/** Salon ızgarasının hücresi (kanepe grubuyla aynı). */
export const DEKOR_HUCRE_GENISLIK = 3.6;
export const DEKOR_HUCRE_DERINLIK = 3.0;
export const DEKOR_ARA = 0.6;
const BITKI = 0.8;
const BITKI_SERIDI = 1.0;
/** Bitki sırası: bir sıranın doldurduğu şerit boyu ve sıra içi bitki aralığı. */
const BITKI_SERIT_BOY = 1.8;
const BITKI_ARALIK = 1.4;
const DESEN: readonly SalonDekorTuru[] = ['kanepe-grubu', 'okuma-kosesi', 'kahve-bari'];

/**
 * `alan` (dış paylar düşülmüş boş dikdörtgen) içine `sutun` sütunlu hücre ızgarası: tür satır içinde
 * kanepe grubu → okuma köşesi → kahve barı döner, her satır bir kaydırılır; yön satır satır karşılıklı.
 * Hücre sığmayan artık şerit ≥ 1 m ise bitki sıraları (1,8 m'lik şeritlere, ~1,4 m arayla) dolar.
 */
export function salonDekorlari(alan: Dikdortgen, sutun: number): SalonDekoru[] {
  const derinlik = alan.z1 - alan.z0;
  const genislik = alan.x1 - alan.x0;
  const kolon = Math.max(0, Math.min(sutun, Math.floor((genislik + DEKOR_ARA) / (DEKOR_HUCRE_GENISLIK + DEKOR_ARA))));
  if (kolon === 0 || derinlik <= 0) return [];
  const satir = Math.max(0, Math.floor((derinlik + DEKOR_ARA) / (DEKOR_HUCRE_DERINLIK + DEKOR_ARA)));
  const dekorlar: SalonDekoru[] = [];
  for (let r = 0; r < satir; r++) {
    for (let c = 0; c < kolon; c++) {
      const x0 = alan.x0 + c * (DEKOR_HUCRE_GENISLIK + DEKOR_ARA);
      const z0 = alan.z0 + r * (DEKOR_HUCRE_DERINLIK + DEKOR_ARA);
      dekorlar.push(dekor(`salon-dekor:${r}:${c}`, DESEN[(r + c) % DESEN.length] ?? 'bitki', r % 2 === 0 ? 0 : Math.PI,
        dikdortgen(x0, z0, x0 + DEKOR_HUCRE_GENISLIK, z0 + DEKOR_HUCRE_DERINLIK)));
    }
  }
  // Son hücre satırının ardındaki ara dahil boş şerit: bitki sıraları.
  const kalanZ0 = alan.z0 + satir * (DEKOR_HUCRE_DERINLIK + DEKOR_ARA);
  const kalan = alan.z1 - kalanZ0;
  if (kalan >= BITKI_SERIDI) {
    const sira = Math.max(1, Math.ceil(kalan / BITKI_SERIT_BOY));
    const adet = Math.max(kolon, Math.floor((genislik - BITKI) / BITKI_ARALIK) + 1);
    const adim = adet > 1 ? (genislik - BITKI) / (adet - 1) : 0;
    for (let r = 0; r < sira; r++) {
      const cz = kalanZ0 + ((r + 0.5) * kalan) / sira;
      for (let c = 0; c < adet; c++) {
        const cx = adet > 1 ? alan.x0 + BITKI / 2 + c * adim : (alan.x0 + alan.x1) / 2;
        const id = r === 0 ? `salon-dekor:bitki:${c}` : `salon-dekor:bitki:${r}:${c}`;
        dekorlar.push(dekor(id, 'bitki', 0, dikdortgen(cx - BITKI / 2, cz - BITKI / 2, cx + BITKI / 2, cz + BITKI / 2)));
      }
    }
  }
  return dekorlar;
}

/** Izgarada boş kalan hücreler (kanepe/pod son satırı): okuma köşesi / kanepe grubu dönüşümlü; kimlik `<onek>:<i>`. */
export function bosHucreDekorlari(hucreler: readonly Dikdortgen[], onek: string): SalonDekoru[] {
  return hucreler.map((h, i) => dekor(`${onek}:${i}`, i % 2 === 0 ? 'okuma-kosesi' : 'kanepe-grubu', 0, h));
}

function dekor(id: string, tur: SalonDekorTuru, yon: number, sinir: Dikdortgen): SalonDekoru {
  return { id, tur, yon: yuvarla(yon), sinir, x: yuvarla((sinir.x0 + sinir.x1) / 2), z: yuvarla((sinir.z0 + sinir.z1) / 2) };
}
