// Onay kutusu saf mantığı: tür etiketleri, aciliyet sırası, rozet toplamı, girdi ayrıştırma ve kısmi tahsilat bölme.
import { OneriGirdisiSemasi, type BakimEylemi, type OneriGirdisi, type OneriKarti, type OneriListeSonucu } from '@ofis/contracts';
import { kurusaCevir } from '../../ortak/bicim.js';
import { kurE4Cevir } from '../../ortak/kurGosterim.js';

export const TUR_ETIKETLERI: Readonly<Record<OneriKarti['tur'], string>> = {
  ek_is_fiyati: 'Ek iş fiyatı',
  katalog_guncelleme: 'Katalog güncellemesi',
  teklif_taksidi: 'Teklif taksitleri',
  site_fiyati: 'Yeni site fiyatı',
  kesif_farki: 'Keşif farkı',
  sahiplik_onerisi: 'Sahiplik önerisi',
  bag_onerisi: 'Bağ önerisi',
  yillik_ucret_ihlali: 'Yıllık ücret ihlali',
  yenileme_taslagi: 'Yenileme taslağı',
  fiyat: 'Fiyat önerisi',
  tahsilat: 'Tahsilat',
  fatura_taslagi: 'Fatura taslağı',
  fatura_kesim: 'Fatura kesimi',
  fatura_toplu_muaf: 'Geçmiş ödemeler: fatura gerekmez',
  kayit_duzeltme: 'Kayıt düzeltme',
  odeme_silme: 'Ödeme silme',
  teklif_duzeltme: 'Teklif düzeltme',
  proje_taksidi: 'Proje taksit planı',
  odeme_odendi: 'Ödendi işareti',
};

/** Eylemin düğme metni; "Taslağı kaydet" ve "Ödendi" brief'te sabit. */
export const EYLEM_ETIKETLERI: Readonly<Record<BakimEylemi, string>> = {
  showcase_bakim_satiri: 'Bakım satırı aç',
  showcase_erteleme: 'Sonra hatırlat',
  showcase_bakim_duzelt: 'Bakım satırını düzelt',
  fiyat_onayi: 'Fiyatı onayla',
  showcase_bakim_alacagi: 'Taslağı kaydet',
  showcase_odendi: 'Ödendi',
  showcase_bol: 'Kısmi tahsilat',
};

export function acikToplam(s: Partial<OneriListeSonucu['acikSayilari']> | undefined): number {
  return s === undefined ? 0 : Object.values(s).reduce<number>((a, n) => a + (n ?? 0), 0);
}

function oncelik(k: OneriKarti): number {
  const v = k.veri;
  if (v.tur === 'yillik_ucret_ihlali') return 0;
  if (v.tur === 'yenileme_taslagi') return v.gecikmis ? 1 : 3;
  if (v.tur === 'tahsilat') return 2;
  if (v.tur === 'fatura_kesim') return 3;
  if (v.tur === 'fatura_taslagi') return 4;
  if (v.tur === 'fiyat') return 4;
  return 5;
}

/** Aciliyet sırası: önce enAcil kart, sonra tür önceliği, sonra eski kart önce (kararlı). */
export function kartSirasi(kartlar: readonly OneriKarti[], enAcilId: number | null | undefined): OneriKarti[] {
  return [...kartlar].sort((a, b) => {
    if (a.id === enAcilId) return b.id === enAcilId ? 0 : -1;
    if (b.id === enAcilId) return 1;
    return oncelik(a) - oncelik(b) || a.id - b.id;
  });
}

/** İhlal, taslak ve tahsilat kartında "Reddet" yok; reddedilen kart dönmez, fiilen muafiyet doğardı. */
export function reddedilebilir(k: OneriKarti): boolean {
  return k.veri.tur !== 'teklif_taksidi' && k.veri.tur !== 'yillik_ucret_ihlali' && k.veri.tur !== 'yenileme_taslagi' && k.veri.tur !== 'tahsilat' && k.veri.tur !== 'fatura_taslagi' && k.veri.tur !== 'fatura_kesim';
}

/** Kartın para birimi etiketi (TRY → TL); bilinmiyorsa satırın birimi. */
export function paraEtiketi(k: OneriKarti): string {
  const p = 'paraBirimi' in k.veri ? k.veri.paraBirimi : undefined;
  return p == null ? 'satırın para birimi' : p === 'TRY' ? 'TL' : p;
}

/** Girdi isteyen (bakım) kartın eylemleri; eski kartlar için boş. */
export function kartEylemleri(k: OneriKarti): readonly BakimEylemi[] {
  const v = k.veri;
  return 'eylemler' in v && v.tur !== 'fatura_taslagi' && v.tur !== 'fatura_kesim' && v.tur !== 'fatura_toplu_muaf' ? v.eylemler : [];
}

export function kurusMetni(kurus: number): string {
  return (kurus / 100).toFixed(2).replace('.', ',');
}

/** TL girdisi → kuruş; sıfır ve geçersiz null. */
export function tutarKurusu(girdi: string): number | null {
  const k = kurusaCevir(girdi);
  return k !== null && k > 0 ? k : null;
}

/** "33,5" gibi yüzde → baz puan (1..9999); aralık dışı null. */
export function yuzdeBazPuani(girdi: string): number | null {
  const t = girdi.trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null;
  const bp = Math.round(Number(t) * 100);
  return bp >= 1 && bp <= 9999 ? bp : null;
}

/** Yüzdeyle bölme: ilk parça aşağı yuvarlanır, yuvarlama farkı kalana gider. Kuruş tamsayıdır. */
export function yuzdeyleBol(toplamKurus: number, bp: number): { ilk: number; kalan: number } | null {
  if (!Number.isSafeInteger(toplamKurus) || toplamKurus < 2) return null;
  const ilk = Number((BigInt(toplamKurus) * BigInt(bp)) / 10000n);
  return ilk >= 1 && ilk < toplamKurus ? { ilk, kalan: toplamKurus - ilk } : null;
}

export interface FormDegerleri {
  tutar: string; kok: string; dahilBitis: string; bitis: string; gerekce: string;
  tarih: string; dekont: string; bolKip: 'kurus' | 'yuzde'; ilk: string; yuzde: string;
  /** Bakım satırının para birimi; düzeltmede '' değişmez demektir. */
  paraBirimi: string;
  /** "Ödendi" (döviz alacağı): alınan TL, elle kur (boş: TCMB) ve "döviz olarak alındı" seçimi. */
  tlTutar: string; kur: string; dovizOlarak: boolean;
}
export const BOS_FORM: FormDegerleri = {
  tutar: '', kok: '', dahilBitis: '', bitis: '', gerekce: '', tarih: '', dekont: '', bolKip: 'kurus', ilk: '', yuzde: '', paraBirimi: '',
  tlTutar: '', kur: '', dovizOlarak: false,
};
export type GirdiSonucu = { ok: true; girdi: OneriGirdisi } | { ok: false; hata: string };

const hata = (h: string): GirdiSonucu => ({ ok: false, hata: h });

/** Form değerlerinden önizleme girdisi kurar; sözleşme şemasıyla son kez doğrulanır. `alacakPara`: kartın alacak birimi. */
export function girdiOlustur(eylem: BakimEylemi, d: FormDegerleri, toplamKurus: number | null, alacakPara: string | null = null): GirdiSonucu {
  let ham: unknown;
  if (eylem === 'showcase_bakim_satiri') {
    const tutar = tutarKurusu(d.tutar);
    if (d.kok === '') return hata('Bakım kök tarihi gerekli.');
    if (tutar === null) return hata('Geçerli bir tutar gir (örn. 1500,50).');
    ham = { eylem, kok: d.kok, tutar, dahilBitis: d.dahilBitis === '' ? null : d.dahilBitis, paraBirimi: d.paraBirimi || 'TRY' };
  } else if (eylem === 'showcase_erteleme') {
    if (d.bitis === '') return hata('Hatırlatma tarihi gerekli.');
    if (d.gerekce.trim().length < 3) return hata('Not en az 3 karakter olmalı.');
    ham = { eylem, bitis: d.bitis, gerekce: d.gerekce.trim() };
  } else if (eylem === 'showcase_bakim_duzelt') {
    const tutar = d.tutar.trim() === '' ? undefined : tutarKurusu(d.tutar);
    if (tutar === null) return hata('Geçerli bir tutar gir (örn. 1500,50).');
    // Birim değişince eski sayı yeni birimde kalmasın: yeni tutar zorunlu (host da reddeder).
    if (d.paraBirimi !== '' && tutar === undefined) return hata('Para birimi değişince yeni tutarı da gir.');
    if (tutar === undefined && d.kok === '') return hata('Tutar ya da kök tarihinden en az biri gerekli.');
    if (d.kok === '' && d.dahilBitis !== '') return hata('Bakıma dahil bitiş yalnız kök tarihiyle birlikte girilir.');
    ham = { eylem, ...(tutar === undefined ? {} : { tutar }), ...(d.kok === '' ? {} : { kok: d.kok }),
      ...(d.paraBirimi === '' ? {} : { paraBirimi: d.paraBirimi }),
      ...(d.dahilBitis === '' ? {} : { dahilBitis: d.dahilBitis }) };
  } else if (eylem === 'fiyat_onayi' || eylem === 'showcase_bakim_alacagi') {
    const tutar = tutarKurusu(d.tutar);
    if (tutar === null) return hata('Geçerli bir tutar gir (örn. 1500,50).');
    ham = { eylem, tutar };
  } else if (eylem === 'showcase_odendi') {
    if (d.tarih === '') return hata('Ödeme tarihi gerekli.');
    if (d.dekont.length > 120) return hata('Dekont en çok 120 karakter olabilir.');
    const dekont = d.dekont.trim() === '' ? null : d.dekont.trim();
    ham = { eylem, tarih: d.tarih, dekont };
    // Döviz alacağı TL alındıysa tahsilat gider; "döviz olarak alındı" seçiliyse eski istek.
    if (tlTahsilatGerekli(alacakPara) && !d.dovizOlarak) {
      const tl = tutarKurusu(d.tlTutar);
      if (tl === null) return hata(`Alınan TL tutarını gir ya da "${alacakPara} olarak alındı"yı seç.`);
      const kur = d.kur.trim() === '' ? null : kurE4Cevir(d.kur);
      if (d.kur.trim() !== '' && kur === null) return hata('Kur 1 ile 10.000 arasında olmalı (örn. 50,63); TCMB kuru için boş bırak.');
      ham = { eylem, tarih: d.tarih, dekont, tahsilat: { tutarKurus: tl, kurE4: kur } };
    }
  } else {
    const ilk = d.bolKip === 'kurus' ? tutarKurusu(d.ilk) : bolumKurusu(d.yuzde, toplamKurus);
    if (ilk === null) return hata(d.bolKip === 'kurus' ? 'Geçerli bir tutar gir.' : 'Yüzde 0 ile 100 arasında olmalı.');
    if (toplamKurus !== null && ilk >= toplamKurus) return hata('İlk parça toplamdan küçük olmalı; kalan gecikmiş alacak olarak kalır.');
    ham = { eylem, ilkKurus: ilk };
  }
  const s = OneriGirdisiSemasi.safeParse(ham);
  return s.success ? { ok: true, girdi: s.data } : hata('Girdi geçersiz; tarih ve tutarları kontrol et.');
}

/** Alacak TL değilse (ve birim biliniyorsa) alınan TL ile kapanış sorulur. */
export function tlTahsilatGerekli(alacakPara: string | null): boolean {
  return alacakPara !== null && alacakPara !== 'TRY';
}

function bolumKurusu(yuzde: string, toplam: number | null): number | null {
  const bp = yuzdeBazPuani(yuzde);
  return bp === null || toplam === null ? null : (yuzdeyleBol(toplam, bp)?.ilk ?? null);
}
