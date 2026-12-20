import type { Metod } from '@ofis/contracts';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import type { Db } from '../../src/db.js';
import { IpcHatasi, IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami, MetotSecenekleri } from '../../src/ipc/tipler.js';
import { musteriBagiMetotlariKaydet } from '../../src/musteri/bagRpc.js';
import { MusteriBagServisi } from '../../src/musteri/bagServis.js';
import { oneriMetotlariKaydet } from '../../src/oneri/rpc.js';
import { OneriUygulayici } from '../../src/oneri/uygula.js';
import { AN, dbKur, M1, musteriEkle, servisKur } from './ortak.js';

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};
let db: Db;
beforeEach(() => { db = dbKur(); musteriEkle(db, M1); });
afterEach(() => { db.kapat(); });

function kur(mod = new KayitModu()) {
  const sunucu = new IpcSunucusu({ soketYolu: join(tmpdir(), 'oneri-yok.sock'), kayitModu: mod, hostVersion: '1' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  const k = servisKur(db);
  const bag = new MusteriBagServisi({ db, musteriVar: () => true, saat: () => AN });
  const defter = { hedef: () => 'https://s.test', bitis: vi.fn(), hizmetGuncelle: vi.fn() };
  const u = new OneriUygulayici({ db, servis: k.servis, defter, bag, esitle: () => undefined, saat: () => AN,
    yansimaHedefi: () => defter.hedef(), configOzeti: (h) => h });
  musteriBagiMetotlariKaydet(sunucu, bag);
  oneriMetotlariKaydet(sunucu, k.servis, u);
  const cagir = async (method: Metod, params: unknown): Promise<unknown> => {
    const c = kayit.mock.calls.find(([ad]) => ad === method);
    const secenek: MetotSecenekleri | undefined = c?.[2];
    if (!c || !secenek?.sonuc) throw new Error('RPC kayıtlı değil');
    return secenek.sonuc.sema.parse(await c[1](params, baglam));
  };
  return { cagir, kayit, k, defter };
}

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (hata) {
    if (hata instanceof IpcHatasi) return hata.kod;
    throw hata;
  }
  throw new Error('hata beklendi');
}

describe('Onay kutusu ve bağ RPC', () => {
  it('dokuz metodu yalnız ui rolüyle, ad içerir sözleşmesiyle kaydeder', () => {
    const { kayit } = kur();
    expect(kayit.mock.calls.map(([ad, , s]) => [ad, s?.roller, s?.sonuc?.adIcermez])).toEqual([
      ['musteri.baglar', ['ui'], false], ['musteri.bagEkle', ['ui'], false], ['musteri.bagKarar', ['ui'], false],
      ['musteri.bagSil', ['ui'], false], ['oneri.liste', ['ui'], false], ['oneri.onizle', ['ui'], false],
      ['oneri.uygula', ['ui'], false], ['oneri.reddet', ['ui'], false], ['oneri.makbuzAl', ['ui'], false],
    ]);
  });

  it('bağ ekler, listeler; geçersiz parametre reddedilir', async () => {
    const { cagir } = kur();
    await cagir('musteri.bagEkle', { musteriId: M1, tur: 'repo', deger: 'https://github.com/A/B' });
    expect(await cagir('musteri.baglar', { musteriId: M1 })).toMatchObject({ gizli: false, baglar: [{ deger: 'a/b' }] });
    expect(await hataKodu(cagir('musteri.bagEkle', { musteriId: M1, tur: 'repo', deger: 'https://github.com/A/B' }))).toBe('bag_var');
    expect(await hataKodu(cagir('oneri.liste', { kapsam: 'hepsi' }))).toBe('gecersiz_istek');
    expect(await hataKodu(cagir('oneri.onizle', { oneriId: 999 }))).toBe('oneri_yok');
  });

  it('kayıt modunda listeler gizli, yazımlar kayit_modu; Showcase çağrısı yok', async () => {
    const mod = new KayitModu();
    const { cagir, k, defter } = kur(mod);
    k.kasa.deger = [];
    await cagir('musteri.bagEkle', { musteriId: M1, tur: 'proje', deger: 'site' });
    mod.ayarla(true);
    expect(await cagir('musteri.baglar', { musteriId: M1 })).toEqual({ gizli: true, baglar: [] });
    expect(await cagir('oneri.liste', {})).toEqual({ gizli: true, kartlar: [], acikSayilari: { kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 0, yillik_ucret_ihlali: 0, yenileme_taslagi: 0, fiyat: 0, tahsilat: 0, fatura_taslagi: 0, fatura_kesim: 0, ek_is_fiyati: 0, katalog_guncelleme: 0, teklif_taksidi: 0, fatura_toplu_muaf: 0, site_fiyati: 0, kayit_duzeltme: 0, odeme_silme: 0, teklif_duzeltme: 0, proje_taksidi: 0, odeme_odendi: 0 } });
    for (const [m, p] of [
      ['musteri.bagEkle', { musteriId: M1, tur: 'proje', deger: 'x' }], ['musteri.bagSil', { bagId: 1 }],
      ['musteri.bagKarar', { bagId: 1, karar: 'red' }], ['oneri.onizle', { oneriId: 1 }], ['oneri.uygula', { oneriId: 1 }],
      ['oneri.reddet', { oneriId: 1 }], ['oneri.makbuzAl', { oneriId: 1 }],
    ] as const) {
      expect(await hataKodu(cagir(m, p)), m).toBe('kayit_modu');
    }
    expect(defter.bitis).not.toHaveBeenCalled();
  });
});
