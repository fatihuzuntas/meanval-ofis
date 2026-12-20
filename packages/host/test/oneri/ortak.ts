// Onay kutusu testlerinin ortak yardımcıları: bellek DB, yansıma tohumu ve keşif anlığı üreticisi.
import type { Db } from '../../src/db.js';
import type { DnsSatiri, KesifAnligi, SicilSatiri } from '../../src/kesif/depo.js';
import { BagDepo } from '../../src/musteri/bagDepo.js';
import { OneriServisi, type CoolifyGorunumu } from '../../src/oneri/servis.js';
import { dbKur } from '../musteri/ortak.js';

export const M1 = '11111111-1111-4111-8111-111111111111';
export const M2 = '22222222-2222-4222-8222-222222222222';
export const H1 = '33333333-3333-4333-8333-333333333333';
export const H2 = '44444444-4444-4444-8444-444444444444';
export const AN = Date.parse('2026-11-25T09:00:00.000Z');

export { dbKur };

export function sicil(durum: SicilSatiri['durum'], bitis: string | null, sirket: string | null = null, at = AN): SicilSatiri {
  return { kaynak: 'rdap', durum, bitis, kayit_sirketi: sirket, hata_kodu: durum === 'hata' ? 'zaman_asimi' : null, gozlem_at: at };
}

export function dns(fqdn: string, a: string[], ns: string[] = [], durum: DnsSatiri['durum'] = 'tamam'): DnsSatiri {
  return {
    fqdn, durum, ns_json: JSON.stringify(ns), a_json: JSON.stringify(a), aaaa_json: '[]', mx_json: '[]', cname: null,
    ip_grubu: a.join(',') || null, gozlem_at: AN,
  };
}

/** `son` en yeni deneme; `dogrulanmis` son tamam + bitişli; `sonDurumlar` yeniden eskiye. */
export function anlik(son: SicilSatiri | null, dogrulanmis: SicilSatiri | null, dnsler: DnsSatiri[] = [],
  sonDurumlar: SicilSatiri['durum'][] = son === null ? [] : [son.durum]): KesifAnligi {
  return {
    sicil: { son, dogrulanmis, ardisikHata: son?.durum === 'hata' ? 1 : 0, sonDurumlar },
    dns: new Map(dnsler.map((d) => [d.fqdn, d])),
  };
}

export interface HizmetTohumu {
  id: string; musteri: string; tur?: string; tanimlayici?: string | null; bitis?: string; revizyon?: number | null;
  odeyen?: string; hesapSahibi?: string; yansitma?: string;
}

export function musteriEkle(db: Db, id: string): void {
  db.run(`INSERT INTO musteri_yansima(id, ad, durum, nesil, cekildi_at, revizyon) VALUES (?, 'Ornek', 'aktif', 1, 1, 1)`, id);
}

export function hizmetEkle(db: Db, h: HizmetTohumu): void {
  db.run(`INSERT INTO hizmet_yansima(id, musteri_id, tur, donem_bitis, donem_yil, para_birimi, hesap_sahibi, odeyen, yansitma,
    aktif, nesil, cekildi_at, revizyon, tanimlayici) VALUES (?, ?, ?, ?, 1, 'TRY', ?, ?, ?, 1, 1, 1, ?, ?)`,
  h.id, h.musteri, h.tur ?? 'alan_adi', h.bitis ?? '2027-03-01', h.hesapSahibi ?? 'musteri', h.odeyen ?? 'musteri',
  h.yansitma ?? 'yok', h.revizyon === undefined ? 2 : h.revizyon, h.tanimlayici === undefined ? 'ornek.test' : h.tanimlayici);
}

export interface ServisKurulumu {
  servis: OneriServisi;
  bag: BagDepo;
  coolify: { deger: CoolifyGorunumu };
  kasa: { deger: string[] };
  dnsler: Map<string, DnsSatiri>;
  adaylar: { deger: string[] };
  olaylar: unknown[];
}

export function servisKur(db: Db): ServisKurulumu {
  const bag = new BagDepo(db);
  const coolify = { deger: { ipler: new Set<string>(), uygulamalar: [] } as CoolifyGorunumu };
  const kasa = { deger: [] as string[] };
  const dnsler = new Map<string, DnsSatiri>();
  const adaylar = { deger: [] as string[] };
  const olaylar: unknown[] = [];
  const servis = new OneriServisi({
    db, bag, coolify: () => coolify.deger, kasaFqdnleri: () => kasa.deger, saat: () => AN,
    kesif: { anlik: () => anlik(null, null), dnsSon: (f) => dnsler.get(f) ?? null },
    adaylar: () => adaylar.deger.map((alan) => ({ alan, fqdnler: [alan], kaynaklar: ['elle'], kurumIdler: [], kayitBitisGun: null })),
    yazici: { yaz: (o) => { olaylar.push(o); } },
  });
  return { servis, bag, coolify, kasa, dnsler, adaylar, olaylar };
}
