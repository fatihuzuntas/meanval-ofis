import {
  TeklifTuruSemasi, type OdemeOdendiAcilisi, type OdemeOdendiVerisi, type OneriDegisiklik,
  type ProjeTaksidiAcilisi, type ProjeTaksidiVerisi, type TeklifTuru,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { teklifOdemesiVar } from '../ekis/onizleme.js';
import { gunFarki, istanbulGunu } from '../finans/tarih.js';
import { IpcHatasi } from '../ipc/tipler.js';
import type { OdemeYansimaSatiri, TeklifYansimaSatiri } from '../musteri/depo.js';
import { ProjeOdendiGovdesiSemasi } from '../oneri/istekler.js';
import { govdeSigarMi } from '../showcase/defterYazmaSemasi.js';
import type { OdendiIstegi } from '../showcase/odemeYazmaSemasi.js';
import { TeklifTaksitIstegiSemasi, type TeklifTaksitIstegi } from '../showcase/teklifYazmaSemasi.js';
import { tutarMetni } from './kayitMetni.js';
import type { KayitKipi } from './onizleme.js';

export type TahsilatVerisi = ProjeTaksidiVerisi | OdemeOdendiVerisi;
export type TahsilatPlani = { musteriId: string; hizmetId: string | null; alanlar: OneriDegisiklik['alanlar'] } & (
  | { tur: 'proje_taksit'; teklifId: string; teklifTuru: TeklifTuru; govde: Omit<TeklifTaksitIstegi, 'mutation_key'>; acilis: ProjeTaksidiAcilisi }
  | { tur: 'proje_odendi'; odemeId: string; govde: Omit<OdendiIstegi, 'mutation_key' | 'settlement'>; acilis: OdemeOdendiAcilisi }
);

const TARIH_TABANI = '2015-01-01';
const VADE_UST_GUN = 1830;
const DENETIM_ANAHTARI = `on:${Number.MAX_SAFE_INTEGER}:${'0'.repeat(24)}`;
const kisalt = (metin: string): string => metin.length > 500 ? `${metin.slice(0, 499)}…` : metin;

function projeTaksidiPlani(db: Db, v: ProjeTaksidiVerisi, bayat: string, bugun: string): TahsilatPlani {
  const t = db.get<TeklifYansimaSatiri>('SELECT * FROM teklif_yansima WHERE id = ? AND silindi_at IS NULL', v.teklifId.toLowerCase());
  if (t === undefined) throw new IpcHatasi(bayat, 'Teklif yansımada yok');
  const teklifTuru = TeklifTuruSemasi.safeParse(t.tur);
  if (t.revizyon === null || !teklifTuru.success) throw new IpcHatasi(bayat, 'Teklif revizyonu veya türü eksik. Yansımayı eşitleyin.');
  const acilis: ProjeTaksidiAcilisi = {
    revizyon: t.revizyon, baslik: kisalt(t.baslik), toplamKurus: t.toplam_kurus, paraBirimi: t.para_birimi,
  };
  const onceki = v.acilis;
  if (onceki !== undefined && (onceki.revizyon !== acilis.revizyon || onceki.toplamKurus !== acilis.toplamKurus
    || onceki.paraBirimi !== acilis.paraBirimi)) {
    throw new IpcHatasi('onizleme_bayat', 'Teklif değişti. Kartı Eksikler’den yeniden açın.');
  }
  if (t.durum !== 'kabul') throw new IpcHatasi('girdi_gecersiz', 'Yalnız kabul edilmiş teklife taksit açılır');
  if (t.toplam_kurus !== v.toplamKurus) throw new IpcHatasi('girdi_gecersiz', 'Kart toplamı teklif bedeline eşit olmalı');
  if (teklifOdemesiVar(db, t.id)) throw new IpcHatasi('girdi_gecersiz', 'Teklife bağlı alacak zaten var');

  const denetim = TeklifTaksitIstegiSemasi.safeParse({
    mutation_key: DENETIM_ANAHTARI, expected_revision: t.revizyon, currency: t.para_birimi, total_minor: v.toplamKurus,
    installments: v.taksitler.map((k) => ({ key: k.anahtar, amount_minor: k.tutarKurus, due_date: k.vade, description: k.aciklama })),
  });
  if (!denetim.success || !govdeSigarMi(denetim.data)) throw new IpcHatasi('girdi_gecersiz', 'Taksit isteği geçersiz');
  const { expected_revision: revizyon, currency: paraBirimi, total_minor: toplamKurus, installments: taksitler } = denetim.data;
  const vadeler = taksitler.map((k) => k.due_date).sort();
  const ilkVade = vadeler[0] ?? '';
  const sonVade = vadeler.at(-1) ?? '';
  if (ilkVade < TARIH_TABANI || gunFarki(sonVade, bugun) > VADE_UST_GUN) {
    throw new IpcHatasi('girdi_gecersiz', 'Taksit vadeleri izin verilen tarih aralığında olmalı');
  }
  return {
    tur: 'proje_taksit', teklifId: t.id, teklifTuru: teklifTuru.data, musteriId: t.musteri_id, hizmetId: null, acilis,
    govde: { expected_revision: revizyon, currency: paraBirimi, total_minor: toplamKurus, installments: taksitler },
    alanlar: [
      { alan: 'teklif', onceki: null, yeni: acilis.baslik },
      { alan: 'teklif_toplam', onceki: null, yeni: tutarMetni(toplamKurus, paraBirimi) },
      { alan: 'installments', onceki: '0', yeni: String(taksitler.length) },
      { alan: 'first_due_date', onceki: null, yeni: ilkVade },
      { alan: 'last_due_date', onceki: null, yeni: sonVade },
    ],
  };
}

function odemeOdendiPlani(db: Db, v: OdemeOdendiVerisi, bayat: string, bugun: string): TahsilatPlani {
  const o = db.get<OdemeYansimaSatiri>('SELECT * FROM odeme_yansima WHERE id = ? AND silindi_at IS NULL', v.odemeId.toLowerCase());
  if (o === undefined) throw new IpcHatasi(bayat, 'Alacak yansımada yok');
  if (o.revizyon === null) throw new IpcHatasi(bayat, 'Alacak revizyonu yok. Yansımayı eşitleyin.');
  const acilis: OdemeOdendiAcilisi = {
    revizyon: o.revizyon, aciklama: kisalt(o.aciklama), tutarKurus: o.tutar_kurus, paraBirimi: o.para_birimi,
  };
  const onceki = v.acilis;
  if (onceki !== undefined && (onceki.revizyon !== acilis.revizyon || onceki.tutarKurus !== acilis.tutarKurus
    || onceki.paraBirimi !== acilis.paraBirimi)) {
    throw new IpcHatasi('onizleme_bayat', 'Alacak değişti. Kartı Eksikler’den yeniden açın.');
  }
  if (o.durum !== 'bekliyor' && o.durum !== 'gecikti') throw new IpcHatasi('girdi_gecersiz', 'Yalnız açık alacak ödendi işaretlenir');
  if (o.tutar_kurus === null || o.para_birimi !== 'TRY') throw new IpcHatasi('girdi_gecersiz', 'Alacağın TL tutarı dolu olmalı');
  if (v.tarih < TARIH_TABANI || v.tarih > bugun) throw new IpcHatasi('girdi_gecersiz', 'Ödeme tarihi izin verilen aralıkta olmalı');
  const govde = ProjeOdendiGovdesiSemasi.safeParse({ expected_revision: o.revizyon, paid_date: v.tarih, collection_ref: v.dekont });
  if (!govde.success) throw new IpcHatasi('girdi_gecersiz', 'Ödendi isteği geçersiz');
  return {
    tur: 'proje_odendi', odemeId: o.id, musteriId: o.musteri_id, hizmetId: o.hizmet_id, govde: govde.data, acilis,
    alanlar: [
      { alan: 'alacak', onceki: null, yeni: acilis.aciklama },
      { alan: 'status', onceki: o.durum, yeni: 'odendi' },
      { alan: 'paid_date', onceki: o.odeme_tarihi, yeni: v.tarih },
      { alan: 'collection_ref', onceki: o.tahsilat_ref, yeni: v.dekont },
      { alan: 'amount_minor', onceki: null, yeni: tutarMetni(o.tutar_kurus, o.para_birimi) },
    ],
  };
}

export function tahsilatPlaniKur(db: Db, v: TahsilatVerisi, kip: KayitKipi, simdi: number): TahsilatPlani {
  const bayat = kip === 'kart' ? 'girdi_gecersiz' : 'onizleme_bayat';
  const bugun = istanbulGunu(simdi);
  return v.tur === 'proje_taksidi' ? projeTaksidiPlani(db, v, bayat, bugun) : odemeOdendiPlani(db, v, bayat, bugun);
}
