// Ek iş sabit metinleri: teklif bölümleri (kalem etiketi ve adet; birim fiyat ve gerekçe yok), bakım kapsamı sorusu
// ve kart kanıt özeti. Metinler yerel şablondan gelir; model metni teklife girmez.
import { FIYAT_KALEMLERI, type FiyatSatiri, type Karmasiklik, type KalemKodu } from '@ofis/contracts';

export const KARMASIKLIK_ETIKETLERI: Readonly<Record<Karmasiklik, string>> = { basit: 'basit', orta: 'orta', yuksek: 'yüksek' };

/** Teklif bölüm başlıkları: "Yeni sayfa × 2" (sıra kartın satır sırası). */
export function teklifBolumleri(satirlar: readonly Pick<FiyatSatiri, 'kalem' | 'adet'>[]): { title: string }[] {
  return satirlar.map((s) => ({ title: `${FIYAT_KALEMLERI[s.kalem].etiket} × ${s.adet}` }));
}

export function bakimSorusu(kalem: KalemKodu, azami: Karmasiklik): string {
  return `${FIYAT_KALEMLERI[kalem].etiket}: bakım kapsamı ${KARMASIKLIK_ETIKETLERI[azami]} karmaşıklığa kadar; `
    + 'talep bu düzeyde karşılanabilir mi?';
}

export function ekIsKanitOzeti(satirAdedi: number, bakimdakiAdet: number, kaynak: 'model' | 'form'): string {
  const kaynakMetni = kaynak === 'model' ? 'serbest metinden çıkarılan' : 'formla girilen';
  const bakim = bakimdakiAdet > 0 ? `; ${bakimdakiAdet} kalem bakım kapsamında, fiyatlanmadı` : '';
  return `Ek iş: ${kaynakMetni} ${satirAdedi} kalem${bakim}`;
}
