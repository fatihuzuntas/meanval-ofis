// Netleştirme önizleme ve SÖZLEŞME-W §2.4-A changeset gövdesi kurucusu (saf).
// `not` ve `sonraSor` yalnız yereldir, Showcase gövdesine girmez. Bedel (tutar, para birimi değişimi) Dalga 2'de
// yazılmaz: yeni hizmette `amount_minor: null`, mevcut hizmette alan gönderilmez (plan §5.2, soru 4–7).
// Bizim ödeyip ayrı yansıttığımız kalemde gözlem yalnız kanıttır: `period_end` ve bitiş kaynağı yazılmaz
// (SÖZLEŞME-W: güncelleme bekleyen ödemenin vadesini de taşır). Kesit v1 (revizyon NULL) ise `yansima_eski`.
import type {
  MusteriBagiTuru, NetlestirmeHizmetTaslagi, NetlestirmeOnizlemeHizmet, NetlestirmeOnizlemeMusteri,
  NetlestirmeTaslak, NetlestirmeUye,
} from '@ofis/contracts';
import type { HizmetYansimaSatiri, MusteriYansimaSatiri } from '../musteri/depo.js';
import { bagDegeriNormalize } from '../musteri/bagDegeri.js';
import {
  ChangesetIstegiSemasi, type ChangesetIstegi, type HizmetDegisikligi, type HizmetOlustur,
} from '../showcase/defterYazmaSemasi.js';

export type OnizlemeHataKodu = 'taslak_eksik' | 'yansima_eski';

export class OnizlemeHatasi extends Error {
  constructor(readonly kod: OnizlemeHataKodu, mesaj: string) {
    super(mesaj);
    this.name = 'OnizlemeHatasi';
  }
}

export interface OnizlemeGirdisi {
  taslak: NetlestirmeTaslak;
  uyeler: readonly NetlestirmeUye[];
  musteriOku: (id: string) => MusteriYansimaSatiri | null;
  hizmetOku: (id: string) => HizmetYansimaSatiri | null;
  simdi: number;
}

export interface OnizlemeCiktisi {
  /** `mutation_key` hariç SÖZLEŞME-W §2.4-A gövdesi. */
  istek: Omit<ChangesetIstegi, 'mutation_key'>;
  musteri: NetlestirmeOnizlemeMusteri;
  hizmetler: NetlestirmeOnizlemeHizmet[];
  baglar: { tur: MusteriBagiTuru; deger: string }[];
}

function dogrulamaAni(h: NetlestirmeHizmetTaslagi, uye: NetlestirmeUye | undefined, simdi: number): string | null {
  if (h.bitisKaynagi === null) return null;
  const ms = uye?.kanit.bitisDogrulamaAt ?? simdi;
  return new Date(ms).toISOString();
}

function createHizmetKur(
  h: NetlestirmeHizmetTaslagi,
  aktif: boolean,
  uye: NetlestirmeUye | undefined,
  simdi: number,
): HizmetOlustur {
  if (h.bitisGun === null) throw new OnizlemeHatasi('taslak_eksik', 'Hizmet bitiş tarihi eksik');
  const tanimlayici = h.tanimlayici === null || h.tanimlayici.trim() === '' ? null : h.tanimlayici.trim().toLowerCase();
  const etiket = h.etiket === null || h.etiket.trim() === '' ? null : h.etiket.trim();
  const saglayici = h.saglayici === null || h.saglayici.trim() === '' ? null : h.saglayici.trim();
  return {
    type: h.tur,
    label: etiket,
    provider: saglayici,
    identifier: tanimlayici,
    period_start: null,
    period_end: h.bitisGun,
    period_years: 1,
    amount_minor: null,
    currency: h.paraBirimi,
    account_owner: h.hesapSahibi,
    payer: h.odeyen,
    charge_mode: h.yansitma,
    is_active: aktif,
    expiry_source: h.bitisKaynagi,
    expiry_verified_at: dogrulamaAni(h, uye, simdi),
    notes: null,
  };
}

/** Bizim ödeyip müşteriye ayrı yansıttığımız kalem: bitiş gözlemi yalnız kanıt (§3 zinciriyle ilerler). */
export const bizAyriMi = (odeyen: string, yansitma: string): boolean => odeyen === 'biz' && yansitma === 'ayri';

function updateFarki(
  mevcut: HizmetYansimaSatiri,
  h: NetlestirmeHizmetTaslagi,
  uye: NetlestirmeUye | undefined,
  simdi: number,
): HizmetDegisikligi | null {
  const fark: Record<string, unknown> = {};
  const etiket = h.etiket === null || h.etiket.trim() === '' ? null : h.etiket.trim();
  const saglayici = h.saglayici === null || h.saglayici.trim() === '' ? null : h.saglayici.trim();
  const tanimlayici = h.tanimlayici === null || h.tanimlayici.trim() === '' ? null : h.tanimlayici.trim().toLowerCase();
  // Köklü bakım satırının türü ve dönemi yalnız bakım akışıyla değişir (Showcase kökten hizalı dönem ister).
  const kokluBakim = mevcut.tur === 'bakim' && mevcut.kok_tarih !== null;
  if (!kokluBakim && h.tur !== mevcut.tur) fark['type'] = h.tur;
  if (etiket !== mevcut.etiket) fark['label'] = etiket;
  if (saglayici !== mevcut.saglayici) fark['provider'] = saglayici;
  if (tanimlayici !== mevcut.tanimlayici) fark['identifier'] = tanimlayici;
  const yalnizKanit = bizAyriMi(mevcut.odeyen, mevcut.yansitma) || bizAyriMi(h.odeyen, h.yansitma);
  if (!yalnizKanit && !kokluBakim && h.bitisGun !== null && h.bitisGun !== mevcut.donem_bitis) fark['period_end'] = h.bitisGun;
  if (h.hesapSahibi !== mevcut.hesap_sahibi) fark['account_owner'] = h.hesapSahibi;
  if (h.odeyen !== mevcut.odeyen) fark['payer'] = h.odeyen;
  if (h.yansitma !== mevcut.yansitma) fark['charge_mode'] = h.yansitma;
  if (!yalnizKanit && h.bitisKaynagi !== mevcut.bitis_kaynagi) {
    fark['expiry_source'] = h.bitisKaynagi;
    fark['expiry_verified_at'] = dogrulamaAni(h, uye, simdi);
  }
  return Object.keys(fark).length === 0 ? null : (fark as HizmetDegisikligi);
}

/** Taslaktan SÖZLEŞME-W changeset gövdesi ve UI önizleme özeti üretir. */
export function changesetHazirla(g: OnizlemeGirdisi): OnizlemeCiktisi {
  const { taslak } = g;
  if (taslak.kimin === null) throw new OnizlemeHatasi('taslak_eksik', 'Müşteri seçilmedi');

  let customer: ChangesetIstegi['customer'];
  let musteriOnizleme: NetlestirmeOnizlemeMusteri;
  let mevcutMusteriId: string | null = null;

  if (taslak.kimin.mod === 'mevcut') {
    const m = g.musteriOku(taslak.kimin.musteriId);
    if (m === null || m.silindi_at !== null) throw new OnizlemeHatasi('yansima_eski', 'Müşteri yansımada yok; eşitleyin');
    if (m.revizyon === null) throw new OnizlemeHatasi('yansima_eski', 'Kesit v1; Showcase güncellenip eşitlenmeli');
    mevcutMusteriId = m.id;
    const eskiIliski = m.iliski === 'dogrudan' || m.iliski === 'ortak_uzerinden' || m.iliski === 'ic_marka' ? m.iliski : null;
    const iliskiDegisti = taslak.iliski !== eskiIliski;
    customer = {
      mode: 'existing',
      id: m.id,
      expected_revision: m.revizyon,
      ...(iliskiDegisti ? { set: { relationship: taslak.iliski } } : {}),
    };
    musteriOnizleme = {
      mod: 'mevcut',
      id: m.id,
      ad: m.ad.slice(0, 300),
      beklenenRevizyon: m.revizyon,
      iliskiDegisimi: iliskiDegisti ? { onceki: eskiIliski, yeni: taslak.iliski } : null,
    };
  } else {
    if (taslak.iliski === null) throw new OnizlemeHatasi('taslak_eksik', 'Yeni müşteri için ilişki seçilmeli');
    customer = {
      mode: 'new',
      slug: taslak.kimin.slug,
      name: taslak.kimin.ad,
      company: taslak.kimin.sirket,
      relationship: taslak.iliski,
    };
    musteriOnizleme = {
      mod: 'yeni',
      ad: taslak.kimin.ad,
      sirket: taslak.kimin.sirket,
      slug: taslak.kimin.slug,
      iliski: taslak.iliski,
    };
  }

  const uyeHaritasi = new Map(g.uyeler.map((u) => [u.anahtar, u]));
  const aktif = taslak.isDurumu !== 'bitti' && taslak.isDurumu !== 'terk';
  const services: ChangesetIstegi['services'] = [];
  const hizmetlerOnizleme: NetlestirmeOnizlemeHizmet[] = [];
  let alanSayac = 0;
  let hizmetSayac = 0;

  for (const v of taslak.varliklar) {
    if (!v.dahil || v.hizmet === null) continue;
    const uye = uyeHaritasi.get(v.uye);
    if (v.mevcutHizmetId === null) {
      const servis = createHizmetKur(v.hizmet, aktif, uye, g.simdi);
      const key = servis.type === 'alan_adi' ? `alan-${++alanSayac}` : `hizmet-${++hizmetSayac}`;
      services.push({ op: 'create', key, service: servis });
      hizmetlerOnizleme.push({
        islem: 'create', anahtar: key, tur: servis.type, etiket: servis.label, tanimlayici: servis.identifier,
        bitisGun: servis.period_end, hesapSahibi: servis.account_owner, odeyen: servis.payer,
        yansitma: servis.charge_mode, tutarKurus: servis.amount_minor, paraBirimi: servis.currency,
      });
    } else {
      const mevcut = g.hizmetOku(v.mevcutHizmetId);
      if (mevcut === null || mevcut.silindi_at !== null) throw new OnizlemeHatasi('yansima_eski', 'Hizmet yansımada yok');
      if (mevcut.revizyon === null) throw new OnizlemeHatasi('yansima_eski', 'Hizmet revizyonu yok; yansımayı eşitleyin');
      if (mevcutMusteriId !== null && mevcut.musteri_id !== mevcutMusteriId) {
        throw new OnizlemeHatasi('taslak_eksik', 'Güncellenecek hizmet seçili müşteriye ait değil');
      }
      const set = updateFarki(mevcut, v.hizmet, uye, g.simdi);
      if (set === null) continue;
      services.push({ op: 'update', id: mevcut.id, expected_revision: mevcut.revizyon, set });
      hizmetlerOnizleme.push({
        islem: 'update', id: mevcut.id, beklenenRevizyon: mevcut.revizyon, degisenAlanlar: Object.keys(set).sort(),
      });
    }
  }

  // Yerel bağlar normalizasyonu
  const baglar: { tur: MusteriBagiTuru; deger: string }[] = [];
  const gorulen = new Set<string>();
  for (const b of taslak.baglar) {
    if (!b.dahil) continue;
    const deger = bagDegeriNormalize(b.tur, b.deger);
    if (deger === null) throw new OnizlemeHatasi('taslak_eksik', 'Bağ değeri geçersiz');
    const anahtar = `${b.tur}:${deger}`;
    if (!gorulen.has(anahtar)) {
      gorulen.add(anahtar);
      baglar.push({ tur: b.tur, deger });
    }
  }

  // SÖZLEŞME-W katı şema doğrulaması (geçici anahtarla)
  const deneme = ChangesetIstegiSemasi.safeParse({ mutation_key: 'nl:onizleme:kontrol1', customer, services });
  if (!deneme.success) {
    throw new OnizlemeHatasi('taslak_eksik', 'Değişiklik seti eksik ya da geçersiz');
  }
  return { istek: { customer, services }, musteri: musteriOnizleme, hizmetler: hizmetlerOnizleme, baglar };
}
