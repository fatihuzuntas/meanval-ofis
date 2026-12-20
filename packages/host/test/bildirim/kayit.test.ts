import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROTOKOL_SURUMU } from '@ofis/contracts';
import { bildirimMetotlariKaydet, MacKanali } from '../../src/bildirim/index.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

const TOKEN = 'cd'.repeat(32);
const KANCA_TOKEN_SURESI = 60_000;

let dizin: string;
let sunucu: IpcSunucusu;
let kanal: MacKanali;
let soketYolu: string;
let modAcik = false;
const istemciler: Istemci[] = [];

async function baglan(rol: 'ui' | 'kanca' = 'ui', token: string = TOKEN): Promise<Istemci> {
  const i = await Istemci.ac(soketYolu);
  istemciler.push(i);
  i.gonder({ protocolVersion: PROTOKOL_SURUMU, token, rol });
  await i.bekle(1);
  return i;
}

let sayac = 0;
async function cagir(i: Istemci, method: string, params: unknown): Promise<Record<string, unknown>> {
  const id = `r${++sayac}`;
  i.gonder({ v: PROTOKOL_SURUMU, id, method, params });
  return (await i.bul(idIle(id))) as Record<string, unknown>;
}

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'ob-'));
  soketYolu = join(dizin, 's', 'host.sock');
  modAcik = false;
  sunucu = new IpcSunucusu({ soketYolu, token: TOKEN, hostVersion: '9.9.9', elSikismaMs: 200 });
  kanal = new MacKanali({ kayitModuAcik: () => modAcik });
  bildirimMetotlariKaydet(sunucu, kanal);
  await sunucu.dinle();
});

afterEach(async () => {
  for (const i of istemciler.splice(0)) i.soket.destroy();
  await sunucu.kapat();
  await rm(dizin, { recursive: true, force: true });
});

describe('bildirim RPC', () => {
  it('abone olan ui bağlantısına çerçeve düşer; olay/yanıt zarfı değildir', async () => {
    const ui = await baglan();
    const yanit = await cagir(ui, 'bildirim.abone', {});
    expect(yanit).toMatchObject({ ok: true, result: { abone: true } });
    expect(kanal.gonder({ outboxId: 'o1', tur: 'deneme', eylemler: ['aldim'] }, Date.now() + 60_000)).toBe('iletildi');
    const cerceve = await ui.bul((s) => typeof s === 'object' && s !== null && 'tur' in s);
    expect(cerceve).toEqual({ tur: 'bildirim.mac', yuk: { outboxId: 'o1', tur: 'deneme', eylemler: ['aldim'] } });
  });

  it('macSonuc: abone bağlantıdan kabul, başka bağlantıdan reddedilir', async () => {
    const main = await baglan();
    const diger = await baglan();
    await cagir(main, 'bildirim.abone', {});
    kanal.gonder({ outboxId: 'o1', tur: 'hatirlatma', dilim: 'sabah', eylemler: ['aldim', 'ertele'] }, Date.now() + 60_000);
    const alinan: unknown[] = [];
    kanal.sonucDinle((id, s) => alinan.push([id, s]));
    expect(await cagir(diger, 'bildirim.macSonuc', { outboxId: 'o1', gosterildi: true })).toMatchObject({
      ok: true,
      result: { kabul: false },
    });
    expect(await cagir(main, 'bildirim.macSonuc', { outboxId: 'o1', gosterildi: true })).toMatchObject({
      ok: true,
      result: { kabul: true },
    });
    expect(await cagir(main, 'bildirim.macSonuc', { outboxId: 'o1', yanit: 'aldim' })).toMatchObject({ result: { kabul: true } });
    expect(alinan).toEqual([
      ['o1', { gosterildi: true }],
      ['o1', { yanit: 'aldim' }],
    ]);
  });

  it('geçersiz macSonuc parametresi gecersiz_istek', async () => {
    const main = await baglan();
    await cagir(main, 'bildirim.abone', {});
    for (const p of [{}, { outboxId: 'o1', yanit: 'sil' }, { outboxId: 'o1', gosterildi: true, yanit: 'aldim' }, 'x']) {
      expect(await cagir(main, 'bildirim.macSonuc', p)).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
    }
  });

  it('kanca rolü bildirim metotlarını çağıramaz', async () => {
    const token = sunucu.kancaTokenUret('kosu-1', KANCA_TOKEN_SURESI);
    const kanca = await baglan('kanca', token);
    expect(await cagir(kanca, 'bildirim.abone', {})).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    expect(await cagir(kanca, 'bildirim.macSonuc', { outboxId: 'o1', gosterildi: true })).toMatchObject({
      ok: false,
      hata: { kod: 'yetkisiz' },
    });
    expect(kanal.bagliMi).toBe(false);
  });

  it('kayıt modu açıkken itilmez; bağlantı kopunca kanal main\'i bırakır', async () => {
    const main = await baglan();
    await cagir(main, 'bildirim.abone', {});
    modAcik = true;
    expect(kanal.gonder({ outboxId: 'o9', tur: 'hatirlatma', eylemler: [] }, Date.now() + 60_000)).toBe('bekliyor');
    main.soket.destroy();
    await main.kapanmayiBekle();
    await new Promise((coz) => setTimeout(coz, 20));
    expect(kanal.bagliMi).toBe(false);
  });
});
