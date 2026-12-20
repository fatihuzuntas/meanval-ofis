// Eksikler kart önizlemesi: yansımadan farklı alanlar, 16 alanlı yeni hizmet, not satırları ve 12 satır sınırı.
import { readFileSync } from 'node:fs';
import { KayitDuzeltmeVerisiSemasi, type KayitDuzeltmeVerisi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { kayitOnizle, kayitPlaniKur } from '../../src/eksik/onizleme.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import type { OneriSatiri } from '../../src/oneri/depo.js';
import { ChangesetIstegiSemasi } from '../../src/showcase/defterYazmaSemasi.js';
import { dbKur, H1, H2, hizmetEkle, M1, musteriEkle } from '../oneri/ortak.js';

const fixture = (ad: string): unknown =>
  JSON.parse(readFileSync(new URL(`../showcase/fixtures/ledger-yazma/${ad}`, import.meta.url), 'utf8'));

let db: Db;
beforeEach(() => {
  db = dbKur();
  musteriEkle(db, M1);
  hizmetEkle(db, { id: H1, musteri: M1, odeyen: 'bilinmiyor', hesapSahibi: 'bilinmiyor', yansitma: 'dogrulanacak' });
});
afterEach(() => { db.kapat(); });

const veri = (p: unknown): KayitDuzeltmeVerisi =>
  KayitDuzeltmeVerisiSemasi.parse({ tur: 'kayit_duzeltme', eylem: 'showcase_kayit_duzeltme', ...(p as object) });
const yeniHizmet = (tanimlayici: string, ek: object = {}): object => ({
  tur: 'alan_adi', etiket: null, tanimlayici, saglayici: null, donemBaslangic: null, donemBitis: '2027-06-01', donemYil: 1,
  tutarKurus: null, paraBirimi: 'TRY', hesapSahibi: 'musteri', odeyen: 'musteri', yansitma: 'yok', ...ek,
});

function kod(fn: () => unknown): string {
  try {
    fn();
  } catch (hata) {
    if (hata instanceof IpcHatasi) return hata.kod;
    throw hata;
  }
  return 'basarili';
}

describe('eksik kart önizlemesi', () => {
  it('güncelleme yalnız farklı alanları, yeni hizmet fixture ile aynı 16 alanı taşır; gövde şemadan geçer', () => {
    const v = veri({
      musteri: { mod: 'mevcut', musteriId: M1, iliski: 'dogrudan' },
      guncellemeler: [{ hizmetId: H1, set: { odeyen: 'biz', hesapSahibi: 'biz', yansitma: 'dogrulanacak', saglayici: 'Natro' } }],
      yeniHizmetler: [yeniHizmet('yeni.test')],
    });
    const plan = kayitPlaniKur(db, v, 'onizleme');
    expect(plan.govde.customer).toEqual({ mode: 'existing', id: M1, expected_revision: 1, set: { relationship: 'dogrudan' } });
    expect(plan.govde.services[0]).toEqual({
      op: 'update', id: H1, expected_revision: 2, set: { provider: 'Natro', account_owner: 'biz', payer: 'biz' },
    });
    const ornek = fixture('changeset-istek.json') as { services: { op: string; service?: object }[] };
    const create = plan.govde.services[1];
    expect(create?.op).toBe('create');
    expect(Object.keys(create?.op === 'create' ? create.service : {}).sort())
      .toEqual(Object.keys(ornek.services[0]?.service ?? {}).sort());
    expect(ChangesetIstegiSemasi.safeParse({ mutation_key: 'on:1:abcdefgh', ...plan.govde }).success).toBe(true);
    expect(ChangesetIstegiSemasi.safeParse(fixture('changeset-istek.json')).success).toBe(true);
    expect(plan.alanlar.map((a) => a.alan)).toEqual(['relationship', 'hizmet_guncelle', 'hizmet_ekle']);
    expect(plan.musteriId).toBe(M1);
  });

  it('ilişki aynıysa müşteri `set` taşımaz; hiçbir fark kalmazsa önizleme bayat', () => {
    db.run("UPDATE musteri_yansima SET iliski = 'dogrudan' WHERE id = ?", M1);
    const v = veri({ musteri: { mod: 'mevcut', musteriId: M1, iliski: 'dogrudan' }, guncellemeler: [{ hizmetId: H1, set: { yansitma: 'dogrulanacak' } }], yeniHizmetler: [] });
    expect(kod(() => kayitPlaniKur(db, v, 'onizleme'))).toBe('onizleme_bayat');
    expect(kod(() => kayitPlaniKur(db, v, 'kart'))).toBe('girdi_gecersiz');
    const iliski = veri({ musteri: { mod: 'mevcut', musteriId: M1, iliski: 'ic_marka' }, guncellemeler: [], yeniHizmetler: [] });
    expect(kayitPlaniKur(db, iliski, 'onizleme').govde).toEqual({
      customer: { mode: 'existing', id: M1, expected_revision: 1, set: { relationship: 'ic_marka' } }, services: [],
    });
  });

  it('yeni müşteri: `new` müşteri ve create satırları; revizyon hedefi yok', () => {
    const v = veri({ musteri: { mod: 'yeni', ad: 'Yeni Firma', sirket: 'Yeni AŞ', slug: 'yeni-firma', iliski: 'dogrudan' }, guncellemeler: [], yeniHizmetler: [yeniHizmet('yeni.test')] });
    const plan = kayitPlaniKur(db, v, 'onizleme');
    expect(plan.govde.customer).toEqual({ mode: 'new', slug: 'yeni-firma', name: 'Yeni Firma', company: 'Yeni AŞ', relationship: 'dogrudan' });
    expect(plan.musteriId).toBeNull();
    expect(plan.alanlar.slice(0, 2).map((a) => a.alan)).toEqual(['musteri_adi', 'relationship']);
  });

  it('pasife alma açık alacak notu, tutar girişi dolacak alacak notu üretir', () => {
    db.run(`INSERT INTO odeme_yansima(id, musteri_id, hizmet_id, aciklama, durum, vade, para_birimi, tutar_kurus, nesil, cekildi_at)
      VALUES ('o1', ?, ?, 'x', 'bekliyor', '2027-03-01', 'TRY', NULL, 1, 1), ('o2', ?, ?, 'x', 'gecikti', '2026-03-01', 'TRY', NULL, 1, 1)`,
    M1, H1, M1, H1);
    const pasif = kayitPlaniKur(db, veri({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [{ hizmetId: H1, set: { aktif: false } }], yeniHizmetler: [] }), 'onizleme');
    expect(pasif.alanlar.find((a) => a.alan === 'acik_odeme_notu')?.yeni).toContain('2 açık alacak');
    const tutar = kayitPlaniKur(db, veri({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [{ hizmetId: H1, set: { tutarKurus: 75_000 } }], yeniHizmetler: [] }), 'onizleme');
    expect(tutar.govde.services[0]).toMatchObject({ set: { amount_minor: 75_000 } });
    expect(tutar.alanlar.find((a) => a.alan === 'alacak_tutari_notu')?.yeni).toMatch(/1 bekleyen.*1 gecikmiş/);
  });

  it('alan adında birleşik satır tanımlayıcısız kalırsa ret; tanımlayıcı `identifier` olarak gider ve tekillikte sayılır', () => {
    db.run('UPDATE hizmet_yansima SET tanimlayici = NULL WHERE id = ?', H1);
    const tek = (set: object) => veri({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [{ hizmetId: H1, set }], yeniHizmetler: [] });
    expect(kod(() => kayitPlaniKur(db, tek({ saglayici: 'Natro' }), 'kart'))).toBe('girdi_gecersiz');
    expect(kod(() => kayitPlaniKur(db, tek({ saglayici: 'Natro' }), 'onizleme'))).toBe('girdi_gecersiz');
    const plan = kayitPlaniKur(db, tek({ tanimlayici: 'ornek.test', odeyen: 'biz', hesapSahibi: 'biz', yansitma: 'ayri' }), 'onizleme');
    expect(plan.govde.services[0]).toMatchObject({ op: 'update', set: { identifier: 'ornek.test', charge_mode: 'ayri' } });
    expect(plan.alanlar.find((a) => a.alan === 'hizmet_guncelle')?.yeni).toContain('Tanımlayıcı: ornek.test');
    // Başka etkin, ödeme açan alan adı aynı tanımlayıcıyı taşıyorsa çakışma.
    hizmetEkle(db, { id: H2, musteri: M1, odeyen: 'biz', hesapSahibi: 'biz', yansitma: 'ayri', tanimlayici: 'ornek.test' });
    expect(kod(() => kayitPlaniKur(db, tek({ tanimlayici: 'ornek.test', odeyen: 'biz', hesapSahibi: 'biz', yansitma: 'ayri' }), 'kart')))
      .toBe('girdi_gecersiz');
  });

  it('gövde şema sırasıyla kurulur: kayıtlı isteğin şemadan geçmiş hâliyle bayt bayt aynı', () => {
    const plan = kayitPlaniKur(db, veri({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [{ hizmetId: H1, set: {
      odeyen: 'biz', hesapSahibi: 'biz', yansitma: 'ayri', tutarKurus: 150_000, donemBaslangic: '2026-03-01', saglayici: 'Natro',
    } }], yeniHizmetler: [] }), 'onizleme');
    const d = ChangesetIstegiSemasi.parse({ mutation_key: 'on:1:abcdefgh', ...plan.govde });
    expect(JSON.stringify({ customer: d.customer, services: d.services })).toBe(JSON.stringify(plan.govde));
  });

  it('onay satırı Türkçe etiket ve biçimli tutar; para birimi değişimi tutarlı bekleyen alacak notu', () => {
    db.run(`INSERT INTO odeme_yansima(id, musteri_id, hizmet_id, aciklama, durum, vade, para_birimi, tutar_kurus, nesil, cekildi_at)
      VALUES ('o1', ?, ?, 'x', 'bekliyor', '2027-03-01', 'TRY', 9000, 1, 1)`, M1, H1);
    const plan = kayitPlaniKur(db, veri({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [{ hizmetId: H1, set: {
      odeyen: 'biz', hesapSahibi: 'biz', yansitma: 'ayri', tutarKurus: 150_000, paraBirimi: 'TRY', aktif: false,
    } }], yeniHizmetler: [] }), 'onizleme');
    const satir = plan.alanlar.find((a) => a.alan === 'hizmet_guncelle');
    expect(satir?.yeni).toMatch(/Tutar: .*1\.500,00/);
    expect(satir?.yeni).toContain('₺');
    expect(satir?.yeni).toContain('Ödeyen: Biz');
    expect(satir?.yeni).toContain('Yansıtma: Ayrı');
    expect(satir?.yeni).toContain('Durum: Pasif');
    expect(satir?.yeni).not.toMatch(/amount_minor|=/);
    expect(satir?.onceki).toContain('Hesap sahibi: Bilinmiyor');
    // Para birimi yansımayla aynı: not yok. Değişince tutarlı bekleyen alacak için uyarı.
    expect(plan.alanlar.find((a) => a.alan === 'alacak_tutari_notu')).toBeUndefined();
    const usd = kayitPlaniKur(db, veri({ musteri: { mod: 'mevcut', musteriId: M1 }, guncellemeler: [{ hizmetId: H1, set: {
      odeyen: 'biz', hesapSahibi: 'biz', yansitma: 'ayri', paraBirimi: 'USD',
    } }], yeniHizmetler: [] }), 'onizleme');
    expect(usd.alanlar.find((a) => a.alan === 'alacak_tutari_notu')?.yeni).toContain('para birimi 1 tutarlı bekleyen alacakta da değişir');
  });

  it('onay satırları 12 ile sınırlı; sığmayanlar "diğer" satırında sayılır', () => {
    const yeniler = Array.from({ length: 20 }, (_, i) => yeniHizmet(`a${i}.test`));
    const plan = kayitPlaniKur(db, veri({ musteri: { mod: 'mevcut', musteriId: M1, iliski: 'dogrudan' }, guncellemeler: [], yeniHizmetler: yeniler }), 'onizleme');
    expect(plan.govde.services).toHaveLength(20);
    expect(plan.alanlar).toHaveLength(12);
    expect(plan.alanlar.at(-1)).toEqual({ alan: 'diger_satirlar', onceki: null, yeni: '10 satır daha' });
  });

  it('kayitOnizle: girdi kabul etmez, başka kart türü ve müşteri kayması bayat', () => {
    const v = veri({ musteri: { mod: 'mevcut', musteriId: M1, iliski: 'dogrudan' }, guncellemeler: [], yeniHizmetler: [] });
    const s = { id: 1, musteri_id: M1 } as OneriSatiri;
    const bag = () => ({ hedef: 'https://showcase.example', ozet: 'cfg' });
    const { istek, degisiklik } = kayitOnizle(db, s, v, undefined, bag);
    expect(istek).toMatchObject({ tur: 'kayit_changeset', hedef: 'https://showcase.example', ozet: 'cfg' });
    expect(degisiklik).toMatchObject({ eylem: 'showcase_kayit_duzeltme', hizmetId: null });
    expect(kod(() => kayitOnizle(db, s, v, { eylem: 'showcase_odendi' } as never, bag))).toBe('girdi_gecersiz');
    expect(kod(() => kayitOnizle(db, { ...s, musteri_id: null }, v, undefined, bag))).toBe('onizleme_bayat');
    expect(kod(() => kayitOnizle(db, s, { tur: 'bag_onerisi' } as never, undefined, bag))).toBe('onizleme_bayat');
  });

  it('müşteri durumu: yalnız farklıysa `status` gider; pasifte kalan etkin hizmet ve alacak notu', () => {
    db.run(`INSERT INTO odeme_yansima(id, musteri_id, hizmet_id, aciklama, durum, vade, para_birimi, nesil, cekildi_at, revizyon)
      VALUES ('55555555-5555-4555-8555-555555555555', ?, ?, 'x', 'bekliyor', '2027-03-01', 'TRY', 1, 1, 1)`, M1, H1);
    const pasif = kayitPlaniKur(db, veri({ musteri: { mod: 'mevcut', musteriId: M1, durum: 'pasif' }, guncellemeler: [], yeniHizmetler: [] }), 'kart');
    expect(pasif.govde).toEqual({ customer: { mode: 'existing', id: M1, expected_revision: 1, set: { status: 'pasif' } }, services: [] });
    expect(ChangesetIstegiSemasi.safeParse(fixture('changeset-durum-istek.json')).success).toBe(true);
    expect(pasif.alanlar).toEqual([
      { alan: 'status', onceki: 'aktif', yeni: 'pasif' },
      { alan: 'pasif_musteri_notu', onceki: null, yeni: 'Pasif müşteride 1 etkin hizmet ve 1 açık alacak kalır' },
    ]);
    const kapat = kayitPlaniKur(db, veri({ musteri: { mod: 'mevcut', musteriId: M1, durum: 'pasif' },
      guncellemeler: [{ hizmetId: H1, set: { aktif: false } }], yeniHizmetler: [] }), 'kart');
    expect(kapat.alanlar.find((a) => a.alan === 'pasif_musteri_notu')?.yeni).toBe('Pasif müşteride 1 açık alacak kalır');
    expect(kod(() => kayitPlaniKur(db, veri({ musteri: { mod: 'mevcut', musteriId: M1, durum: 'aktif' }, guncellemeler: [],
      yeniHizmetler: [] }), 'kart'))).toBe('girdi_gecersiz');
  });
});
