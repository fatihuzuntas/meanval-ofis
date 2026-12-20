import type { Metod } from '@ofis/contracts';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import type { Db } from '../../src/db.js';
import { IpcHatasi, IpcSunucusu } from '../../src/ipc/sunucu.js';
import type { IstekBaglami, MetotSecenekleri } from '../../src/ipc/tipler.js';
import { musteriMetotlariKaydet } from '../../src/musteri/rpc.js';
import { dbKur, servisKur } from './ortak.js';

const baglam: IstekBaglami = {
  rol: 'ui', baglantiNo: 1, runId: null, olayGonder: () => 'gonderildi', kapaninca: () => undefined,
  yanittanSonra: () => undefined, cerceveGonder: () => true,
};
const MUSTERI = '11111111-1111-4111-8111-111111111111';
let db: Db;
beforeEach(() => { db = dbKur(); });
afterEach(() => { db.kapat(); });

function kur(mod = new KayitModu()) {
  const sunucu = new IpcSunucusu({ soketYolu: join(tmpdir(), 'musteri-yok.sock'), kayitModu: mod, hostVersion: '1' });
  const kayit = vi.spyOn(sunucu, 'metotKaydet');
  const k = servisKur(db);
  musteriMetotlariKaydet(sunucu, k.servis);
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

describe('müşteri RPC', () => {
  it('dört metodu yalnız ui rolüyle ve sonuç sözleşmesiyle kaydeder', () => {
    const { kayit } = kur();
    expect(kayit.mock.calls.map(([ad, , s]) => [ad, s?.roller, s?.sonuc?.adIcermez])).toEqual([
      ['musteri.liste', ['ui'], false], ['musteri.detay', ['ui'], false], ['musteri.esitle', ['ui'], true],
      ['musteri.finansDokumu', ['ui'], false],
    ]);
  });

  it('eşitle → liste → detay; musteri_yok ve strict params', async () => {
    const { cagir } = kur();
    expect(await cagir('musteri.esitle', {})).toMatchObject({ durum: 'guncel', nesil: 1, degisti: true });
    expect(await cagir('musteri.liste', undefined)).toMatchObject({ gizli: false, musteriler: [{ id: MUSTERI }] });
    expect(await cagir('musteri.detay', { musteriId: MUSTERI })).toMatchObject({ gizli: false, musteri: { id: MUSTERI } });
    expect(await hataKodu(cagir('musteri.detay', { musteriId: '99999999-9999-4999-8999-999999999999' }))).toBe('musteri_yok');
    expect(await hataKodu(cagir('musteri.detay', { musteriId: 'yok' }))).toBe('gecersiz_istek');
    expect(await hataKodu(cagir('musteri.liste', { kapsam: 'hepsi' }))).toBe('gecersiz_istek');
    expect(await hataKodu(cagir('musteri.liste', { ek: 1 }))).toBe('gecersiz_istek');
    expect(await hataKodu(cagir('musteri.esitle', { zorla: true }))).toBe('gecersiz_istek');
    expect(await cagir('musteri.finansDokumu', {})).toMatchObject({ gizli: false, alacaklar: [{ musteriId: MUSTERI }] });
    expect(await hataKodu(cagir('musteri.finansDokumu', { ek: 1 }))).toBe('gecersiz_istek');
  });

  it('kayıt modunda liste, detay ve finans dökümü gizli ve boş; bilinmeyen kimlik aynı gövdeyi alır', async () => {
    const mod = new KayitModu();
    const { cagir } = kur(mod);
    await cagir('musteri.esitle', {});
    mod.ayarla(true);
    const liste = await cagir('musteri.liste', { kapsam: 'tumu' });
    expect(liste).toMatchObject({ gizli: true, musteriler: [] });
    const detay = await cagir('musteri.detay', { musteriId: MUSTERI });
    expect(detay).toEqual(await cagir('musteri.detay', { musteriId: '99999999-9999-4999-8999-999999999999' }));
    const dokum = await cagir('musteri.finansDokumu', {});
    expect(dokum).toMatchObject({ gizli: true, nesil: 0, alacaklar: [], yenilemeler: [], tahsilatlar: [] });
    expect(JSON.stringify([liste, detay, dokum])).not.toMatch(/Ornek|Marka|1500050/);
    expect(JSON.stringify(await cagir('musteri.esitle', {}))).not.toMatch(/Ornek|Marka/);
  });
});
