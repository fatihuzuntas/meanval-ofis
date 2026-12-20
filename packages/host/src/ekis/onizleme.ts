// Fiyat kartlarının önizlemesi: ana ve ek iş teklifleri, taksit, yerel katalog ve site fiyatı onayı.
// İstek güncel yansıma ve fiyat deposundan kurulur; aynı durumda aynı istek (hash) çıkar. Teklif metni yerel
// şablondan gelir: başlık, kalem etiketi ve adet; birim fiyat ve gerekçe gitmez, `pricing_ref` kararın bağıdır.
import {
  OneriGirdisiSemasi, type FiyatKartVerisi, type OneriDegisiklik, type OneriGirdisi, type OneriVerisi, type SiteFiyatVerisi,
} from '@ofis/contracts';
import { gunFarki } from '../finans/tarih.js';
import type { FiyatServisi } from '../fiyat/servis.js';
import { SiteFiyatDepo } from '../fiyat/siteDepo.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { MusteriDepo } from '../musteri/depo.js';
import type { OneriSatiri } from '../oneri/depo.js';
import type { HazirIstek } from '../oneri/istekler.js';
import { AnaTaslakIstegiSemasi, EkIsTaslakIstegiSemasi, TeklifTaksitIstegiSemasi } from '../showcase/teklifYazmaSemasi.js';
import { bakimdanAyir } from './bakimKapsami.js';
import { teklifBolumleri } from './sablon.js';

type Bag = { hedef: string; ozet: string };
/** Fiyat kartları ve yerel site fiyat kartı. */
export type FiyatKartiVerisi = FiyatKartVerisi | SiteFiyatVerisi;
export type FiyatKartOnizlemesi = { istek: HazirIstek; degisiklik: OneriDegisiklik };

export interface FiyatOnizlemeBaglami {
  fiyat: FiyatServisi;
  musteri: Pick<MusteriDepo, 'db' | 'durum' | 'musteri' | 'teklif'>;
  /** İstanbul günü (YYYY-AA-GG). */
  bugun: string;
  /** Müşterinin bakım rozeti tamam mı; null bilinmiyor (`bakimTamamMi`). */
  bakimTamam: (musteriId: string) => boolean | null;
  /** Taksit kartı bayrağı (`TAKSIT_KARTI_ACIK`); kapalıyken önceden açılmış kart önizlenmez. */
  taksitAcik: boolean;
}

const EkIsTaslakGovdesi = EkIsTaslakIstegiSemasi.omit({ mutation_key: true });
const AnaTaslakGovdesi = AnaTaslakIstegiSemasi.omit({ mutation_key: true });
/** Yalnız önizleme denetimi için geçici anahtar; gönderimde kartın `mutation_key`'i kullanılır. */
const DENETIM_ANAHTARI = 'onizleme:taksit';
/** SÖZLEŞME-P taksit vadesi: 2015-01-01 ile İstanbul bugünü + 1830 gün arası (Showcase aksi hâlde 422 verir). */
const VADE_TABANI = '2015-01-01';
const VADE_UST_GUN = 1830;

export const fiyatKartiMi = (v: OneriVerisi): v is FiyatKartiVerisi =>
  v.tur === 'ek_is_fiyati' || v.tur === 'katalog_guncelleme' || v.tur === 'teklif_taksidi' || v.tur === 'site_fiyati';

function gecersiz(): never {
  throw new IpcHatasi('girdi_gecersiz', 'Fiyat kartının girdisi geçersiz');
}

function bayat(mesaj: string): never {
  throw new IpcHatasi('onizleme_bayat', mesaj);
}

function revizyon(r: number | null | undefined): number {
  if (r == null) return bayat('Kayıt revizyonu yok; yansımayı eşitleyin');
  return r;
}

/** Teklife bağlı (silinmemiş) ödeme var mı. */
export function teklifOdemesiVar(db: MusteriDepo['db'], teklifId: string): boolean {
  return db.get('SELECT 1 AS var FROM odeme_yansima WHERE teklif_id = ? AND silindi_at IS NULL LIMIT 1', teklifId) !== undefined;
}

export function anaTeklifHazirMi(fiyat: FiyatServisi, musteri: Pick<MusteriDepo, 'durum'>): boolean {
  return fiyat.hazirMi() && (musteri.durum().kesit_surumu ?? 0) >= 6;
}

function siteFiyatOnizle(
  b: FiyatOnizlemeBaglami, s: OneriSatiri, v: SiteFiyatVerisi, p: OneriGirdisi | undefined, bagAl: () => Bag,
): FiyatKartOnizlemesi {
  const ayrik = OneriGirdisiSemasi.safeParse(p);
  if (!ayrik.success) return gecersiz();
  const g = ayrik.data;
  if (g.eylem !== 'site_fiyat_onayi' && g.eylem !== 'showcase_ana_teklif') return gecersiz();
  if (g.eylem === 'showcase_ana_teklif' && !anaTeklifHazirMi(b.fiyat, b.musteri)) {
    throw new IpcHatasi('yansima_eski', (b.musteri.durum().kesit_surumu ?? 0) < 6
      ? "Showcase henüz v6 değil; ana teklif yazılamaz. \"Yalnız yerel onay\" kullan."
      : "Müşteri yansıması eski; eşitle ya da \"Yalnız yerel onay\" kullan.");
  }
  const k = new SiteFiyatDepo(b.fiyat.depo.db).al(v.kararRef);
  if (k === null || k.musteriId !== s.musteri_id) return bayat('Site fiyat kararı değişti');
  const alanlar: OneriDegisiklik['alanlar'] = [
    { alan: 'backend', onceki: null, yeni: v.backend },
    { alan: 'total_minor', onceki: String(v.onerilenKurus), yeni: String(g.tutar) },
    { alan: 'currency', onceki: null, yeni: v.paraBirimi },
    { alan: 'faturali', onceki: null, yeni: String(g.faturali) },
  ];
  const degisiklik = { eylem: g.eylem, hizmetId: null, alanlar };
  const teklifsiz = k.durum === 'oneri' || (k.durum === 'onaylandi' && k.teklifId === null);
  if (g.eylem === 'site_fiyat_onayi') {
    if (!teklifsiz) return bayat('Site fiyat kararı değişti');
    return { istek: { tur: 'site_fiyat', govde: { ref: k.ref, tutar: g.tutar, faturali: g.faturali } }, degisiklik };
  }
  if (!teklifsiz) return bayat('Site fiyat kararı değişti');
  if (g.gecerlilik !== null && g.gecerlilik < b.bugun) throw new IpcHatasi('girdi_gecersiz', 'Geçerlilik tarihi geçmiş olamaz');
  const musteriId = k.musteriId ?? g.musteriId;
  if (musteriId === undefined || (g.musteriId !== undefined && g.musteriId !== musteriId)) return gecersiz();
  const m = b.musteri.musteri(musteriId);
  if (m === null || m.silindi_at !== null || m.arsiv_at !== null) return bayat('Müşteri yansımada yok ya da arşivde');
  const govde = AnaTaslakGovdesi.safeParse({
    customer_id: m.id, customer_expected_revision: revizyon(m.revizyon), kind: 'ana', parent_proposal_id: null,
    title: g.baslik, description_html: null, sections: teklifBolumleri(v.satirlar), total_minor: g.tutar,
    currency: v.paraBirimi, valid_until: g.gecerlilik, pricing_ref: k.ref,
  });
  if (!govde.success) return gecersiz();
  const taslak = b.musteri.db.get<{ adet: number }>(`SELECT COUNT(*) AS adet FROM teklif_yansima
    WHERE musteri_id = ? AND tur = 'ana' AND durum = 'taslak' AND silindi_at IS NULL`, m.id)?.adet ?? 0;
  alanlar.push(
    { alan: 'musteri_adi', onceki: null, yeni: (m.sirket === null || m.sirket === '' ? m.ad : `${m.ad} · ${m.sirket}`).slice(0, 500) },
    { alan: 'kind', onceki: null, yeni: govde.data.kind },
    { alan: 'title', onceki: null, yeni: govde.data.title },
    { alan: 'sections', onceki: null, yeni: String(govde.data.sections.length) },
    { alan: 'valid_until', onceki: null, yeni: govde.data.valid_until },
  );
  if (taslak > 0) alanlar.push({ alan: 'acik_ana_taslak_adedi', onceki: null, yeni: String(taslak) });
  return {
    istek: { tur: 'ana_teklif', ...bagAl(), kararRef: k.ref, govde: govde.data }, degisiklik,
  };
}

export function fiyatKartiOnizle(
  b: FiyatOnizlemeBaglami, s: OneriSatiri, v: FiyatKartiVerisi, p: OneriGirdisi | undefined, bagAl: () => Bag,
): FiyatKartOnizlemesi {
  if (v.tur === 'site_fiyati') return siteFiyatOnizle(b, s, v, p, bagAl);
  if (!b.fiyat.hazirMi()) throw new IpcHatasi('yansima_eski', 'Ek iş için güncel Showcase v5 kesiti gerekli');
  const girdi = p === undefined && v.tur === 'katalog_guncelleme' ? { eylem: 'katalog_onayi' as const } : p;
  const ayrik = OneriGirdisiSemasi.safeParse(girdi);
  if (!ayrik.success || ayrik.data.eylem !== v.eylem) return gecersiz();
  const g = ayrik.data;
  const alanlar: OneriDegisiklik['alanlar'] = [];
  const alan = (ad: string, onceki: string | number | null, yeni: string | number | null): void => {
    alanlar.push({ alan: ad, onceki: onceki === null ? null : String(onceki).slice(0, 500), yeni: yeni === null ? null : String(yeni).slice(0, 500) });
  };
  const sonuc = (istek: HazirIstek): FiyatKartOnizlemesi => ({ istek, degisiklik: { eylem: v.eylem, hizmetId: null, alanlar } });

  if (v.tur === 'katalog_guncelleme') {
    const o = b.fiyat.depo.oneri();
    if (o === null || o.surum !== v.surum || o.kaynak !== 'kalibrasyon_onerisi') return bayat('Katalog önerisi değişti');
    alan('surum', b.fiyat.depo.etkin()?.surum ?? null, o.surum);
    alan('hucreler', null, v.hucreler.length);
    return sonuc({ tur: 'katalog', govde: { surum: o.surum, ozet: o.ozet } });
  }

  if (v.tur === 'teklif_taksidi') {
    if (!b.taksitAcik) return bayat('Taksit kartı kapalı');
    if (g.eylem !== 'showcase_taksit') return gecersiz();
    const t = b.musteri.teklif(v.teklifId);
    if (t === null || t.silindi_at !== null || t.durum !== 'kabul' || t.tur !== 'ek_is' || t.toplam_kurus !== v.toplamKurus
      || t.para_birimi !== v.paraBirimi || t.musteri_id !== s.musteri_id) return bayat('Teklif değişti');
    if (teklifOdemesiVar(b.musteri.db, t.id)) return bayat('Teklifin taksitleri zaten var');
    const tm = b.musteri.musteri(t.musteri_id);
    if (tm === null || tm.silindi_at !== null || tm.arsiv_at !== null) return bayat('Müşteri yansımada yok ya da arşivde');
    if (g.taksitler.reduce((x, y) => x + y.tutar, 0) !== v.toplamKurus
      || g.taksitler.some((x) => x.vade < VADE_TABANI || gunFarki(x.vade, b.bugun) > VADE_UST_GUN)) {
      return gecersiz();
    }
    const govde = {
      expected_revision: revizyon(t.revizyon), currency: v.paraBirimi, total_minor: v.toplamKurus,
      installments: g.taksitler.map((x, i) => ({
        key: `taksit-${String(i + 1).padStart(2, '0')}`, amount_minor: x.tutar, due_date: x.vade, description: null,
      })),
    };
    if (!TeklifTaksitIstegiSemasi.safeParse({ mutation_key: DENETIM_ANAHTARI, ...govde }).success) return gecersiz();
    alan('currency', null, v.paraBirimi);
    alan('total_minor', null, v.toplamKurus);
    alan('installments', null, govde.installments.length);
    alan('first_due_date', null, govde.installments[0]?.due_date ?? null);
    alan('last_due_date', null, govde.installments.at(-1)?.due_date ?? null);
    return sonuc({ tur: 'teklif_taksidi', ...bagAl(), teklifId: t.id, musteriId: t.musteri_id, govde });
  }

  if (g.eylem !== 'showcase_ek_is_teklifi') return gecersiz();
  const k = b.fiyat.depo.karar(v.kararRef);
  if (k === null || k.musteriId !== s.musteri_id || !(k.durum === 'oneri' || (k.durum === 'onaylandi' && k.teklifId === null))) {
    return bayat('Fiyat kararı değişti');
  }
  // Önerilen bedel aynen uygulanırsa etiket boş; düzeltilmiş bedelde düzeltme etiketi zorunlu.
  if ((g.tutar === v.onerilenKurus) !== (g.etiket === null)) return gecersiz();
  if (g.gecerlilik !== null && g.gecerlilik < b.bugun) return gecersiz();
  const m = b.musteri.musteri(k.musteriId);
  if (m === null || m.silindi_at !== null || m.arsiv_at !== null) return bayat('Müşteri yansımada yok ya da arşivde');
  if (v.ustTeklifId !== null) {
    const ust = b.musteri.teklif(v.ustTeklifId);
    if (ust === null || ust.silindi_at !== null || ust.musteri_id !== m.id || ust.tur !== 'ana' || ust.durum !== 'kabul') {
      return bayat('Üst teklif değişti');
    }
  }
  // Kart açıldıktan sonra bakım rozeti değişmiş olabilir: bakıma giren satır ücretli teklife gitmez.
  // Kararın kataloğu okunamıyorsa (eski biçim) kapsam bilinmiyor: boş sayılmaz, kart yeniden fiyatlanmalı.
  const kararKatalogu = b.fiyat.depo.katalog(k.katalogSurumu);
  if (kararKatalogu === null) return bayat('Kararın kataloğu okunamıyor; ek işi yeniden fiyatla');
  const bakimKapsami = kararKatalogu.katalog.bakimKapsami;
  if (bakimKapsami.length > 0) {
    const tamam = b.bakimTamam(m.id);
    if (tamam === null) return bayat('Bakım durumu bilinmiyor; yansımayı eşitleyin');
    if (bakimdanAyir(k.girdi.kalemler, bakimKapsami, tamam).kapsamda.length > 0) return bayat('Bir kalem artık bakım kapsamında');
  }
  const govde = EkIsTaslakGovdesi.safeParse({
    customer_id: m.id, customer_expected_revision: revizyon(m.revizyon), kind: 'ek_is', parent_proposal_id: v.ustTeklifId,
    title: g.baslik.trim(), description_html: null, sections: teklifBolumleri(v.satirlar), total_minor: g.tutar,
    currency: v.paraBirimi, valid_until: g.gecerlilik, pricing_ref: k.ref,
  });
  if (!govde.success) return gecersiz();
  alan('kind', null, 'ek_is');
  alan('title', null, govde.data.title);
  alan('total_minor', v.onerilenKurus, g.tutar);
  alan('currency', null, v.paraBirimi);
  alan('sections', null, govde.data.sections.length);
  alan('valid_until', null, g.gecerlilik);
  alan('parent_proposal_id', null, v.ustTeklifId);
  if (g.etiket !== null) alan('duzeltme_etiketi', null, g.etiket);
  return sonuc({ tur: 'ek_is_teklifi', ...bagAl(), kararRef: k.ref, govde: govde.data });
}
