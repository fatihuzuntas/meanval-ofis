// Kişisel finans hazır soruları (öneri 2): yanıtlar host'un yerel raporundan burada üretilir.
// Hiçbir metin sağlayıcıya gitmez; kur uydurulmaz, her para birimi ayrı cevaplanır.
import type { KfinansParaRaporu, KfinansRapor } from '@ofis/contracts';
import { paraMetni } from '../../ortak/bicim.js';

export type HazirSoru = 'kategori' | 'fark';

export const HAZIR_SORULAR: readonly { id: HazirSoru; metin: string }[] = [
  { id: 'kategori', metin: 'Bu ay hangi kategoriye ne kadar?' },
  { id: 'fark', metin: 'Geçen aya göre fark' },
];

const ayBicimi = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** `YYYY-MM` → "Kasım 2026". */
export function ayAdi(ay: string): string {
  const [yil, ayNo] = ay.split('-').map(Number);
  if (yil === undefined || ayNo === undefined || Number.isNaN(yil) || Number.isNaN(ayNo)) return ay;
  return ayBicimi.format(new Date(Date.UTC(yil, ayNo - 1, 1)));
}

/** İşaretli fark: +1.000,00 ₺ / −50,00 ₺ / değişim yok. */
export function farkMetni(kurus: number, paraBirimi: string): string {
  if (kurus === 0) return 'değişim yok';
  return `${kurus > 0 ? '+' : '−'}${paraMetni(Math.abs(kurus), paraBirimi)}`;
}

function kategoriSatiri(p: KfinansParaRaporu): string {
  const giderler = p.kategoriler.filter(k => k.yon === 'gider' && k.tutarKurus > 0);
  const parcalar = giderler.map(k => `${k.kategori} ${paraMetni(k.tutarKurus, p.paraBirimi)} (${k.adet} hareket)`);
  return `${p.paraBirimi}: toplam gider ${paraMetni(p.gider, p.paraBirimi)} · ${parcalar.join(' · ')}`;
}

function farkSatirlari(p: KfinansParaRaporu, oncekiAd: string): string[] {
  const pb = p.paraBirimi;
  const satirlar = [
    `${pb} gider: ${paraMetni(p.gider, pb)} (${oncekiAd}: ${paraMetni(p.oncekiGider, pb)}) → ${farkMetni(p.gider - p.oncekiGider, pb)}`,
    `${pb} gelir: ${paraMetni(p.gelir, pb)} (${oncekiAd}: ${paraMetni(p.oncekiGelir, pb)}) → ${farkMetni(p.gelir - p.oncekiGelir, pb)}`,
  ];
  const degisen = p.kategoriler.filter(k => k.yon === 'gider' && k.tutarKurus !== k.oncekiKurus)
    .sort((a, b) => Math.abs(b.tutarKurus - b.oncekiKurus) - Math.abs(a.tutarKurus - a.oncekiKurus)).slice(0, 3);
  if (degisen.length > 0) {
    satirlar.push(`${pb} en çok değişen giderler: ${degisen.map(k => `${k.kategori} ${farkMetni(k.tutarKurus - k.oncekiKurus, pb)}`).join(' · ')}`);
  }
  return satirlar;
}

/** Hazır sorunun yerel yanıtı; satırlar ekranda liste olarak gösterilir. */
export function yerelYanit(soru: HazirSoru, rapor: KfinansRapor): string[] {
  const ad = ayAdi(rapor.ay);
  if (soru === 'kategori') {
    const giderli = rapor.paraBirimleri.filter(p => p.gider > 0);
    if (giderli.length === 0) return [`${ad} içinde gider yok.`];
    return [`${ad} giderleri kategoriye göre:`, ...giderli.map(kategoriSatiri)];
  }
  const oncekiAd = ayAdi(rapor.oncekiAy);
  if (rapor.paraBirimleri.length === 0) return [`${ad} ve ${oncekiAd} içinde hareket yok.`];
  return [`${ad}, ${oncekiAd} ile karşılaştırma:`, ...rapor.paraBirimleri.flatMap(p => farkSatirlari(p, oncekiAd))];
}
