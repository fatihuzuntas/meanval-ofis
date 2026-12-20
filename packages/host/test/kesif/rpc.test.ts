import type { Metod } from '@ofis/contracts';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import type { Db } from '../../src/db.js';
import { IpcHatasi, IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami, MetotSecenekleri } from '../../src/ipc/tipler.js';
import { kesifMetotlariKaydet } from '../../src/kesif/rpc.js';
import { dbKur, rdapYaniti, servisKur, taramaBitir } from './ortak.js';

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};
let db: Db;
beforeEach(() => { db = dbKur(); });
afterEach(() => { db.kapat(); });

function kur(mod = new KayitModu()) {
  const sunucu = new IpcSunucusu({ soketYolu: join(tmpdir(), 'kesif-yok.sock'), kayitModu: mod, hostVersion: '1' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  const k = servisKur(db);
  kesifMetotlariKaydet(sunucu, k.servis);
  const cagir = async (method: Metod, params: unknown): Promise<unknown> => {
    const c = kayit.mock.calls.find(([ad]) => ad === method);
    const secenek: MetotSecenekleri | undefined = c?.[2];
    if (!c || !secenek?.sonuc) throw new Error('RPC kayıtlı değil');
    return secenek.sonuc.sema.parse(await c[1](params, baglam));
  };
  return { cagir, kayit, k };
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

describe('keşif RPC', () => {
  it('dört metodu yalnız ui rolüyle ve sonuç sözleşmesiyle kaydeder', () => {
    const { kayit } = kur();
    expect(kayit.mock.calls.map(([ad, , s]) => [ad, s?.roller, s?.sonuc?.adIcermez])).toEqual([
      ['kesif.liste', ['ui'], false], ['kesif.tara', ['ui'], true], ['kesif.alanEkle', ['ui'], false], ['kesif.alanSil', ['ui'], false],
    ]);
  });

  it('ekle → liste → sil; geçersiz parametre ve tipli hata', async () => {
    const { cagir, k } = kur();
    k.rdap.set('atlas.com', rdapYaniti('2026-12-18T10:00:00Z'));
    expect(await cagir('kesif.alanEkle', { alan: 'atlas.com' })).toEqual({ alan: 'atlas.com' });
    await taramaBitir(k.servis);
    expect(await cagir('kesif.liste', {})).toMatchObject({ gizli: false, alanlar: [{ alan: 'atlas.com', uyari: 'yaklasiyor' }] });
    expect(await hataKodu(cagir('kesif.alanEkle', { alan: 'atlas.com' }))).toBe('alan_var');
    expect(await hataKodu(cagir('kesif.alanEkle', { alan: 'gecersiz' }))).toBe('gecersiz_alan');
    expect(await hataKodu(cagir('kesif.alanSil', { alan: 'Buyuk.com' }))).toBe('gecersiz_istek');
    expect(await hataKodu(cagir('kesif.liste', { ek: 1 }))).toBe('gecersiz_istek');
    expect(await hataKodu(cagir('kesif.tara', { alan: 'yok.com' }))).toBe('alan_yok');
    expect(await cagir('kesif.alanSil', { alan: 'atlas.com' })).toEqual({ alan: 'atlas.com' });
  });

  it('kayıt modunda liste gizli ve boş, yazımlar reddedilir', async () => {
    const mod = new KayitModu();
    const { cagir, k } = kur(mod);
    k.servis.depo.elleEkle('atlas.com', 1);
    mod.ayarla(true);
    const liste = await cagir('kesif.liste', {});
    expect(liste).toMatchObject({ gizli: true, alanlar: [] });
    expect(JSON.stringify(liste)).not.toContain('atlas');
    expect(await hataKodu(cagir('kesif.alanEkle', { alan: 'yeni.com' }))).toBe('kayit_modu');
    expect(await hataKodu(cagir('kesif.alanSil', { alan: 'atlas.com' }))).toBe('kayit_modu');
    // Alan parametreli tarama üyelik sızdırmaz: izlenen ve bilinmeyen alan aynı sabit hatayı alır.
    expect(await hataKodu(cagir('kesif.tara', { alan: 'atlas.com' }))).toBe('kayit_modu');
    expect(await hataKodu(cagir('kesif.tara', { alan: 'yok.com' }))).toBe('kayit_modu');
    expect(k.urller).toEqual([]);
  });

  it('liste hesaplanırken kayıt modu açılırsa alan adları gitmez', async () => {
    const mod = new KayitModu();
    const { cagir, k } = kur(mod);
    k.servis.depo.elleEkle('atlas.com', 1);
    const gercek = k.servis.liste.bind(k.servis);
    vi.spyOn(k.servis, 'liste').mockImplementationOnce((p) => {
      const sonuc = gercek(p);
      mod.ayarla(true);
      return sonuc;
    });
    expect(await cagir('kesif.liste', {})).toMatchObject({ gizli: true, alanlar: [] });
  });
});
