import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { kesifFarklari, kesifKartiGecerliMi, type EslesenHizmet, type KesifFarkiGirdisi } from '../../src/oneri/kesifFarki.js';
import { AN, anlik, dbKur, dns, H1, hizmetEkle, M1, musteriEkle, servisKur, sicil } from './ortak.js';

const ALAN = 'ornek.test';
const HIZMET: EslesenHizmet = { id: H1, musteriId: M1, donemBitis: '2027-03-01', revizyon: 2, odeyen: 'musteri', yansitma: 'yok' };
const ESKI = sicil('tamam', '2027-03-01T00:00:00Z', 'Kayit A');
const YENI = sicil('tamam', '2028-03-01T00:00:00Z', 'Kayit A');

function girdi(ek: Partial<KesifFarkiGirdisi> = {}): KesifFarkiGirdisi {
  return {
    alan: ALAN, fqdnler: [ALAN], onceki: anlik(ESKI, ESKI), yeni: anlik(YENI, YENI), hizmet: HIZMET,
    coolifyIpleri: new Set(['203.0.113.10']), mevcut: new Set(), ...ek,
  };
}
const turler = (g: KesifFarkiGirdisi): string[] => kesifFarklari(g).map((k) => (k.veri.tur === 'kesif_farki' ? k.veri.altTur : ''));

describe('keşif fark kuralları (saf)', () => {
  it('bitis_ileri: eşleşen v2 hizmette Showcase bitiş eylemi, hizmet yoksa bilgi', () => {
    const [k] = kesifFarklari(girdi());
    expect(k).toMatchObject({ dedupeKey: `kesif:bitis_ileri:${ALAN}:2028-03-01`, hizmetId: H1, musteriId: M1 });
    expect(k?.veri).toMatchObject({ altTur: 'bitis_ileri', eylem: 'showcase_bitis', oncekiGun: '2027-03-01', yeniGun: '2028-03-01', kaynak: 'rdap' });
    expect(kesifFarklari(girdi({ hizmet: null }))[0]?.veri).toMatchObject({ eylem: 'bilgi' });
    expect(kesifFarklari(girdi({ hizmet: { ...HIZMET, revizyon: null } }))[0]?.veri).toMatchObject({ eylem: 'bilgi' });
    expect(kesifFarklari(girdi({ hizmet: { ...HIZMET, odeyen: 'biz', yansitma: 'ayri' } }))[0]?.veri).toMatchObject({ eylem: 'bilgi' });
  });

  it('bitis_farkli: gözlem günü kayıttan farklı; bitis_ileri ile çiftlenmez', () => {
    const g = girdi({ onceki: anlik(YENI, YENI) });
    expect(kesifFarklari(g).map((k) => k.dedupeKey)).toEqual([`kesif:bitis_farkli:${H1}:2028-03-01:2027-03-01`]);
    expect(turler(girdi({ mevcut: new Set([`kesif:bitis_ileri:${ALAN}:2028-03-01`]), onceki: anlik(YENI, YENI) }))).toEqual([]);
  });

  it('kayit_sirketi_degisti, ns_degisti, a_bizden_cikti', () => {
    const g = girdi({
      onceki: anlik(YENI, YENI, [dns(ALAN, ['203.0.113.10'], ['ns1.a.test', 'ns2.a.test'])]),
      yeni: anlik(sicil('tamam', '2028-03-01T00:00:00Z', 'Kayit B'), sicil('tamam', '2028-03-01T00:00:00Z', 'Kayit B'),
        [dns(ALAN, ['198.51.100.7'], ['ns1.b.test'])]),
      hizmet: { ...HIZMET, donemBitis: '2028-03-01' },
    });
    expect(turler(g).sort()).toEqual(['a_bizden_cikti', 'kayit_sirketi_degisti', 'ns_degisti']);
  });

  it('alan_dustu: önceden doğrulanmış bitiş + art arda iki bulunamadi', () => {
    const bul = sicil('bulunamadi', null);
    const tek = girdi({ onceki: anlik(YENI, YENI), yeni: anlik(bul, YENI, [], ['bulunamadi', 'tamam']), hizmet: null });
    expect(turler(tek)).toEqual([]);
    const iki = girdi({ onceki: anlik(YENI, YENI), yeni: anlik(bul, YENI, [], ['bulunamadi', 'bulunamadi']), hizmet: null });
    expect(kesifFarklari(iki).map((k) => k.dedupeKey)).toEqual([`kesif:dustu:${ALAN}:2028-03-01`]);
  });

  it('hata gözlemi kart üretmez', () => {
    const hata = sicil('hata', null);
    expect(kesifFarklari(girdi({ yeni: anlik(hata, ESKI, [dns(ALAN, [], [], 'hata')]) }))).toEqual([]);
  });

  it('koşul kalkınca geçersiz; hata gözlemi koşulu düşürmez', () => {
    const [k] = kesifFarklari(girdi());
    if (k?.veri.tur !== 'kesif_farki') throw new Error('kart yok');
    expect(kesifKartiGecerliMi(k.veri, HIZMET, anlik(YENI, YENI))).toBe(true);
    expect(kesifKartiGecerliMi(k.veri, { ...HIZMET, donemBitis: '2028-03-01' }, anlik(YENI, YENI))).toBe(false);
    expect(kesifKartiGecerliMi(k.veri, HIZMET, anlik(sicil('hata', null), YENI))).toBe(true);
  });
});

describe('keşif fark kartları (servis)', () => {
  let db: Db;
  beforeEach(() => {
    db = dbKur();
    musteriEkle(db, M1);
    hizmetEkle(db, { id: H1, musteri: M1, tanimlayici: ALAN });
  });
  afterEach(() => { db.kapat(); });
  const aday = { alan: ALAN, fqdnler: [ALAN], kaynaklar: ['elle' as const], kurumIdler: [], kayitBitisGun: null };

  it('aynı gözlem ikinci kez kart açmaz; reddedilen geri gelmez; koşul kalkınca gecersiz', () => {
    const k = servisKur(db);
    k.servis.kesifGozlemi(aday, anlik(ESKI, ESKI), anlik(YENI, YENI));
    k.servis.kesifGozlemi(aday, anlik(ESKI, ESKI), anlik(YENI, YENI));
    const kartlar = k.servis.liste().kartlar;
    expect(kartlar.map((x) => x.veri.tur === 'kesif_farki' && x.veri.altTur)).toEqual(['bitis_ileri']);
    expect(k.olaylar).toHaveLength(1);
    expect(JSON.stringify(k.olaylar)).not.toContain(ALAN);
    const id = kartlar[0]?.id ?? 0;
    k.servis.reddet({ oneriId: id });
    k.servis.kesifGozlemi(aday, anlik(ESKI, ESKI), anlik(YENI, YENI));
    expect(k.servis.liste().kartlar).toEqual([]);
    expect(k.servis.liste({ kapsam: 'kapali' }).kartlar.map((x) => x.durum)).toEqual(['reddedildi']);

    db.run("UPDATE musteri_oneri SET durum = 'acik' WHERE id = ?", id);
    db.run("UPDATE hizmet_yansima SET donem_bitis = '2028-03-01' WHERE id = ?", H1);
    k.servis.kesifGozlemi(aday, anlik(YENI, YENI), anlik(YENI, YENI));
    expect(k.servis.liste({ kapsam: 'kapali' }).kartlar.map((x) => x.durum)).toEqual(['gecersiz']);
  });

  it('eşleşme: tanımlayıcı yoksa onaylı fqdn bağlı tek müşterinin tek alan adı hizmeti', () => {
    db.run('UPDATE hizmet_yansima SET tanimlayici = NULL');
    const k = servisKur(db);
    expect(k.servis.eslesenHizmet('ornek.com')).toBeNull();
    k.bag.ekle({ musteriId: M1, tur: 'fqdn', deger: 'www.ornek.com', durum: 'onayli', kaynak: 'elle' }, AN);
    expect(k.servis.eslesenHizmet('ornek.com')?.id).toBe(H1);
  });
});
