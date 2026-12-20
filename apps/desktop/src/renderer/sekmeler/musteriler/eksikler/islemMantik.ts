// Eksikler işlem kartları saf mantığı: ödeme silme sebebi ve teklif düzeltme taslağı → `musteri.eksikIslemAc` parametreleri.
// DOM ve ağ yok; sözleşme şemaları son kez doğrular.
import {
  MusteriEksikIslemAcParamsSemasi, OdemeSilmeSebebiSemasi,
  type EksikTeklif, type MusteriEksikIslemAcParams, type ParaBirimi, type TeklifDurumu, type TeklifDuzeltmeSeti,
} from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../../../ortak/bicim.js';
import { tutarKurusu } from '../../onay/onayMantik.js';
import { TEKLIF_DURUMU_ETIKETLERI } from '../musteriGosterim.js';

export type IslemSonucu = { ok: true; params: MusteriEksikIslemAcParams } | { ok: false; hata: string; bos: boolean };

const hata = (h: string, bos = false): IslemSonucu => ({ ok: false, hata: h, bos });

/** Silme sebebi: kırpılmış 3–500 karakter zorunlu. */
export function odemeSilmeParametreleri(odemeId: string, sebep: string): IslemSonucu {
  const t = sebep.trim();
  if (t === '') return hata('Silme sebebi gerekli.', true);
  if (t.length < 3) return hata('Sebep en az 3 karakter olmalı.');
  if (!OdemeSilmeSebebiSemasi.safeParse(t).success) return hata('Sebep en çok 500 karakter olabilir.');
  const p = MusteriEksikIslemAcParamsSemasi.safeParse({ tur: 'odeme_silme', odemeId, sebep: t });
  return p.success ? { ok: true, params: p.data } : hata('Sebep geçersiz.');
}

/** Teklif satırı taslağı: boş/undefined alan değişmez demektir. */
export interface TeklifTaslagi {
  toplam: string; paraBirimi?: ParaBirimi | undefined; gecerlilik: string; gecerlilikKaldir: boolean; durum?: TeklifDurumu | undefined;
}
export const BOS_TEKLIF_TASLAGI: TeklifTaslagi = { toplam: '', gecerlilik: '', gecerlilikKaldir: false };

export const taslakTeklifParaBirimi = (q: EksikTeklif, t: TeklifTaslagi): ParaBirimi => t.paraBirimi ?? q.paraBirimi;

/** Taslakta yazılacak alanlar ya da sorun; yalnız yansımadan farklı olanlar gider. */
export function teklifSeti(q: EksikTeklif, t: TeklifTaslagi): { ok: true; set: TeklifDuzeltmeSeti } | { ok: false; hata: string } {
  const set: TeklifDuzeltmeSeti = {};
  const para = taslakTeklifParaBirimi(q, t);
  const paraDegisti = para !== q.paraBirimi;
  if (t.toplam.trim() !== '') {
    const kurus = tutarKurusu(t.toplam);
    if (kurus === null) return { ok: false, hata: 'Geçerli bir toplam gir (örn. 1500,50).' };
    if (kurus !== q.toplam?.kurus || paraDegisti) set.toplamKurus = kurus;
  } else if (paraDegisti && q.toplam !== null) {
    // Birim değişince eski sayı yeni birimde kalmasın.
    return { ok: false, hata: 'Para birimi değişince yeni toplamı da gir.' };
  }
  if (paraDegisti) set.paraBirimi = para;
  if (t.gecerlilikKaldir) {
    if (q.gecerlilik !== null) set.gecerlilik = null;
  } else if (t.gecerlilik !== '' && t.gecerlilik !== q.gecerlilik) {
    set.gecerlilik = t.gecerlilik;
  }
  if (t.durum !== undefined && t.durum !== q.durum) set.durum = t.durum;
  return { ok: true, set };
}

/** Satırda kullanıcı bir şey girdi mi (geçersiz toplam da değişiklik sayılır ki hatası görünsün). */
export const teklifDegistiMi = (q: EksikTeklif, t: TeklifTaslagi): boolean => {
  const s = teklifSeti(q, t);
  return !s.ok || Object.keys(s.set).length > 0 || t.toplam.trim() !== '';
};

export function teklifKartParametreleri(q: EksikTeklif, t: TeklifTaslagi): IslemSonucu {
  const s = teklifSeti(q, t);
  if (!s.ok) return hata(s.hata);
  if (Object.keys(s.set).length === 0) return hata('Değişiklik yok.', true);
  const p = MusteriEksikIslemAcParamsSemasi.safeParse({ tur: 'teklif_duzeltme', teklifId: q.teklifId, set: s.set });
  return p.success ? { ok: true, params: p.data } : hata('Girilen değerler geçersiz; toplam ve tarihi kontrol et.');
}

/** Kart gövdesi ve önizleme için okunur değişiklik satırları. */
export function teklifSetMetinleri(s: TeklifDuzeltmeSeti): string[] {
  const m: string[] = [];
  // Para birimi kartta yoksa TRY varsayılmaz; sayı birimsiz gösterilir.
  const sayi = (k: number): string => (k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (s.toplamKurus !== undefined) m.push(`Toplam: ${s.paraBirimi === undefined ? sayi(s.toplamKurus) : paraMetni(s.toplamKurus, s.paraBirimi)}`);
  else if (s.paraBirimi !== undefined) m.push(`Para birimi: ${s.paraBirimi}`);
  if (s.gecerlilik !== undefined) m.push(`Geçerlilik: ${s.gecerlilik === null ? 'kaldırılacak' : tarihMetni(s.gecerlilik)}`);
  if (s.durum !== undefined) m.push(`Durum: ${TEKLIF_DURUMU_ETIKETLERI[s.durum]}`);
  return m;
}
