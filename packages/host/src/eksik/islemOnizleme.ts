// Eksikler işlem kartları açılışta ve onay öncesinde aynı planlayıcıyı kullanır.
import type {
  OdemeSilmeAcilisi, OdemeSilmeVerisi, OneriDegisiklik, OneriGirdisi, OneriVerisi, TeklifDuzeltmeAcilisi, TeklifDuzeltmeVerisi,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { MusteriYansimaSatiri, OdemeYansimaSatiri, TeklifYansimaSatiri } from '../musteri/depo.js';
import type { OneriSatiri } from '../oneri/depo.js';
import type { HazirIstek } from '../oneri/istekler.js';
import { OdemeSilIstegiSemasi, type OdemeSilIstegi } from '../showcase/odemeYazmaSemasi.js';
import { TeklifGuncelleIstegiSemasi, type TeklifGuncelleIstegi } from '../showcase/teklifYazmaSemasi.js';
import type { KayitKipi } from './onizleme.js';
import { tutarMetni } from './kayitMetni.js';
import { tahsilatPlaniKur, type TahsilatPlani, type TahsilatVerisi } from './tahsilatOnizleme.js';

export type IslemVerisi = OdemeSilmeVerisi | TeklifDuzeltmeVerisi | TahsilatVerisi;
export const islemKartiMi = (v: OneriVerisi): v is IslemVerisi =>
  v.tur === 'odeme_silme' || v.tur === 'teklif_duzeltme' || v.tur === 'proje_taksidi' || v.tur === 'odeme_odendi';
type Alan = OneriDegisiklik['alanlar'][number];
type OdemeGovdesi = Omit<OdemeSilIstegi, 'mutation_key'>;
type TeklifGovdesi = Omit<TeklifGuncelleIstegi, 'mutation_key'>;

export type IslemPlani = TahsilatPlani | ({ musteriId: string; hizmetId: string | null; alanlar: Alan[] } & (
  | { tur: 'odeme_sil'; odemeId: string; govde: OdemeGovdesi; acilis: OdemeSilmeAcilisi }
  | { tur: 'teklif_guncelle'; teklifId: string; govde: TeklifGovdesi; acilis: TeklifDuzeltmeAcilisi }));

const DENETIM_ANAHTARI = 'eksik:islem:kontrol';
const kisalt = (s: string): string => (s.length > 500 ? `${s.slice(0, 499)}…` : s);
const tutar = (kurus: number | null, para: string): string => (kurus === null ? 'tutarsız' : tutarMetni(kurus, para));
const BAYAT_ACILIS = 'Kayıt kart açıldıktan sonra değişti; kartı Eksikler\'den yeniden aç';

/** Kartın müşterisi yansımada, arşivsiz. */
function musteriAl(db: Db, id: string, bayat: string): MusteriYansimaSatiri {
  const m = db.get<MusteriYansimaSatiri>('SELECT * FROM musteri_yansima WHERE id = ? AND silindi_at IS NULL', id);
  if (m === undefined) throw new IpcHatasi(bayat, 'Müşteri yansımada yok');
  if (m.arsiv_at !== null) throw new IpcHatasi('girdi_gecersiz', 'Müşteri arşivde');
  return m;
}

function odemePlani(db: Db, v: OdemeSilmeVerisi, kip: KayitKipi): IslemPlani {
  const bayat = kip === 'kart' ? 'girdi_gecersiz' : 'onizleme_bayat';
  const o = db.get<OdemeYansimaSatiri>('SELECT * FROM odeme_yansima WHERE id = ? AND silindi_at IS NULL', v.odemeId.toLowerCase());
  if (o === undefined) throw new IpcHatasi(bayat, 'Alacak yansımada yok');
  if (o.revizyon === null) throw new IpcHatasi(bayat, 'Alacak revizyonu yok; yansımayı eşitleyin');
  if (v.acilis !== undefined && v.acilis.revizyon !== o.revizyon) throw new IpcHatasi('onizleme_bayat', BAYAT_ACILIS);
  musteriAl(db, o.musteri_id, bayat);
  if (o.durum !== 'bekliyor' && o.durum !== 'gecikti') throw new IpcHatasi('girdi_gecersiz', 'Yalnız açık alacak silinir');
  if (o.fatura_id !== null) throw new IpcHatasi('girdi_gecersiz', 'Faturalı alacak silinemez');
  if (o.teklif_id !== null) throw new IpcHatasi('girdi_gecersiz', 'Teklif taksidi silinemez; taksit planı Showcase panelinden yönetilir');
  const parca = db.get<{ id: string }>('SELECT id FROM odeme_yansima WHERE bolunen_id = ? AND silindi_at IS NULL LIMIT 1', o.id);
  if (parca !== undefined) throw new IpcHatasi('girdi_gecersiz', 'Parçalara bölünmüş alacak silinemez');
  if (o.tur === 'bakim') {
    const h = o.hizmet_id === null ? undefined
      : db.get<{ aktif: number }>('SELECT aktif FROM hizmet_yansima WHERE id = ? AND silindi_at IS NULL', o.hizmet_id);
    if (h === undefined || h.aktif !== 0) throw new IpcHatasi('girdi_gecersiz', 'Bakım alacağı yalnız hizmet pasifken silinir');
  }
  const d = OdemeSilIstegiSemasi.safeParse({ mutation_key: DENETIM_ANAHTARI, expected_revision: o.revizyon, reason: v.sebep });
  if (!d.success) throw new IpcHatasi('girdi_gecersiz', 'Silme isteği geçersiz');
  const durum = o.durum === 'gecikti' ? 'gecikmiş' : 'bekliyor';
  return {
    tur: 'odeme_sil', odemeId: o.id, musteriId: o.musteri_id, hizmetId: o.hizmet_id,
    govde: { expected_revision: d.data.expected_revision, reason: d.data.reason },
    acilis: { revizyon: o.revizyon, aciklama: kisalt(o.aciklama) },
    alanlar: [
      { alan: 'odeme_sil', onceki: kisalt(`${o.aciklama} — ${tutar(o.tutar_kurus, o.para_birimi)} · vade ${o.vade} · ${durum}`), yeni: null },
      { alan: 'sebep', onceki: null, yeni: kisalt(d.data.reason) },
    ],
  };
}

function teklifPlani(db: Db, v: TeklifDuzeltmeVerisi, kip: KayitKipi): IslemPlani {
  const bayat = kip === 'kart' ? 'girdi_gecersiz' : 'onizleme_bayat';
  const t = db.get<TeklifYansimaSatiri>('SELECT * FROM teklif_yansima WHERE id = ? AND silindi_at IS NULL', v.teklifId.toLowerCase());
  if (t === undefined) throw new IpcHatasi(bayat, 'Teklif yansımada yok');
  if (t.revizyon === null) throw new IpcHatasi(bayat, 'Teklif revizyonu yok; yansımayı eşitleyin');
  const acilis: TeklifDuzeltmeAcilisi = {
    revizyon: t.revizyon, baslik: kisalt(t.baslik), durum: t.durum, toplamKurus: t.toplam_kurus, paraBirimi: t.para_birimi, gecerlilik: t.gecerlilik,
  };
  if (v.acilis !== undefined && !ayniTeklifAnligi(v.acilis, acilis)) throw new IpcHatasi('onizleme_bayat', BAYAT_ACILIS);
  const m = musteriAl(db, t.musteri_id, bayat);
  // Yalnız yansımadan farklı alanlar gider.
  const s = v.set;
  const set: TeklifGovdesi['set'] = {};
  if (s.toplamKurus !== undefined && s.toplamKurus !== t.toplam_kurus) set.total_minor = s.toplamKurus;
  if (s.paraBirimi !== undefined && s.paraBirimi !== t.para_birimi) set.currency = s.paraBirimi;
  if (s.gecerlilik !== undefined && s.gecerlilik !== t.gecerlilik) set.valid_until = s.gecerlilik;
  if (s.durum !== undefined && s.durum !== t.durum) set.status = s.durum;
  if (Object.keys(set).length === 0) {
    throw new IpcHatasi(bayat, kip === 'kart' ? 'Yansımaya göre değişiklik yok' : 'Değişiklik kalmadı; kart güncel değil');
  }
  if (set.currency !== undefined && t.fiyat_ref !== null) {
    throw new IpcHatasi('girdi_gecersiz', 'Fiyat kararına bağlı teklifin para birimi değiştirilemez');
  }
  // Showcase `proposal_installments_exist`: bağlı alacaklı teklifin bedeli, birimi değişmez, kabulden çıkmaz.
  const bagli = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM odeme_yansima WHERE teklif_id = ? AND silindi_at IS NULL', t.id)?.n ?? 0;
  if (bagli > 0 && (set.total_minor !== undefined || set.currency !== undefined || (set.status !== undefined && t.durum === 'kabul'))) {
    throw new IpcHatasi('girdi_gecersiz', 'Taksitli teklifin bedeli, para birimi ve kabul durumu değiştirilemez');
  }
  const d = TeklifGuncelleIstegiSemasi.safeParse({ mutation_key: DENETIM_ANAHTARI, expected_revision: t.revizyon, set });
  if (!d.success) throw new IpcHatasi('girdi_gecersiz', 'Teklif düzeltmesi geçersiz');
  const para = set.currency ?? t.para_birimi;
  const alanlar: Alan[] = [{ alan: 'teklif', onceki: null, yeni: kisalt(t.baslik) }];
  if (set.total_minor !== undefined || set.currency !== undefined) {
    alanlar.push({ alan: 'teklif_toplam', onceki: tutar(t.toplam_kurus, t.para_birimi), yeni: tutar(set.total_minor ?? t.toplam_kurus, para) });
  }
  if (set.valid_until !== undefined) alanlar.push({ alan: 'teklif_gecerlilik', onceki: t.gecerlilik, yeni: set.valid_until });
  if (set.status !== undefined) alanlar.push({ alan: 'teklif_durum', onceki: t.durum, yeni: set.status });
  if (set.status === 'kabul' && m.durum !== 'aktif') {
    alanlar.push({ alan: 'musteri_aktif_notu', onceki: null, yeni: 'Kabul müşteriyi aktif yapar' });
  }
  return {
    tur: 'teklif_guncelle', teklifId: t.id, musteriId: t.musteri_id, hizmetId: null,
    govde: { expected_revision: d.data.expected_revision, set: d.data.set }, alanlar, acilis,
  };
}

/** Başlık dışında açılış anlığı (revizyon ve hedeflenen alanların önceki değerleri) aynı mı. */
const ayniTeklifAnligi = (a: TeklifDuzeltmeAcilisi, b: TeklifDuzeltmeAcilisi): boolean =>
  a.revizyon === b.revizyon && a.durum === b.durum && a.toplamKurus === b.toplamKurus && a.paraBirimi === b.paraBirimi
  && a.gecerlilik === b.gecerlilik;

/** Kart verisini güncel yansımayla denetler ve Showcase gövdesini kurar; kural ihlalinde `girdi_gecersiz`. */
export function islemPlaniKur(db: Db, v: IslemVerisi, kip: KayitKipi, simdi = Date.now()): IslemPlani {
  if (v.tur === 'odeme_silme') return odemePlani(db, v, kip);
  if (v.tur === 'teklif_duzeltme') return teklifPlani(db, v, kip);
  const plan = tahsilatPlaniKur(db, v, kip, simdi);
  musteriAl(db, plan.musteriId, kip === 'kart' ? 'girdi_gecersiz' : 'onizleme_bayat');
  return plan;
}

/** Kart verisine planın açılış anlığını ekler (kart açılışı; önizleme bu anlığa göre bayatlığı denetler). */
export function acilisliVeri(v: IslemVerisi, plan: IslemPlani): IslemVerisi {
  if (v.tur === 'odeme_silme' && plan.tur === 'odeme_sil') return { ...v, acilis: plan.acilis };
  if (v.tur === 'teklif_duzeltme' && plan.tur === 'teklif_guncelle') return { ...v, acilis: plan.acilis };
  if (v.tur === 'proje_taksidi' && plan.tur === 'proje_taksit') return { ...v, acilis: plan.acilis };
  if (v.tur === 'odeme_odendi' && plan.tur === 'proje_odendi') return { ...v, acilis: plan.acilis };
  throw new Error('Kart verisi ve plan türü uyuşmuyor');
}

/** Başarılı `odeme_sil` makbuzu: alacak yansımada silinmiş işaretlenir (eşitlemeyi beklemeden Eksikler'den düşer). */
export function islemMakbuzuIsle(db: Db, istek: HazirIstek, simdi: number): void {
  if (istek.tur !== 'odeme_sil') return;
  db.run('UPDATE odeme_yansima SET silindi_at = ? WHERE id = ? AND silindi_at IS NULL', simdi, istek.odemeId);
}

/** Onay kutusu önizlemesi: kart girdi almaz; istek güncel yansımadan her seferinde yeniden kurulur. */
export function islemOnizle(
  db: Db, s: OneriSatiri, v: IslemVerisi, girdi: OneriGirdisi | undefined, bagAl: () => { hedef: string; ozet: string }, simdi: number,
): { istek: HazirIstek; degisiklik: OneriDegisiklik } {
  if (girdi !== undefined) throw new IpcHatasi('girdi_gecersiz', 'Bu kart girdi kabul etmiyor');
  const plan = islemPlaniKur(db, v, 'onizleme', simdi);
  if (s.musteri_id !== plan.musteriId) throw new IpcHatasi('onizleme_bayat', 'Kartın müşterisi değişti');
  const { hedef, ozet } = bagAl();
  const { tur, govde } = plan;
  let istek: HazirIstek;
  switch (tur) {
    case 'odeme_sil':
      istek = { tur, hedef, ozet, odemeId: plan.odemeId, govde };
      break;
    case 'proje_odendi':
      istek = { tur, hedef, ozet, odemeId: plan.odemeId, govde };
      break;
    case 'teklif_guncelle':
      istek = { tur, hedef, ozet, teklifId: plan.teklifId, musteriId: plan.musteriId, govde };
      break;
    case 'proje_taksit':
      istek = { tur, hedef, ozet, teklifId: plan.teklifId, musteriId: plan.musteriId, teklifTuru: plan.teklifTuru, govde };
      break;
  }
  return { istek, degisiklik: { eylem: v.eylem, hizmetId: plan.hizmetId, alanlar: plan.alanlar } };
}
