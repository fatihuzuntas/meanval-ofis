import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { KesitIstemcisi } from '../../src/musteri/istemci.js';
import { MUSTERI_YENILEME_MS, MusteriServisi } from '../../src/musteri/servis.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { anahtarlar, dbKur, fixtureOku, kesitTuret, sahteShowcase, type SahteYanit } from './ortak.js';

const BASLA = Date.parse('2026-11-25T09:00:00.000Z');
let db: Db;
let simdi: number;
beforeEach(() => { db = dbKur(); simdi = BASLA; });
afterEach(() => { vi.useRealTimers(); db.kapat(); });

function kur(sahte = sahteShowcase(), yazici?: OlayYazici) {
  const saat = () => simdi;
  const istemci = new KesitIstemcisi({ ag: sahte.ag, anahtarlar: anahtarlar(), saat });
  const servis = new MusteriServisi({ db, istemci, ...(yazici === undefined ? {} : { yayinci: yazici }), saat });
  return { servis, sahte };
}

function ertelenmis(): { yanit: () => Promise<SahteYanit>; coz: (y: SahteYanit) => void } {
  let coz: (y: SahteYanit) => void = () => undefined;
  const p = new Promise<SahteYanit>((c) => { coz = c; });
  return { yanit: () => p, coz: (y) => coz(y) };
}

describe('MusteriServisi', () => {
  it('eşitle → liste ve detay; olay yalnız sayı taşır', async () => {
    const yazici = new OlayYazici(db);
    const { servis } = kur(sahteShowcase(), yazici);
    expect(servis.liste()).toMatchObject({ durum: 'erisim_yok', nesil: 0, musteriler: [] });
    expect(await servis.esitle()).toMatchObject({ durum: 'guncel', nesil: 1, degisti: true, sonHata: null });
    const liste = servis.liste();
    expect(liste.musteriler.map((m) => m.ad)).toEqual(['Ornek Musteri']);
    expect(servis.liste({ kapsam: 'tumu' }).musteriler.map((m) => [m.ad, m.arsivli])).toEqual([['Ic Marka', true], ['Ornek Musteri', false]]);
    expect(liste.musteriler[0]).toMatchObject({
      iliski: 'dogrudan', hizmetAdedi: 2, sahiplikBelirsizAdedi: 0, gecikmisOdemeAdedi: 0,
      sonrakiYenileme: { hizmetId: '44444444-4444-4444-8444-444444444444', tur: 'bakim', bitisGun: '2027-01-15', kalanGun: 51, odeyen: 'biz' },
      acikAlacak: { TRY: { toplamKurus: 1500050, adet: 1 }, eksikTutarAdedi: 0 },
    });
    const detay = servis.detay({ musteriId: '11111111-1111-4111-8111-111111111111' });
    expect(detay.hizmetler.map((h) => [h.tur, h.odeyen, h.tutar])).toEqual([
      ['bakim', 'biz', { kurus: 1500050, paraBirimi: 'TRY' }], ['alan_adi', 'musteri', null],
    ]);
    expect(detay).toMatchObject({ odemeToplamAdedi: 1, teklifler: [{ baslik: 'Web sitesi', durum: 'kabul' }] });
    expect(() => servis.detay({ musteriId: '99999999-9999-4999-8999-999999999999' })).toThrow(expect.objectContaining({ kod: 'musteri_yok' }));
    expect(servis.odemeYonu('33333333-3333-4333-8333-333333333333')).toBe('musteri_oder');
    expect(servis.odemeYonu('44444444-4444-4444-8444-444444444444')).toBe('tahsil_et');
    expect(servis.odemeYonu('99999999-9999-4999-8999-999999999999')).toBeUndefined();
    yazici.flush();
    const olay = db.get<{ payload: string }>("SELECT payload FROM event WHERE type = 'musteri.guncellendi'");
    expect(JSON.parse(olay?.payload ?? '{}')).toMatchObject({ basarili: true, degisti: true, musteriAdedi: 2, hizmetAdedi: 2 });
    expect(olay?.payload).not.toMatch(/Ornek|Marka|1500050|Web sitesi/);
    yazici.kapat();
  });

  it('tek uçuş: eşzamanlı çağrılar aynı isteği paylaşır', async () => {
    const { servis, sahte } = kur();
    const e = ertelenmis();
    sahte.yanit(e.yanit);
    const a = servis.esitle();
    const b = servis.esitle();
    expect(servis.liste().esitleniyor).toBe(true);
    e.coz({ govde: fixtureOku() });
    expect(await a).toEqual(await b);
    expect(sahte.istekler).toHaveLength(1);
  });

  it('esitleTaze: süren çekim bitince yazımdan sonra başlayan yeni bir çekim yapar', async () => {
    const { servis, sahte } = kur();
    const e = ertelenmis();
    sahte.yanit(e.yanit);
    const eski = servis.esitle();
    const taze = servis.esitleTaze();
    e.coz({ govde: fixtureOku() });
    await eski;
    sahte.yanit({ govde: fixtureOku() });
    await taze;
    expect(sahte.istekler).toHaveLength(2);
    await servis.esitleTaze();
    expect(sahte.istekler).toHaveLength(3);
  });

  it('taze kesitte açılış çekimi atlanır; 60 dk sonra zamanlayıcı çeker', async () => {
    vi.useFakeTimers();
    const ilk = kur();
    await ilk.servis.esitle();
    simdi += 30 * 60_000;
    const { servis, sahte } = kur();
    await servis.baslat();
    expect(sahte.istekler).toHaveLength(0);
    expect(servis.calisiyor).toBe(true);
    sahte.yanit({ govde: kesitTuret(() => undefined, 'd'.repeat(64)) });
    simdi += MUSTERI_YENILEME_MS;
    await vi.advanceTimersByTimeAsync(MUSTERI_YENILEME_MS);
    expect(sahte.istekler).toHaveLength(1);
    expect(servis.liste().nesil).toBe(2);
    servis.durdur();
    expect(servis.calisiyor).toBe(false);
  });

  it('eski kesitte açılışta çeker', async () => {
    const ilk = kur();
    await ilk.servis.esitle();
    simdi += MUSTERI_YENILEME_MS + 1;
    const { servis, sahte } = kur();
    await servis.baslat();
    servis.durdur();
    expect(sahte.istekler).toHaveLength(1);
  });

  it('429: Retry-After bitene kadar ağ yok; veri ve nesil korunur, durum eski', async () => {
    const { servis, sahte } = kur();
    await servis.esitle();
    sahte.yanit({ durum: 429, govde: { code: 'rate_limited' }, basliklar: { 'retry-after': '120' } });
    expect(await servis.esitle()).toMatchObject({ durum: 'eski', nesil: 1, sonHata: { kod: 'hiz_siniri' } });
    simdi += 60_000;
    await servis.esitle();
    expect(sahte.istekler).toHaveLength(2);
    simdi += 61_000;
    sahte.yanit({ govde: fixtureOku() });
    expect(await servis.esitle()).toMatchObject({ durum: 'guncel', nesil: 1, degisti: false, sonHata: null });
    expect(sahte.istekler).toHaveLength(3);
  });

  it('hedef değişince süren isteğin sonucu yazılmaz', async () => {
    const { servis, sahte } = kur();
    const e = ertelenmis();
    sahte.yanit(e.yanit);
    const is = servis.esitle();
    servis.hedefDegisti();
    e.coz({ govde: fixtureOku() });
    expect(await is).toMatchObject({ nesil: 0, degisti: false });
    expect(servis.liste()).toMatchObject({ durum: 'erisim_yok', musteriler: [] });
  });

  it('yansıma başka hedeften kaldıysa durum eski', async () => {
    const { servis } = kur();
    await servis.esitle();
    db.run("UPDATE yansima_durumu SET hedef = 'https://eski.test'");
    expect(servis.liste()).toMatchObject({ durum: 'eski', nesil: 1 });
  });
});
