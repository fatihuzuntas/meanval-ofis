// Eksikler işlem kartları: alacak silme ve teklif düzeltme açılışı, yansımadan ön kontroller, önizleme ve RPC kapısı.
import { MusteriEksikIslemAcParamsSemasi, type MusteriEksikIslemAcParams } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { EksikIslemServisi } from '../../src/eksik/islemKartAc.js';
import { islemPlaniKur } from '../../src/eksik/islemOnizleme.js';
import { eksikIslemMetoduKaydet } from '../../src/eksik/kartRpc.js';
import { IpcHatasi, type IstekBaglami, type Isleyici } from '../../src/ipc/tipler.js';
import { AN, dbKur, H1, hizmetEkle, M1, M2, musteriEkle, servisKur, type ServisKurulumu } from '../oneri/ortak.js';

const O1 = '55555555-5555-4555-8555-555555555555';
const O2 = '55555555-5555-4555-8555-555555555556';
const T1 = '66666666-6666-4666-8666-666666666666';

let db: Db;
let k: ServisKurulumu;
let an: number;
let servis: EksikIslemServisi;
beforeEach(() => {
  db = dbKur();
  musteriEkle(db, M1);
  hizmetEkle(db, { id: H1, musteri: M1 });
  odemeEkle(O1);
  db.run(`INSERT INTO teklif_yansima(id, musteri_id, baslik, durum, toplam_kurus, para_birimi, gecerlilik, nesil, cekildi_at, revizyon)
    VALUES (?, ?, 'Site', 'gonderildi', NULL, 'TRY', NULL, 1, 1, 3)`, T1, M1);
  k = servisKur(db);
  an = AN;
  servis = new EksikIslemServisi(db, k.servis, () => an++);
});
afterEach(() => { db.kapat(); });

function odemeEkle(id: string, ek: { tur?: string; durum?: string; fatura?: string; teklif?: string; bolunen?: string } = {}): void {
  db.run(`INSERT INTO odeme_yansima(id, musteri_id, hizmet_id, aciklama, durum, vade, para_birimi, tutar_kurus, nesil, cekildi_at,
    revizyon, tur, fatura_id, teklif_id, bolunen_id) VALUES (?, ?, ?, 'Yenileme', ?, '2027-03-01', 'TRY', 150000, 1, 1, 2, ?, ?, ?, ?)`,
  id, M1, H1, ek.durum ?? 'bekliyor', ek.tur ?? 'hizmet', ek.fatura ?? null, ek.teklif ?? null, ek.bolunen ?? null);
}

type SilParams = Extract<MusteriEksikIslemAcParams, { tur: 'odeme_silme' }>;
type TeklifParams = Extract<MusteriEksikIslemAcParams, { tur: 'teklif_duzeltme' }>;
const params = (p: unknown): MusteriEksikIslemAcParams => MusteriEksikIslemAcParamsSemasi.parse(p);
const SIL: SilParams = { tur: 'odeme_silme', odemeId: O1, sebep: 'Mükerrer alacak' };
const TEKLIF: TeklifParams = { tur: 'teklif_duzeltme', teklifId: T1, set: { toplamKurus: 6_500_000, gecerlilik: '2026-12-31', durum: 'kabul' } };

function kod(fn: () => unknown): string {
  try {
    fn();
  } catch (hata) {
    if (hata instanceof IpcHatasi) return hata.kod;
    throw hata;
  }
  return 'basarili';
}

describe('alacak silme kartı', () => {
  it('kart: anahtar, müşteri ve hizmet bağı, kırpılmış sebep; olay ad ve sebep taşımaz', () => {
    const { oneriId } = servis.islemAc(params({ ...SIL, sebep: '  Mükerrer alacak ' }));
    expect(k.servis.satir(oneriId)).toMatchObject({ dedupe_key: `eksik-islem:o:${O1}:${AN.toString(36)}`, musteri_id: M1, hizmet_id: H1 });
    expect(k.servis.kart(oneriId)).toMatchObject({
      tur: 'odeme_silme', durum: 'acik', varlik: 'Ornek',
      veri: { tur: 'odeme_silme', eylem: 'showcase_odeme_silme', odemeId: O1, sebep: 'Mükerrer alacak' },
    });
    expect(k.servis.liste({ yalnizSayilar: true }).acikSayilari.odeme_silme).toBe(1);
    expect(k.olaylar.at(-1)).toMatchObject({ type: 'oneri.guncellendi', acikAdedi: 1 });
    expect(JSON.stringify(k.olaylar)).not.toMatch(/Ornek|Mükerrer/);
  });

  it('aynı alacağa ikinci kart öncekini geçersiz yapar; uçuştaki kart varken açılmaz', () => {
    const ilk = servis.islemAc(SIL).oneriId;
    const ikinci = servis.islemAc(SIL).oneriId;
    expect(k.servis.satir(ilk)?.durum).toBe('gecersiz');
    db.run("UPDATE musteri_oneri SET durum = 'uygulaniyor', bekleyen_makbuz = 1 WHERE id = ?", ikinci);
    expect(kod(() => servis.islemAc(SIL))).toBe('makbuz_bekliyor');
  });

  it.each([
    ['ödenmiş', { durum: 'odendi' }],
    ['faturalı', { fatura: '77777777-7777-4777-8777-777777777777' }],
    ['teklif taksidi', { teklif: T1 }],
  ])('%s alacak reddedilir', (_ad, ek) => {
    odemeEkle(O2, ek);
    expect(kod(() => servis.islemAc({ ...SIL, odemeId: O2 }))).toBe('girdi_gecersiz');
    expect(k.servis.liste().kartlar).toEqual([]);
  });

  it('parçalara bölünmüş alacak silinemez, parçanın kendisi silinebilir', () => {
    odemeEkle(O2, { bolunen: O1 });
    expect(kod(() => servis.islemAc(SIL))).toBe('girdi_gecersiz');
    expect(kod(() => servis.islemAc({ ...SIL, odemeId: O2 }))).toBe('basarili');
  });

  it('bakım alacağı yalnız hizmet pasifken silinir', () => {
    odemeEkle(O2, { tur: 'bakim' });
    const bakim = { ...SIL, odemeId: O2 };
    expect(kod(() => servis.islemAc(bakim))).toBe('girdi_gecersiz');
    db.run('UPDATE hizmet_yansima SET aktif = 0 WHERE id = ?', H1);
    expect(kod(() => servis.islemAc(bakim))).toBe('basarili');
  });

  it('yansımada olmayan, revizyonsuz ve arşivli müşterinin alacağı reddedilir', () => {
    expect(kod(() => servis.islemAc({ ...SIL, odemeId: O2 }))).toBe('girdi_gecersiz');
    db.run('UPDATE odeme_yansima SET revizyon = NULL WHERE id = ?', O1);
    expect(kod(() => islemPlaniKur(db, { tur: 'odeme_silme', eylem: 'showcase_odeme_silme', odemeId: O1, sebep: 'abc' }, 'onizleme')))
      .toBe('onizleme_bayat');
    db.run('UPDATE odeme_yansima SET revizyon = 2 WHERE id = ?', O1);
    db.run('UPDATE musteri_yansima SET arsiv_at = 1 WHERE id = ?', M1);
    expect(kod(() => servis.islemAc(SIL))).toBe('girdi_gecersiz');
  });

  it('plan: gövde revizyon ve sebep, onay satırları', () => {
    const plan = islemPlaniKur(db, { tur: 'odeme_silme', eylem: 'showcase_odeme_silme', odemeId: O1, sebep: 'Mükerrer alacak' }, 'onizleme');
    expect(plan).toMatchObject({ tur: 'odeme_sil', odemeId: O1, musteriId: M1, hizmetId: H1,
      govde: { expected_revision: 2, reason: 'Mükerrer alacak' } });
    expect(plan.alanlar.map((a) => a.alan)).toEqual(['odeme_sil', 'sebep']);
    expect(plan.alanlar[0]?.onceki).toContain('vade 2027-03-01');
  });
});

describe('teklif düzeltme kartı', () => {
  it('kart açılır; gövde yalnız yansımadan farklı alanları taşır, kabul notu eklenir', () => {
    db.run("UPDATE musteri_yansima SET durum = 'teklif' WHERE id = ?", M1);
    const { oneriId } = servis.islemAc(params({ ...TEKLIF, set: { ...TEKLIF.set, paraBirimi: 'TRY' } }));
    expect(k.servis.satir(oneriId)).toMatchObject({ dedupe_key: `eksik-islem:t:${T1}:${AN.toString(36)}`, musteri_id: M1, hizmet_id: null });
    const plan = islemPlaniKur(db, { ...TEKLIF, eylem: 'showcase_teklif_duzeltme' }, 'onizleme');
    expect(plan).toMatchObject({ tur: 'teklif_guncelle', teklifId: T1,
      govde: { expected_revision: 3, set: { total_minor: 6_500_000, valid_until: '2026-12-31', status: 'kabul' } } });
    expect(plan.alanlar.map((a) => a.alan)).toEqual(['teklif', 'teklif_toplam', 'teklif_gecerlilik', 'teklif_durum', 'musteri_aktif_notu']);
  });

  it('değişiklik yoksa ve fiyat kararlı teklifte para birimi değişince reddedilir', () => {
    expect(kod(() => servis.islemAc(params({ tur: 'teklif_duzeltme', teklifId: T1, set: { paraBirimi: 'TRY', gecerlilik: null } }))))
      .toBe('girdi_gecersiz');
    db.run("UPDATE teklif_yansima SET fiyat_ref = 'fk-0123456789abcdef0123456789abcdef' WHERE id = ?", T1);
    expect(kod(() => servis.islemAc(params({ tur: 'teklif_duzeltme', teklifId: T1, set: { paraBirimi: 'USD' } })))).toBe('girdi_gecersiz');
    expect(kod(() => servis.islemAc(TEKLIF))).toBe('basarili');
  });

  it('taksitli teklifin bedeli değişmez ve kabulden çıkmaz; geçerlilik değişebilir', () => {
    db.run("UPDATE teklif_yansima SET durum = 'kabul' WHERE id = ?", T1);
    odemeEkle(O2, { teklif: T1 });
    for (const set of [{ toplamKurus: 1 }, { paraBirimi: 'USD' }, { durum: 'red' }]) {
      expect(kod(() => servis.islemAc(params({ tur: 'teklif_duzeltme', teklifId: T1, set })))).toBe('girdi_gecersiz');
    }
    expect(kod(() => servis.islemAc(params({ tur: 'teklif_duzeltme', teklifId: T1, set: { gecerlilik: '2027-01-31' } })))).toBe('basarili');
  });

  it('başka müşterinin teklifi müşteri bağıyla açılır; yansımada olmayan teklif reddedilir', () => {
    musteriEkle(db, M2);
    db.run('UPDATE teklif_yansima SET musteri_id = ? WHERE id = ?', M2, T1);
    expect(k.servis.satir(servis.islemAc(TEKLIF).oneriId)?.musteri_id).toBe(M2);
    expect(kod(() => servis.islemAc({ ...TEKLIF, teklifId: O2 }))).toBe('girdi_gecersiz');
  });
});

describe('açılış anlığı', () => {
  const kartVerisi = (id: number) => {
    const v = k.servis.kart(id).veri;
    if (v.tur !== 'odeme_silme' && v.tur !== 'teklif_duzeltme') throw new Error('işlem kartı değil');
    return v;
  };

  it('alacak kartı revizyon ve açıklamayı saklar; revizyon değişince önizleme bayat', () => {
    const v = kartVerisi(servis.islemAc(SIL).oneriId);
    expect(v).toMatchObject({ acilis: { revizyon: 2, aciklama: 'Yenileme' } });
    expect(kod(() => islemPlaniKur(db, v, 'onizleme'))).toBe('basarili');
    db.run('UPDATE odeme_yansima SET revizyon = 5 WHERE id = ?', O1);
    expect(kod(() => islemPlaniKur(db, v, 'onizleme'))).toBe('onizleme_bayat');
  });

  it('teklif kartı açılış durumunu saklar; durum, toplam ya da revizyon değişince önizleme bayat', () => {
    const v = kartVerisi(servis.islemAc(TEKLIF).oneriId);
    expect(v).toMatchObject({
      acilis: { revizyon: 3, baslik: 'Site', durum: 'gonderildi', toplamKurus: null, paraBirimi: 'TRY', gecerlilik: null },
    });
    expect(kod(() => islemPlaniKur(db, v, 'onizleme'))).toBe('basarili');
    for (const [sql, geri] of [
      ["UPDATE teklif_yansima SET durum = 'red' WHERE id = ?", "UPDATE teklif_yansima SET durum = 'gonderildi' WHERE id = ?"],
      ['UPDATE teklif_yansima SET toplam_kurus = 100 WHERE id = ?', 'UPDATE teklif_yansima SET toplam_kurus = NULL WHERE id = ?'],
      ['UPDATE teklif_yansima SET revizyon = 4 WHERE id = ?', 'UPDATE teklif_yansima SET revizyon = 3 WHERE id = ?'],
    ] as const) {
      db.run(sql, T1);
      expect(kod(() => islemPlaniKur(db, v, 'onizleme')), sql).toBe('onizleme_bayat');
      db.run(geri, T1);
    }
  });

  it('anlıksız eski kart önizlenmeye devam eder', () => {
    db.run('UPDATE odeme_yansima SET revizyon = 5 WHERE id = ?', O1);
    expect(kod(() => islemPlaniKur(db, { tur: 'odeme_silme', eylem: 'showcase_odeme_silme', odemeId: O1, sebep: 'abc' }, 'onizleme')))
      .toBe('basarili');
  });
});

describe('işlem kartı RPC', () => {
  it('geçersiz girdi `gecersiz_istek`, kayıt modunda `kayit_modu`, sonuç yalnız kimlik', () => {
    const metotlar = new Map<string, Isleyici>();
    const sunucu = { kayitModu: { acik: false }, metotKaydet: (ad: string, i: Isleyici) => { metotlar.set(ad, i); } };
    eksikIslemMetoduKaydet(sunucu, servis);
    const cagir = metotlar.get('musteri.eksikIslemAc');
    if (cagir === undefined) throw new Error('metot kayıtlı değil');
    const baglam = {} as IstekBaglami;
    expect(kod(() => cagir({ tur: 'odeme_silme', odemeId: O1, sebep: 'x' }, baglam))).toBe('gecersiz_istek');
    expect(kod(() => cagir({ tur: 'teklif_duzeltme', teklifId: T1, set: {} }, baglam))).toBe('gecersiz_istek');
    sunucu.kayitModu.acik = true;
    expect(kod(() => cagir(SIL, baglam))).toBe('kayit_modu');
    sunucu.kayitModu.acik = false;
    expect(Object.keys(cagir(SIL, baglam) as object)).toEqual(['oneriId']);
  });
});
