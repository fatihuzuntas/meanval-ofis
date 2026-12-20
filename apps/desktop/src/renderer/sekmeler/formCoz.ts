// Form yolu (0 token): kullanıcı girdisini alan değerine çevirir. Asıl doğrulama host'ta yapılır;
// burada yalnız biçim hataları erken yakalanır.
import { kurusaCevir } from '../ortak/bicim.js';
import {
  beklenenlerCoz, coolifyCoz, domainCoz, hizmetlerCoz, orneklerCoz, projeCoz,
  type AlanGirdisi, type AltAlanlar, type CozumSonucu, type HizmetSatiri,
} from './formKarma.js';

export type { CozumSonucu } from './formKarma.js';

export type AlanTuru = 'metin' | 'uzunMetin' | 'tarih' | 'evetHayir' | 'liste' | 'fiyat' | 'odemePlani' | 'kurum' | 'gecerlilik'
  | 'hizmetler' | 'domain' | 'coolify' | 'proje' | 'beklenenler' | 'yok';

const TURLER: Readonly<Record<string, AlanTuru>> = {
  customerId: 'metin', musteriAd: 'metin', firma: 'metin', iletisimKisi: 'metin', email: 'metin',
  telefon: 'metin', iletisimTercihi: 'metin', baslik: 'metin', aciklama: 'uzunMetin',
  baslangic: 'tarih', bitis: 'tarih', mevcutMusteri: 'evetHayir', hizmetFiyataDahil: 'evetHayir',
  sayfalar: 'liste', ornekler: 'liste', kapsamDisi: 'liste', fiyat: 'fiyat', odemePlani: 'odemePlani', kurum: 'kurum',
  gecerlilik: 'gecerlilik', yenilenenHizmetler: 'hizmetler', domain: 'domain', coolifyHedefi: 'coolify', proje: 'proje',
  musteridenBeklenenler: 'beklenenler',
};

export function alanTuru(ad: string): AlanTuru {
  return TURLER[ad] ?? 'yok';
}

export const GECERLILIK_IPUCU = 'Gün sayısı (ör. 30) ya da son tarih (YYYY-AA-GG)';

export const ODEME_PLANI_IPUCU = 'Her satıra bir taksit: tutar ; YYYY-AA-GG ; açıklama (iş kabul kaydı vadeyi ister; açıklama boş olabilir)';

const TARIH = /^\d{4}-\d{2}-\d{2}$/;

export function degerCoz(ad: string, ham: AlanGirdisi, paraBirimi: string): CozumSonucu {
  const tur = alanTuru(ad);
  if (tur === 'hizmetler') return Array.isArray(ham) ? hizmetlerCoz(ham as readonly HizmetSatiri[]) : { ok: false, mesaj: 'Hizmet satırı bekleniyor' };
  if (tur === 'domain' || tur === 'coolify' || tur === 'proje') {
    if (typeof ham !== 'object' || Array.isArray(ham)) return { ok: false, mesaj: 'Alt alanlar bekleniyor' };
    const a = ham as AltAlanlar;
    return tur === 'domain' ? domainCoz(a) : tur === 'coolify' ? coolifyCoz(a) : projeCoz(a);
  }
  if (typeof ham !== 'string') return { ok: false, mesaj: 'Metin bekleniyor' };
  const metin = ham.trim();
  switch (tur) {
    case 'metin':
    case 'uzunMetin':
      return { ok: true, deger: metin };
    case 'tarih':
      return TARIH.test(metin) ? { ok: true, deger: metin } : { ok: false, mesaj: 'Tarih YYYY-AA-GG biçiminde olmalı' };
    case 'evetHayir':
      return { ok: true, deger: metin === 'evet' };
    case 'kurum':
      return { ok: true, deger: { secim: 'meanval' } };
    case 'beklenenler':
      return beklenenlerCoz(metin);
    case 'liste': {
      if (ad === 'ornekler') return orneklerCoz(metin);
      const satirlar = metin.split('\n').map((s) => s.trim()).filter((s) => s !== '');
      return { ok: true, deger: satirlar };
    }
    case 'fiyat': {
      const kurus = kurusaCevir(metin);
      return kurus === null ? { ok: false, mesaj: 'Tutar sayı olmalı (ör. 15.000,00)' } : { ok: true, deger: { tutarKurus: kurus, paraBirimi } };
    }
    case 'odemePlani': {
      const taksitler: unknown[] = [];
      for (const [i, satir] of metin.split('\n').map((s) => s.trim()).filter((s) => s !== '').entries()) {
        const [tutarHam = '', vadeHam = '', ...kalan] = satir.split(';').map((s) => s.trim());
        const kurus = kurusaCevir(tutarHam);
        if (kurus === null) return { ok: false, mesaj: `${i + 1}. taksitin tutarı geçersiz` };
        if (vadeHam !== '' && vadeHam !== '-' && !TARIH.test(vadeHam)) return { ok: false, mesaj: `${i + 1}. taksitin vadesi YYYY-AA-GG olmalı` };
        const aciklama = kalan.join(';').trim();
        taksitler.push({
          key: `taksit-${i + 1}`, tutarKurus: kurus, paraBirimi,
          vade: vadeHam === '' || vadeHam === '-' ? null : vadeHam,
          aciklama: aciklama === '' ? null : aciklama,
        });
      }
      return taksitler.length === 0 ? { ok: false, mesaj: 'En az bir taksit yazın' } : { ok: true, deger: taksitler };
    }
    case 'gecerlilik': {
      // Host şeması: {gun: 1-3650 | null, tarih: YYYY-AA-GG | null}.
      if (TARIH.test(metin)) return { ok: true, deger: { gun: null, tarih: metin } };
      const gun = /^\d{1,4}$/.test(metin) ? Number(metin) : 0;
      return gun >= 1 && gun <= 3650 ? { ok: true, deger: { gun, tarih: null } } : { ok: false, mesaj: GECERLILIK_IPUCU };
    }
    case 'yok':
      return { ok: false, mesaj: 'Bilinmeyen alan' };
  }
}
