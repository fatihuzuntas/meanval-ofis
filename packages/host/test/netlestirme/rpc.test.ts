import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Metod } from '@ofis/contracts';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcHatasi, IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami, MetotSecenekleri } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { BagDepo } from '../../src/musteri/bagDepo.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { netlestirmeMetotlariKaydet } from '../../src/netlestirme/rpc.js';
import { NetlestirmeServisi } from '../../src/netlestirme/servis.js';
import { NetlestirmeYazici } from '../../src/netlestirme/yazim.js';

const AN = Date.parse('2026-11-25T09:00:00.000Z');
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

function kur(mod = new KayitModu()) {
  const sunucu = new IpcSunucusu({ soketYolu: join(tmpdir(), 'netlestirme-yok.sock'), kayitModu: mod, hostVersion: '1' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  const musteriDepo = new MusteriDepo(db);
  const bagDepo = new BagDepo(db);
  const changeset = vi.fn();
  const servis = new NetlestirmeServisi({
    db, musteriDepo, bagDepo, saat: () => AN,
    kaynaklar: {
      repolar: () => [{ normalizedFullName: 'acme/web', owner: 'acme', roles: ['owner'], localPath: null }],
      coolify: () => ({ ipler: new Set(), uygulamalar: [] }),
      kesif: () => [], klasorler: () => [], etkin: () => null, kasaFqdnleri: () => [],
    },
  });
  const yazici = new NetlestirmeYazici({
    db, depo: servis.depo, musteriDepo, defter: { hedef: () => 'https://s.test', changeset },
    configOzeti: () => 'ozet', kartGorunumu: (k) => servis.kartDetay(k), esitle: () => undefined,
    olay: () => undefined, saat: () => AN,
  });
  netlestirmeMetotlariKaydet(sunucu, servis, yazici);
  const cagir = async (method: Metod, params: unknown): Promise<unknown> => {
    const c = kayit.mock.calls.find(([ad]) => ad === method);
    const secenek: MetotSecenekleri | undefined = c?.[2];
    if (!c || !secenek?.sonuc) throw new Error('RPC kayıtlı değil');
    return secenek.sonuc.sema.parse(await c[1](params, baglam));
  };
  return { cagir, kayit, changeset };
}

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof IpcHatasi) return e.kod;
    throw e;
  }
  throw new Error('hata beklendi');
}

describe('netleştirme RPC', () => {
  it('11 metodu yalnız ui rolüyle ve adIcermez: false sözleşmesiyle kaydeder', () => {
    const { kayit } = kur();
    expect(kayit.mock.calls.map(([ad, , s]) => [ad, s?.roller, s?.sonuc?.adIcermez])).toEqual([
      ['netlestirme.kuyruk', ['ui'], false],
      ['netlestirme.yenile', ['ui'], false],
      ['netlestirme.kart', ['ui'], false],
      ['netlestirme.taslakKaydet', ['ui'], false],
      ['netlestirme.ertele', ['ui'], false],
      ['netlestirme.topluEle', ['ui'], false],
      ['netlestirme.geriAl', ['ui'], false],
      ['netlestirme.onizle', ['ui'], false],
      ['netlestirme.onayReddet', ['ui'], false],
      ['netlestirme.yaz', ['ui'], false],
      ['netlestirme.makbuzAl', ['ui'], false],
    ]);
  });

  it('yenile, kuyruk, kart, ertele, topluEle ve geriAl akışı çalışır; geçersiz params reddedilir', async () => {
    const { cagir } = kur();
    expect(await cagir('netlestirme.yenile', {})).toMatchObject({ yeniAdayAdedi: 1, sayilar: { acik: 1 } });
    expect(await cagir('netlestirme.kuyruk', {})).toMatchObject({ gizli: false, ogeler: [{ kume: 'repo:acme/web' }] });
    expect(await cagir('netlestirme.kart', { kume: 'repo:acme/web' })).toMatchObject({ gizli: false, kart: { revizyon: 1 } });
    expect(await cagir('netlestirme.ertele', { kume: 'repo:acme/web' })).toEqual({ kume: 'repo:acme/web', durum: 'ertelendi' });
    expect(await cagir('netlestirme.topluEle', { kumeler: ['repo:acme/web'], neden: 'deneme' })).toEqual({
      elenenKumeler: ['repo:acme/web'], elenenAdayAdedi: 1,
    });
    expect(await cagir('netlestirme.geriAl', { kumeler: ['repo:acme/web'] })).toEqual({
      acilanKumeler: ['repo:acme/web'], acilanAdayAdedi: 1,
    });
    expect(await hataKodu(cagir('netlestirme.kuyruk', { kapsam: 'hepsi' }))).toBe('gecersiz_istek');
    expect(await hataKodu(cagir('netlestirme.kart', { kume: 'repo:yok/yok' }))).toBe('aday_yok');
  });

  it('kayıt modunda listeler gizli, bütün yazımlar kayit_modu; Showcase çağrısı yok', async () => {
    const mod = new KayitModu();
    const { cagir, changeset } = kur(mod);
    await cagir('netlestirme.yenile', {});
    mod.ayarla(true);

    expect(await cagir('netlestirme.kuyruk', { kapsam: 'acik' })).toEqual({
      gizli: true, kapsam: 'acik', sayilar: { acik: 0, ertelenen: 0, elenen: 0, yazildi: 0 }, ogeler: [],
    });
    expect(await cagir('netlestirme.kart', { kume: 'repo:acme/web' })).toEqual({ gizli: true, kart: null });

    const taslak = { kimin: null, iliski: null, isDurumu: 'bilmiyorum', varliklar: [], baglar: [], sonraSor: [], not: '' };
    const id = '11111111-1111-4111-8111-111111111111';
    for (const [m, p] of [
      ['netlestirme.yenile', {}],
      ['netlestirme.taslakKaydet', { kume: 'repo:acme/web', revizyon: 1, taslak }],
      ['netlestirme.ertele', { kume: 'repo:acme/web' }],
      ['netlestirme.topluEle', { kumeler: ['repo:acme/web'], neden: 'deneme' }],
      ['netlestirme.geriAl', { kumeler: ['repo:acme/web'] }],
      ['netlestirme.onizle', { kume: 'repo:acme/web', revizyon: 1 }],
      ['netlestirme.onayReddet', { kume: 'repo:acme/web', onayId: id }],
      ['netlestirme.yaz', { kume: 'repo:acme/web', onayId: id, hash: 'A'.repeat(43), revizyon: 1 }],
      ['netlestirme.makbuzAl', { kume: 'repo:acme/web' }],
    ] as const) {
      expect(await hataKodu(cagir(m, p)), m).toBe('kayit_modu');
    }
    expect(changeset).not.toHaveBeenCalled();
  });
});
