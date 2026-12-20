// D4 abonelik.ts:65: mod başka bir UI bağlantısından değişince, yeni ofis olayı beklemeden her
// abone yeni modRev'i içeriksiz bir olay çerçevesiyle öğrenir.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OlayCercevesiSemasi } from '@ofis/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { tokenOku } from '../../src/ipc/token.js';
import { hostBaslat, type CalisanHost } from '../../src/main.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'om-'));
});
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

async function baglan(host: CalisanHost): Promise<Istemci> {
  const i = await Istemci.ac(host.yollar.hostSock);
  temizlik.push(() => i.soket.destroy());
  i.gonder({ protocolVersion: 1, token: await tokenOku(host.yollar.veri), rol: 'ui' });
  await i.bekle(1);
  return i;
}

it('mod host içinde açılınca A abonesi yeni modRev ile içeriksiz olay alır (ad taşımaz)', async () => {
  const host = await hostBaslat({ veri: join(kok, 'v'), takmaAdlar: () => ({}), servis: { log: () => undefined, runtime: null } });
  temizlik.push(() => host.kapat());
  const a = await baglan(host);
  a.gonder({ v: 1, id: 'abone', method: 'olay.abone', params: { afterEventId: host.yazici.sonOlayId() } });
  await a.bul(idIle('abone'));

  const yeni = host.sunucu.kayitModu.ayarla(true);
  const cerceve = OlayCercevesiSemasi.parse(await a.bul((s) =>
    typeof s === 'object' && s !== null && (s as { tur?: unknown }).tur === 'olay'));
  expect(cerceve.olay.type).toBe('kayitModu.degisti');
  expect(cerceve.modRev).toBe(yeni.rev);
  expect(Object.keys(cerceve.olay).sort()).toEqual(['id', 'ts', 'type']);
});
