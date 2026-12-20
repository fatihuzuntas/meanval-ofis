// Form yolu (0 token): çok parçalı alanların (hizmetler, alan adı, Coolify hedefi, proje) girdi türleri ve
// host şemasına çevirisi. Asıl doğrulama host'ta; burada yalnız biçim hataları erken yakalanır.
import { kurusaCevir } from '../ortak/bicim.js';

export const HIZMET_TURLERI = ['domain', 'hosting', 'bakim', 'diger'] as const;
export type HizmetTuru = (typeof HIZMET_TURLERI)[number];
export const HIZMET_TURU_ETIKETLERI: Readonly<Record<HizmetTuru, string>> = {
  domain: 'Alan adı', hosting: 'Barındırma', bakim: 'Bakım', diger: 'Diğer',
};

export interface HizmetSatiri {
  tur: HizmetTuru;
  etiket: string;
  tutar: string;
  paraBirimi: string;
  /** Dönem sonu (YYYY-AA-GG); kayıt için gerekir. */
  bitis: string;
  /** Taslaktan düzeltmede korunan, formda gösterilmeyen alanlar. */
  saglayici?: string | null;
  donemBasi?: string | null;
}

export const bosHizmetSatiri = (): HizmetSatiri => ({ tur: 'domain', etiket: '', tutar: '', paraBirimi: 'TRY', bitis: '' });

/** Alt alanlı giriş (alan adı, Coolify hedefi, proje): alt alan adı → ham metin. */
export type AltAlanlar = Readonly<Record<string, string>>;
export type AlanGirdisi = string | readonly HizmetSatiri[] | AltAlanlar;

export type CozumSonucu = { ok: true; deger: unknown } | { ok: false; mesaj: string };

const TARIH = /^\d{4}-\d{2}-\d{2}$/;
const bos = (s: string | undefined) => (s ?? '').trim() === '';
const yaDaNull = (s: string | undefined) => (bos(s) ? null : (s ?? '').trim());

/** Hiç doldurulmamış giriş gönderilmez. Hizmet satırında tür ve para birimi seçimi tek başına "dolu" sayılmaz. */
export function girdiBosMu(ham: AlanGirdisi | undefined): boolean {
  if (ham === undefined) return true;
  if (typeof ham === 'string') return bos(ham);
  if (Array.isArray(ham)) return (ham as readonly HizmetSatiri[]).every((s) => bos(s.etiket) && bos(s.tutar) && bos(s.bitis));
  return Object.values(ham as AltAlanlar).every(bos);
}

function tarihMi(s: string | undefined): boolean {
  return bos(s) || TARIH.test((s ?? '').trim());
}

export function hizmetlerCoz(satirlar: readonly HizmetSatiri[]): CozumSonucu {
  const kalemler: unknown[] = [];
  for (const [i, s] of satirlar.entries()) {
    if (bos(s.etiket) && bos(s.tutar) && bos(s.bitis)) continue;
    const no = `${i + 1}. hizmet`;
    if (bos(s.etiket)) return { ok: false, mesaj: `${no}: etiket yazın (ör. Alan adı yenileme)` };
    // İş kabul kaydı dönem sonu ve bilinen tür ister (host kayitOnizle): eksik satır taslağı çıkmaza sokar.
    if (bos(s.bitis)) return { ok: false, mesaj: `${no}: dönem sonu seçin (kayıt için gerekir)` };
    if (!tarihMi(s.bitis)) return { ok: false, mesaj: `${no}: dönem sonu YYYY-AA-GG olmalı` };
    if (s.tur === 'diger') return { ok: false, mesaj: `${no}: tür seçin (Diğer kaydedilemez)` };
    const donemBasi = s.donemBasi ?? null;
    if (donemBasi !== null && donemBasi > s.bitis.trim()) return { ok: false, mesaj: `${no}: dönem sonu dönem başından (${donemBasi}) önce olamaz` };
    const kurus = bos(s.tutar) ? null : kurusaCevir(s.tutar);
    if (!bos(s.tutar) && kurus === null) return { ok: false, mesaj: `${no}: tutar sayı olmalı (ör. 1.500,00)` };
    kalemler.push({
      key: `hizmet-${kalemler.length + 1}`, type: s.tur, label: s.etiket.trim(), provider: s.saglayici ?? null,
      periodStart: donemBasi, periodEnd: s.bitis.trim(), tutarKurus: kurus, paraBirimi: kurus === null ? null : s.paraBirimi,
    });
  }
  return kalemler.length === 0 ? { ok: false, mesaj: 'En az bir hizmet satırı doldurun' } : { ok: true, deger: kalemler };
}

export function domainCoz(a: AltAlanlar): CozumSonucu {
  if (bos(a.alanAdi)) return { ok: false, mesaj: 'Alan adını yazın (ör. ornek.com)' };
  if (!tarihMi(a.bitis)) return { ok: false, mesaj: 'Bitiş YYYY-AA-GG olmalı' };
  return { ok: true, deger: { alanAdi: (a.alanAdi ?? '').trim(), registrar: yaDaNull(a.registrar), sahibi: null, bitis: yaDaNull(a.bitis) } };
}

export function coolifyCoz(a: AltAlanlar): CozumSonucu {
  const panelId = yaDaNull(a.panelId), applicationUuid = yaDaNull(a.applicationUuid), hedefNotu = yaDaNull(a.hedefNotu);
  if (applicationUuid !== null && panelId === null) return { ok: false, mesaj: 'Uygulama için önce panel seçin' };
  if (panelId === null && hedefNotu === null) return { ok: false, mesaj: 'Panel seçin ya da hedef notu yazın' };
  return { ok: true, deger: { panelId, applicationUuid, hedefNotu } };
}

export function projeCoz(a: AltAlanlar): CozumSonucu {
  if (bos(a.projeAdi)) return { ok: false, mesaj: 'Proje adını yazın' };
  return { ok: true, deger: {
    projeAdi: (a.projeAdi ?? '').trim(), yerelKlasor: yaDaNull(a.yerelKlasor), repo: yaDaNull(a.repo),
    durum: a.durum === 'aktif' ? 'aktif' : 'gecici',
  } };
}

/** Müşteriden beklenenler: her satır bir madde; yanıt, tarih ve sorumlu sonradan. */
export function beklenenlerCoz(metin: string): CozumSonucu {
  const satirlar = metin.split('\n').map((s) => s.trim()).filter((s) => s !== '');
  return satirlar.length === 0 ? { ok: false, mesaj: 'En az bir madde yazın' }
    : { ok: true, deger: satirlar.map((soru) => ({ soru, yanit: null, tarih: null, sorumlu: null })) };
}

function adresGecerli(adres: string): boolean {
  try {
    return /^[^\s/]+\.[^\s/]+/.test(new URL(adres).host);
  } catch {
    return false;
  }
}

/** Örnek siteler web adresi olmalı (kayıtta URL doğrulanır); şemasız adrese https:// eklenir. */
export function orneklerCoz(metin: string): CozumSonucu {
  const sonuc: string[] = [];
  for (const [i, s] of metin.split('\n').map((x) => x.trim()).filter((x) => x !== '').entries()) {
    const aday = /^https?:\/\//i.test(s) ? s : `https://${s}`;
    if (!adresGecerli(aday)) return { ok: false, mesaj: `${i + 1}. satır web adresi olmalı (ör. ornek.com)` };
    sonuc.push(aday);
  }
  return { ok: true, deger: sonuc };
}
