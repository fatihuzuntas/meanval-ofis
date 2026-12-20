// 3. tur regresyonları (host girişi): eski sürüm canlı host'un token/pid'i, İş Kabul kaydı,
// onaylı yapılandırmadan kayıt modu sözlüğü.
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OlayCercevesiSemasi, OfisYamlSemasi, type Olay, type OlayCercevesi } from '@ofis/contracts';
import { IntakeOturumlari } from '../src/intake/oturum.js';
import { tokenOku } from '../src/ipc/token.js';
import { hostBaslat, type CalisanHost } from '../src/main.js';
import { BaskaHostCanliHatasi } from '../src/tekOrnek.js';
import { yollariBelirle } from '../src/yollar.js';
import { idIle, Istemci } from './yardimci/istemci.js';

let dizin: string;
const temizlik: (() => Promise<void> | void)[] = [];

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'om3-'));
});
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(dizin, { recursive: true, force: true });
});

async function hostAc(sec: Parameters<typeof hostBaslat>[0]): Promise<CalisanHost> {
  const host = await hostBaslat(sec);
  temizlik.push(() => host.kapat());
  return host;
}

async function baglan(host: CalisanHost): Promise<Istemci> {
  const i = await Istemci.ac(host.yollar.hostSock);
  temizlik.push(() => void i.soket.destroy());
  i.gonder({ protocolVersion: 1, token: await tokenOku(host.yollar.veri), rol: 'ui' });
  await i.bekle(1);
  return i;
}

const istek = (i: Istemci, id: string, method: string, params: unknown) => i.gonder({ v: 1, id, method, params });

describe('eski sürüm canlı host (bulgu main.ts:110)', () => {
  it('farklı kilit dosyalı canlı soket: token ve pid ezilmez/silinmez, 75 ile reddedilir', async () => {
    const veri = join(dizin, 'v');
    await mkdir(veri, { mode: 0o700 });
    const y = yollariBelirle({ veri });
    const eskiToken = `${'a'.repeat(64)}\n`;
    await writeFile(y.hostToken, eskiToken, { mode: 0o600 });
    await writeFile(y.hostPid, '4242\n', { mode: 0o600 });
    const eski: Server = createServer((s) => s.destroy());
    await new Promise<void>((coz) => eski.listen(y.hostSock, coz));
    temizlik.push(() => new Promise<void>((coz) => eski.close(() => coz())));

    await expect(hostBaslat({ veri, kilitButcesiMs: 100 })).rejects.toBeInstanceOf(BaskaHostCanliHatasi);
    expect(await readFile(y.hostToken, 'utf8')).toBe(eskiToken);
    expect(await readFile(y.hostPid, 'utf8')).toBe('4242\n');
    expect(existsSync(y.ofisDb)).toBe(false);
  });
});

describe('İş Kabul kaydı (bulgu main.ts:106)', () => {
  it('sağlayıcı bağlı değilse serbest metin saglayici_yok döner; "Formla başla" modelsiz oturum açar', async () => {
    const host = await hostAc({ veri: join(dizin, 'i') });
    const i = await baglan(host);
    istek(i, 'b', 'intake.baslat', { mesaj: 'Yeni iş' });
    expect(await i.bul(idIle('b'))).toMatchObject({ ok: false, hata: { kod: 'saglayici_yok' } });
    istek(i, 'f', 'intake.baslat', {});
    expect(await i.bul(idIle('f'))).toMatchObject({ ok: true, result: { mod: 'model', sorular: [{ alan: 'musteriAd' }, {}, {}] } });
  });

  it('oturumlar verilince intake.baslat sözleşmeli sonuç döner', async () => {
    const intake = new IntakeOturumlari({ cikarim: { cikar: async () => ({ tur: 'form', neden: 'hata' }) }, kimlikUret: () => 'o-1' });
    const host = await hostAc({ veri: join(dizin, 'j'), intake });
    const i = await baglan(host);
    istek(i, 'b', 'intake.baslat', {});
    expect(await i.bul(idIle('b'))).toMatchObject({ ok: true, result: { oturumId: 'o-1', mod: 'model' } });
    istek(i, 'k', 'intake.kaydet', { oturumId: 'o-1', hash: 'h' });
    expect(await i.bul(idIle('k'))).toMatchObject({ ok: false, hata: { kod: 'm1de' } });
  });
});

describe('onaylı yapılandırmadan sözlük (bulgu main.ts:106/:98)', () => {
  const veri = OfisYamlSemasi.parse({
    surum: 4,
    ofis: { ad: 'Meanval Ofis' },
    kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    projeler: { selvi: { kurum: 'meanval', ad: 'Selvi', takmaAd: 'Proje-A' } },
  });

  it('yapılandırma ofis.db’den önce yüklenir; kayıt modunda olay kimliği takma ada döner', async () => {
    let dbVardi: boolean | null = null;
    const host = await hostAc({
      veri: join(dizin, 'c'),
      yapilandirma: async (yollar) => {
        dbVardi = existsSync(yollar.ofisDb);
        return { etkinYapilandirma: () => veri };
      },
    });
    expect(dbVardi).toBe(false);
    const i = await baglan(host);
    host.sunucu.kayitModu.ayarla(true);
    istek(i, 'a', 'olay.abone', { afterEventId: 0 });
    await i.bul(idIle('a'));
    host.yazici.yaz({ type: 'proje.durum', ts: 1, projeId: 'selvi', durum: 'aktif' } as Olay);
    host.yazici.flush();
    // Mod geçişinin içeriksiz `kayitModu.degisti` olayı da gelir; proje olayı ayrıca aranır.
    const c = (await i.bul((s) => OlayCercevesiSemasi.safeParse(s).success &&
      (s as OlayCercevesi).olay.type === 'proje.durum')) as OlayCercevesi;
    expect(c.olay).toMatchObject({ type: 'proje.durum', projeId: 'Proje-A', durum: 'aktif' });
  });

  it('yapılandırma yüklenemezse host yine açılır; mod açıkken adlı çıkış fail-closed', async () => {
    const host = await hostAc({
      veri: join(dizin, 'd'),
      yapilandirma: async () => {
        throw new Error('Keychain yok');
      },
    });
    const i = await baglan(host);
    host.sunucu.kayitModu.ayarla(true);
    istek(i, 'b', 'intake.baslat', {});
    expect(await i.bul(idIle('b'))).toMatchObject({ ok: false });
  });
});
