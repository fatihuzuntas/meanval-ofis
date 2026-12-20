// Kişisel notlar ve finans için istemci içi arama alanları. Saf; finans metni hiçbir genel dizine (⌘K) girmez.
import type { NotOgesi } from '@ofis/contracts';
import { aramaSuz, type AramaAlani } from '../../ortak/arama.js';
import type { FinansSatiri } from './kfinansVeri.js';

/** Başlık + gövde + ekranda görünen etiket/durum metni (tür, sağlık, harici, atandı, tamam). */
export function notAlanlari(o: NotOgesi): readonly AramaAlani[] {
  return [
    o.baslik.deger, o.govde.deger,
    o.tur === 'not' ? 'Not' : 'Yapılacak',
    o.sinif === 'saglik' ? 'Sağlık' : null,
    o.kaynak === 'yerel' ? null : 'Harici',
    o.atandi ? 'Çalışana atandı' : null,
    o.durum === 'tamam' ? 'Tamam' : null,
  ];
}

export const notSuz = (liste: readonly NotOgesi[], sorgu: string): readonly NotOgesi[] => aramaSuz(liste, sorgu, notAlanlari);

/** Kategori, karşı taraf, ödeyen kurum, not ve gelir/gider etiketi. */
export function finansAlanlari(s: FinansSatiri): readonly AramaAlani[] {
  return [s.kategori, s.karsiTaraf, s.odeyenKurum, s.not, s.yon === 'gelir' ? 'Gelir' : 'Gider'];
}

export interface FinansSecimi { yon: 'hepsi' | 'gelir' | 'gider'; kategori: string; paraBirimi: string }
export const SECIM_YOK: FinansSecimi = { yon: 'hepsi', kategori: '', paraBirimi: '' };
export const secimAktifMi = (c: FinansSecimi): boolean => c.yon !== 'hepsi' || c.kategori !== '' || c.paraBirimi !== '';

/** Satırlardaki para birimleri (sıralı, tekil). */
export const paraBirimleriOf = (liste: readonly FinansSatiri[]): readonly string[] =>
  [...new Set(liste.map((s) => s.paraBirimi))].sort((a, b) => a.localeCompare(b));

/** Listede artık olmayan kategori/para birimi görünmez süzgeç olmasın: seçim "Tümü"ye düşer. */
export function secimGecerli(c: FinansSecimi, kategoriler: readonly string[], paraBirimleri: readonly string[] = []): FinansSecimi {
  const kategoriTamam = c.kategori === '' || kategoriler.includes(c.kategori);
  const paraTamam = c.paraBirimi === '' || paraBirimleri.includes(c.paraBirimi);
  return kategoriTamam && paraTamam ? c : { ...c, kategori: kategoriTamam ? c.kategori : '', paraBirimi: paraTamam ? c.paraBirimi : '' };
}

/** Yalnız seçili aya ait satırlar: dönem değişince yeni liste gelene dek eski ayın satırları sayılmaz. */
export const donemSatirlari = (liste: readonly FinansSatiri[], ay: string): readonly FinansSatiri[] =>
  liste.filter((s) => s.tarih.startsWith(`${ay}-`));

/** Metin araması ile yön/kategori/para birimi seçimlerinin kesişimi; seçim verilmezse eski iki argümanlı davranış. */
export function finansSuz(liste: readonly FinansSatiri[], sorgu: string, secim: FinansSecimi = SECIM_YOK): readonly FinansSatiri[] {
  const metin = aramaSuz(liste, sorgu, finansAlanlari);
  if (!secimAktifMi(secim)) return metin;
  return metin.filter((s) => (secim.yon === 'hepsi' || s.yon === secim.yon) && (secim.kategori === '' || s.kategori === secim.kategori) && (secim.paraBirimi === '' || s.paraBirimi === secim.paraBirimi));
}

export interface SecimToplami { paraBirimi: string; gelirKurus: number; giderKurus: number; netKurus: number }

/** Görünen satırların para birimi başına gelir/gider/net toplamı (kuruş tamsayı; kur yok). Güvenli tamsayıyı aşan birim gösterilmez. */
export function secimToplami(satirlar: readonly FinansSatiri[]): readonly SecimToplami[] {
  const harita = new Map<string, { gelirKurus: number; giderKurus: number }>();
  for (const s of satirlar) {
    const t = harita.get(s.paraBirimi) ?? { gelirKurus: 0, giderKurus: 0 };
    if (s.yon === 'gelir') t.gelirKurus += s.tutarKurus; else t.giderKurus += s.tutarKurus;
    harita.set(s.paraBirimi, t);
  }
  return [...harita].filter(([, t]) => Number.isSafeInteger(t.gelirKurus) && Number.isSafeInteger(t.giderKurus))
    .sort(([a], [b]) => a.localeCompare(b)).map(([paraBirimi, t]) => ({ paraBirimi, ...t, netKurus: t.gelirKurus - t.giderKurus }));
}
