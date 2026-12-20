import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EKSIK_HIZMET_AZAMI, EKSIK_TEKLIF_AZAMI, MusteriEksiklerSonucuSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { eksikOkumaKaydet } from '../../src/eksik/rpc.js';
import { EksikServisi } from '../../src/eksik/servis.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { MUSTERI_YANIT_BAYT_BUTCESI } from '../../src/musteri/butce.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';

const KESIT_AT = Date.parse('2026-11-25T09:00:00.000Z');
const MUSTERI = '11111111-1111-4111-8111-111111111111';
const HEDEF = 'https://showcase.test';
const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};

let db: Db;
beforeEach(() => {
  db = dbAc(':memory:');
  migrationUygula(db);
});
afterEach(() => { db.kapat(); });

function kesitOku(eski = false) {
  const dosya = eski ? 'kesit-ornek.json' : 'kesit-ornek-v2.json';
  const ham: unknown = JSON.parse(readFileSync(new URL(`../musteri/fixtures/${dosya}`, import.meta.url), 'utf8'));
  return ShowcaseKesitSemasi.parse(ham);
}

function kur() {
  const kayitModu = new KayitModu();
  const sunucu = new IpcSunucusu({ soketYolu: join(tmpdir(), 'eksik-yok.sock'), kayitModu, hostVersion: '1' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  const depo = new MusteriDepo(db);
  const simdi = vi.fn(() => KESIT_AT + 1_000);
  const kartlar = new Map<string, number>();
  const acikKartlar = vi.fn(() => kartlar);
  const servis = new EksikServisi({ depo, simdi, acikKartlar });
  eksikOkumaKaydet(sunucu, servis);

  function cagir(params?: unknown) {
    const satir = kayit.mock.calls.find(([ad]) => ad === 'musteri.eksikler');
    if (satir?.[2]?.sonuc === undefined) throw new Error('Eksikler RPC kaydı yok');
    return satir[2].sonuc.sema.parse(satir[1](params, baglam));
  }
  return { kayitModu, kayit, depo, simdi, kartlar, acikKartlar, cagir };
}

describe('musteri.eksikler RPC', () => {
  it('yalnız ui rolü, ad içeren sonuç sözleşmesi ve katı parametrelerle kaydolur', () => {
    const { cagir, kayit } = kur();
    expect(kayit.mock.calls).toEqual([['musteri.eksikler', expect.any(Function), {
      roller: ['ui'], sonuc: { sema: MusteriEksiklerSonucuSemasi, adIcermez: false },
    }]]);
    expect(() => cagir({ musteriId: MUSTERI })).toThrow(expect.objectContaining({ kod: 'gecersiz_istek' }));
    expect(() => cagir([])).toThrow(expect.objectContaining({ kod: 'gecersiz_istek' }));
    expect(cagir()).toEqual(cagir({}));
  });

  it('kayıt modu her çağrıda sabit boş gövde döner ve yansımayı okumaz', () => {
    const { kayitModu, depo, simdi, acikKartlar, kartlar, cagir } = kur();
    depo.kesitUygula(kesitOku(), HEDEF, KESIT_AT);
    kartlar.set(MUSTERI, 17);
    expect(cagir()).toMatchObject({ gizli: false, musteriler: [{ musteriId: MUSTERI, ad: 'Ornek Musteri', acikKartId: 17 }] });
    const durum = vi.spyOn(depo, 'durum');
    simdi.mockClear();
    acikKartlar.mockClear();
    kayitModu.ayarla(true);
    const gizli = { gizli: true, durum: 'erisim_yok', kesitAt: null, musteriler: [],
      sayilar: { musteri: 0, toplam: 0, yazilabilir: 0, saltOkunur: 0 } };
    expect(cagir()).toEqual(gizli);
    expect(cagir({})).toEqual(gizli);
    expect(durum).not.toHaveBeenCalled();
    expect(simdi).not.toHaveBeenCalled();
    expect(acikKartlar).not.toHaveBeenCalled();
    kayitModu.ayarla(false);
    expect(cagir()).toMatchObject({ gizli: false, musteriler: [{ acikKartId: 17 }] });
  });

  it('kesit ve bekleyen kart değiştikçe sonucu yeniden okur', () => {
    const { cagir, depo, kartlar } = kur();
    expect(cagir()).toMatchObject({ gizli: false, durum: 'erisim_yok', kesitAt: null, musteriler: [] });
    depo.kesitUygula(kesitOku(true), HEDEF, KESIT_AT);
    expect(cagir()).toMatchObject({ durum: 'guncel', kesitAt: KESIT_AT,
      musteriler: [{ yazilabilir: false, acikKartId: null, hizmetler: [{ yazilabilir: false, eksikler: ['saglayici', 'tanimlayici'] }] }] });

    const yeni = kesitOku();
    for (const teklif of yeni.proposals) teklif.valid_until = null;
    depo.kesitUygula(yeni, HEDEF, KESIT_AT + 1_000);
    kartlar.set(MUSTERI, 41);
    expect(cagir()).toMatchObject({ durum: 'guncel', kesitAt: KESIT_AT, musteriler: [{
      yazilabilir: true, acikKartId: 41, hizmetler: [{ yazilabilir: true, tanimlayici: 'ornek.test' }],
      teklifler: [{ baslik: 'Web sitesi', eksikler: ['teklif_gecerlilik'] }],
    }] });
    kartlar.clear();
    expect(cagir()).toMatchObject({ musteriler: [{ acikKartId: null }] });
  });

  it('son başarılı çekim eskidiyse veya eşitleme başarısızsa kesiti eski gösterir', () => {
    const { depo, simdi, cagir } = kur();
    depo.kesitUygula(kesitOku(), HEDEF, KESIT_AT);
    simdi.mockReturnValue(KESIT_AT + 2 * 60 * 60_000);
    expect(cagir()).toMatchObject({ durum: 'guncel' });
    simdi.mockReturnValue(KESIT_AT + 2 * 60 * 60_000 + 1);
    expect(cagir()).toMatchObject({ durum: 'eski', kesitAt: KESIT_AT, musteriler: [{ musteriId: MUSTERI }] });
    simdi.mockReturnValue(KESIT_AT + 1_000);
    depo.hataYaz('http_hatasi', simdi(), null);
    expect(cagir()).toMatchObject({ durum: 'eski', kesitAt: KESIT_AT, musteriler: [{ musteriId: MUSTERI }] });
  });

  it('tek müşteri bayt bütçesini aşınca iç listeleri kırpar ve toplamı korur', () => {
    const { depo, cagir } = kur();
    const k = kesitOku();
    const [hizmet] = k.services;
    const [teklif] = k.proposals;
    if (hizmet === undefined || hizmet.revision === null || teklif === undefined) throw new Error('Fixture satırı eksik');
    const kimlik = (on: string, i: number): string => `${on}0000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`;
    k.services = Array.from({ length: EKSIK_HIZMET_AZAMI }, (_, i) => ({
      ...hizmet, id: kimlik('a', i), label: '\u0001'.repeat(300), identifier: '\u0001'.repeat(253),
      provider: '\u0001'.repeat(200), period_start: null,
    }));
    k.proposals = Array.from({ length: EKSIK_TEKLIF_AZAMI }, (_, i) => ({
      ...teklif, id: kimlik('b', i), title: '\u0001'.repeat(300), valid_until: null,
    }));
    k.payments = [];
    depo.kesitUygula(k, HEDEF, KESIT_AT);
    const sonuc = MusteriEksiklerSonucuSemasi.parse(cagir());
    expect(sonuc.kirpildi).toBe(true);
    expect(sonuc.musteriler).toHaveLength(1);
    const [musteri] = sonuc.musteriler;
    expect(musteri?.hizmetler.length).toBeGreaterThan(0);
    expect(musteri?.hizmetler.length).toBeLessThan(EKSIK_HIZMET_AZAMI);
    expect(musteri?.teklifler.length).toBeGreaterThan(0);
    expect(Buffer.byteLength(JSON.stringify(sonuc), 'utf8')).toBeLessThanOrEqual(MUSTERI_YANIT_BAYT_BUTCESI);
    // Geçersiz tanımlayıcı (kontrol karakteri) her hizmete `tanimlayici` ekler.
    expect(sonuc.sayilar).toEqual({ musteri: 1, toplam: 500, yazilabilir: 400, saltOkunur: 100 });
  });
});
