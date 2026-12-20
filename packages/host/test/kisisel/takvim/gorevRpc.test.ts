// takvim.gorevEkle/gorevGuncelle/gorevSil RPC'leri: şema reddi, kayıt modu, hata kodları ve yalnız-kimlik sonucu.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { YanitSemasi } from '@ofis/contracts';
import { KayitModu } from '../../../src/cikis/kayitModu.js';
import { IpcSunucusu } from '../../../src/ipc/sunucu.js';
import { takvimMetotlariKaydet } from '../../../src/kisisel/takvim/rpc.js';
import { takvimServisiKur, type TakvimServisi } from '../../../src/kisisel/takvim/servis.js';
import { Istemci } from '../../yardimci/istemci.js';
import { googleKur, kasaErisimiKur, SahteEventKit, tarayiciDonusu, type GoogleKurulumu } from './kurulum.js';

const TOKEN = 'c'.repeat(64);
let dizin: string;
let sunucu: IpcSunucusu;
let kasa: ReturnType<typeof kasaErisimiKur>;
let g: GoogleKurulumu;
let servis: TakvimServisi;
let istemci: Istemci;
let sayac = 0;

async function cagir(method: string, params: unknown = {}) {
  const id = `g${++sayac}`;
  istemci.gonder({ v: 1, id, method, params });
  return YanitSemasi.parse(await istemci.bul(s => typeof s === 'object' && s !== null && 'id' in s && s.id === id));
}

beforeEach(async () => {
  dizin = mkdtempSync(join(tmpdir(), 'tgr-'));
  g = await googleKur();
  g.sahte.gorevler = [{ id: 't1', title: 'GIZLI-GOREV', status: 'needsAction' }];
  kasa = kasaErisimiKur(join(dizin, 'k.db'));
  servis = takvimServisiKur({
    kasa: () => kasa, ayar: () => ({ etkin: true }), eventKit: new SahteEventKit().calistir, macAcikMi: () => true,
    google: { oauth: g.oauth, api: g.api, sirlar: g.sirlar },
  });
  sunucu = new IpcSunucusu({ soketYolu: join(dizin, 'h.sock'), token: TOKEN, hostVersion: '1', kayitModu: new KayitModu({ takmaAdlar: () => ({}) }) });
  takvimMetotlariKaydet(sunucu, servis);
  await sunucu.dinle();
  istemci = await Istemci.ac(join(dizin, 'h.sock'));
  istemci.gonder({ protocolVersion: 1, token: TOKEN, rol: 'ui' });
  await istemci.bekle(1);
  const { url } = await servis.googleBaglan();
  await tarayiciDonusu(url);
  await vi.waitFor(() => expect(servis.liste().google.baglantilar).toHaveLength(1));
  await servis.yenile();
});

afterEach(async () => {
  istemci.soket.destroy();
  await sunucu.kapat();
  await servis.kapat();
  kasa.db.kapat();
  await g.sahte.kapat();
  rmSync(dizin, { recursive: true, force: true });
});

const kaynak = (tur: 'google' | 'eventkit') => servis.liste().kaynaklar.find(k => k.tur === tur && k.icerik === 'gorev')?.id ?? '';

it('ekle/güncelle/sil yalnız kimlik döndürür', async () => {
  const kaynakId = kaynak('google');
  const ekle = await cagir('takvim.gorevEkle', { kaynakId, baslik: 'Yeni iş', vadeGun: '2026-12-01' });
  if (!ekle.ok) throw new Error(ekle.hata.mesaj);
  expect(Object.keys(ekle.result as object).sort()).toEqual(['gorevId', 'kaynakId']);
  expect(await cagir('takvim.gorevGuncelle', { kaynakId, gorevId: 't1', tamamlandi: true }))
    .toMatchObject({ ok: true, result: { kaynakId, gorevId: 't1' } });
  const sil = await cagir('takvim.gorevSil', { kaynakId, gorevId: 't1' });
  expect(sil).toMatchObject({ ok: true, result: { kaynakId, gorevId: 't1', silindi: true } });
  expect(JSON.stringify(sil)).not.toContain('GIZLI-GOREV');
});

it('şema reddi: boş güncelleme, boş başlık, uzun not, fazla alan, uuid olmayan kaynak', async () => {
  const kaynakId = kaynak('google');
  for (const [metot, params] of [
    ['takvim.gorevGuncelle', { kaynakId, gorevId: 't1' }],
    ['takvim.gorevEkle', { kaynakId, baslik: '   ' }],
    ['takvim.gorevEkle', { kaynakId, baslik: 'x', not: 'n'.repeat(8193) }],
    ['takvim.gorevEkle', { kaynakId, baslik: 'x', fazla: 1 }],
    ['takvim.gorevSil', { kaynakId: 'kaynak', gorevId: 't1' }],
  ] as const) {
    expect(await cagir(metot, params)).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  }
});

it('kayıt modunda yazım kapalı; salt okunur kaynak ve eski jeton hata kodu verir', async () => {
  expect(await cagir('takvim.gorevEkle', { kaynakId: kaynak('eventkit'), baslik: 'x' }))
    .toMatchObject({ ok: false, hata: { kod: 'salt_okunur' } });
  g.sahte.yazmaYasak = true;
  expect(await cagir('takvim.gorevSil', { kaynakId: kaynak('google'), gorevId: 't1' }))
    .toMatchObject({ ok: false, hata: { kod: 'google_yazma_izni', mesaj: 'Görev yazmak için Google bağlantısını yenileyin' } });
  sunucu.kayitModu.ayarla(true);
  expect(await cagir('takvim.gorevGuncelle', { kaynakId: kaynak('google'), gorevId: 't1', tamamlandi: true }))
    .toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
});
