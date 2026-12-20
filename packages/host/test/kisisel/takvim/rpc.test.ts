import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { TakvimListeSonucuSemasi, YanitSemasi } from '@ofis/contracts';
import { KayitModu } from '../../../src/cikis/kayitModu.js';
import { IpcSunucusu } from '../../../src/ipc/sunucu.js';
import { takvimMetotlariKaydet } from '../../../src/kisisel/takvim/rpc.js';
import { takvimServisiKur, type TakvimServisi } from '../../../src/kisisel/takvim/servis.js';
import { Istemci } from '../../yardimci/istemci.js';
import { kasaErisimiKur, SahteEventKit } from './kurulum.js';

const TOKEN = 'b'.repeat(64);
let dizin: string;
let sunucu: IpcSunucusu;
let kasa: ReturnType<typeof kasaErisimiKur>;
let servis: TakvimServisi;
let istemci: Istemci;
let sayac = 0;

async function cagir(method: string, params: unknown = {}) {
  const id = `i${++sayac}`;
  istemci.gonder({ v: 1, id, method, params });
  return YanitSemasi.parse(await istemci.bul(s => typeof s === 'object' && s !== null && 'id' in s && s.id === id));
}

beforeEach(async () => {
  dizin = mkdtempSync(join(tmpdir(), 'tr-'));
  const ek = new SahteEventKit();
  ek.olaylar = [{
    takvimId: 'ek-is', id: 'x', baslik: 'GIZLI-BASLIK', tumGun: false, iptal: false,
    baslangic: new Date(Date.now() + 3_600_000).toISOString(), bitis: new Date(Date.now() + 7_200_000).toISOString(),
  }];
  kasa = kasaErisimiKur(join(dizin, 'k.db'));
  servis = takvimServisiKur({ kasa: () => kasa, ayar: () => ({ etkin: true }), eventKit: ek.calistir, macAcikMi: () => true });
  sunucu = new IpcSunucusu({ soketYolu: join(dizin, 'h.sock'), token: TOKEN, hostVersion: '1', kayitModu: new KayitModu({ takmaAdlar: () => ({}) }) });
  takvimMetotlariKaydet(sunucu, servis);
  await sunucu.dinle();
  istemci = await Istemci.ac(join(dizin, 'h.sock'));
  istemci.gonder({ protocolVersion: 1, token: TOKEN, rol: 'ui' });
  await istemci.bekle(1);
});

afterEach(async () => {
  istemci.soket.destroy();
  await sunucu.kapat();
  kasa.db.kapat();
  rmSync(dizin, { recursive: true, force: true });
});

it('liste sınıflı başlık taşır; kayıt modunda başlık renderer’a gitmez', async () => {
  const yenile = await cagir('takvim.yenile');
  expect(yenile).toMatchObject({ ok: true });
  const acik = await cagir('takvim.liste', {});
  if (!acik.ok) throw new Error(acik.hata.mesaj);
  const sonuc = TakvimListeSonucuSemasi.parse(acik.result);
  expect(sonuc.olaylar[0]?.baslik).toEqual({ sinif: 'ozel', deger: 'GIZLI-BASLIK' });

  sunucu.kayitModu.ayarla(true);
  const gizli = await cagir('takvim.liste', {});
  expect(gizli.ok).toBe(true);
  expect(JSON.stringify(gizli)).not.toContain('GIZLI-BASLIK');
});

it('sağlık + başlık şemada reddedilir; kayıt modunda ayar ve Google bağlantısı kapalı', async () => {
  await cagir('takvim.yenile');
  const id = servis.liste().kaynaklar[0]?.id;
  const red = await cagir('takvim.kaynakAyarla', { id, sinif: 'saglik', telegramGorunumu: 'baslik', mantiksalId: null });
  expect(red).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  const tamam = await cagir('takvim.kaynakAyarla', { id, sinif: 'saglik', telegramGorunumu: 'sayi', mantiksalId: 'doktor' });
  expect(tamam).toMatchObject({ ok: true, result: { id, sinif: 'saglik' } });

  const istemcisiz = await cagir('google.baglan', {});
  expect(istemcisiz).toMatchObject({ ok: false, hata: { kod: 'google_istemci_yok' } });
  sunucu.kayitModu.ayarla(true);
  expect(await cagir('google.baglan', {})).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
  expect(await cagir('takvim.kaynakAyarla', { id, sinif: 'ozel', telegramGorunumu: 'saat', mantiksalId: null }))
    .toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
});

it('servis yoksa (modül kapalı) takvim_kapali döner', async () => {
  const yeni = new IpcSunucusu({ soketYolu: join(dizin, 'h2.sock'), token: TOKEN, hostVersion: '1' });
  takvimMetotlariKaydet(yeni, null);
  await yeni.dinle();
  const i = await Istemci.ac(join(dizin, 'h2.sock'));
  i.gonder({ protocolVersion: 1, token: TOKEN, rol: 'ui' });
  await i.bekle(1);
  i.gonder({ v: 1, id: 'k', method: 'takvim.liste', params: {} });
  const y = YanitSemasi.parse((await i.bekle(2))[1]);
  expect(y).toMatchObject({ ok: false, hata: { kod: 'takvim_kapali' } });
  i.soket.destroy();
  await yeni.kapat();
});
