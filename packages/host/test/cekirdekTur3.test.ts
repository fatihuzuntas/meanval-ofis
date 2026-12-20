// 3. tur regresyonları (soket): kişisel metot sözleşmesi, süzülemeyen çerçevede abonelik duraklaması.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { OlayCercevesiSemasi, PROTOKOL_SURUMU, type Olay, type OlayCercevesi } from '@ofis/contracts';
import { KayitModu } from '../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../src/db.js';
import { cekirdekMetotlariKaydet } from '../src/ipc/metotlar.js';
import { IpcSunucusu } from '../src/ipc/sunucu.js';
import { migrationUygula } from '../src/migrations/index.js';
import { OlayYazici } from '../src/olayYazici.js';
import { idIle, Istemci } from './yardimci/istemci.js';
import { tm } from './yardimci/testMetotlari.js';

// `test.kisisel`: kişisel sayılan ama sözleşmesi olmayan yer tutucu (gerçek metotlara bağlı değil).
vi.mock('@ofis/contracts', async (asil) =>
  (await import('./yardimci/testMetotlari.js')).contractsGenislet(await asil()));

const TOKEN = 'ab'.repeat(32);

let dizin: string;
let db: Db;
let yazici: OlayYazici;
let mod: KayitModu;
let sunucu: IpcSunucusu;
const istemciler: Istemci[] = [];

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'oc3-'));
  db = dbAc(join(dizin, 'ofis.db'));
  migrationUygula(db);
  yazici = new OlayYazici(db, { araMs: 1 });
  // Sözlük bağlı değil: kayıt modunda adlı çıkış fail-closed.
  mod = new KayitModu();
  sunucu = new IpcSunucusu({ soketYolu: join(dizin, 's', 'host.sock'), token: TOKEN, hostVersion: '3.0.0', kayitModu: mod });
  cekirdekMetotlariKaydet({ sunucu, yayinci: yazici, hostVersion: '3.0.0' });
  await sunucu.dinle();
});

afterEach(async () => {
  for (const i of istemciler.splice(0)) i.soket.destroy();
  await sunucu.kapat();
  yazici.kapat();
  db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

async function baglan(): Promise<Istemci> {
  const i = await Istemci.ac(join(dizin, 's', 'host.sock'));
  istemciler.push(i);
  i.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
  await i.bekle(1);
  return i;
}

const istek = (id: string, method: string, params: unknown) => `${JSON.stringify({ v: 1, id, method, params })}\n`;
const cerceveler = (i: Istemci): OlayCercevesi[] =>
  i.satirlar.filter((s) => OlayCercevesiSemasi.safeParse(s).success) as OlayCercevesi[];
const bekle = (ms: number) => new Promise((coz) => setTimeout(coz, ms));

describe('kişisel metot sözleşmesi (bulgu sunucu.ts:155)', () => {
  it('kişisel metot kendi (düz dizgeli) şemasıyla kaydedilemez', () => {
    const duz = { sema: z.strictObject({ ad: z.string() }), adIcermez: false };
    expect(() => sunucu.metotKaydet('hatirlatma.liste', () => ({ ad: 'x' }), { sonuc: duz })).toThrow(/geçersiz kılınamaz/);
    expect(() => sunucu.metotKaydet(tm('test.kisisel'), () => null, { sonuc: { sema: z.null(), adIcermez: true } })).toThrow(/contracts/);
  });

  it('contracts’taki sözleşme yinelenebilir ama farklı şemayla geçersiz kılınamaz', () => {
    const bos = new IpcSunucusu({ soketYolu: join(dizin, 'bos.sock'), hostVersion: '1' });
    expect(() => bos.metotKaydet('vade.liste', () => null, { sonuc: { sema: z.null(), adIcermez: false } })).toThrow(
      /geçersiz kılınamaz/,
    );
    expect(() => bos.metotKaydet('vade.liste', () => null)).not.toThrow();
  });
});

describe('süzülemeyen çerçevede abonelik duraklar (bulgu main.ts:98)', () => {
  const metin = (seq: number): Olay => ({ type: 'text', provider: 'demo', accountId: 'h', runId: 'r', seq, ts: 1, text: `m${seq}` });

  it('mod açık + sözlük yok: olaylar düşmez; mod kapanınca boşluksuz ve sırayla gelir', async () => {
    const i = await baglan();
    i.gonder(istek('a', 'olay.abone', { afterEventId: 0 }));
    await i.bul(idIle('a'));
    yazici.yaz(metin(0));
    yazici.flush();
    await i.bul((s) => OlayCercevesiSemasi.safeParse(s).success);
    sunucu.kayitModu.ayarla(true);
    for (const seq of [1, 2, 3]) yazici.yaz(metin(seq));
    yazici.flush();
    await bekle(30);
    expect(cerceveler(i).map((c) => c.olay.id)).toEqual([1]);
    sunucu.kayitModu.ayarla(false);
    while (cerceveler(i).length < 4) await i.bekle(i.satirlar.length + 1);
    expect(cerceveler(i).map((c) => c.olay.id)).toEqual([1, 2, 3, 4]);
    // Duraklama sonrası canlı yayın da sürer.
    yazici.yaz(metin(4));
    yazici.flush();
    while (cerceveler(i).length < 5) await i.bekle(i.satirlar.length + 1);
    expect(cerceveler(i).map((c) => c.olay.id)).toEqual([1, 2, 3, 4, 5]);
  });

  it('sözlük bağlanınca mod açıkken de sürer (süzülmüş halde)', async () => {
    const i = await baglan();
    sunucu.kayitModu.ayarla(true);
    i.gonder(istek('a', 'olay.abone', { afterEventId: 0 }));
    await i.bul(idIle('a'));
    yazici.yaz(metin(0));
    yazici.flush();
    await bekle(20);
    expect(cerceveler(i)).toEqual([]);
    mod.sozlukBagla(() => ({}));
    while (cerceveler(i).length < 1) await i.bekle(i.satirlar.length + 1);
    expect(cerceveler(i)[0]?.olay).toMatchObject({ id: 1, type: 'text', text: '' });
  });
});
