// D5 main.ts:114: kapanış süren finans yenilemesinin bitmesini bekler; sonuç veritabanı kapanmadan yazılır.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc } from '../../src/db.js';
import { acikYaml, baglan, bosFinansYaniti, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, SHOWCASE, sahteleriKur } from './yardimci.js';

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'ok-'));
});
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

describe('düzenli kapanış', () => {
  it('süren finans yenilemesi bitmeden veritabanı kapanmaz; sonuç yazılır', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p));
    const s = sahteleriKur();
    let birak: () => void = () => undefined;
    const serbest = new Promise<void>((coz) => { birak = coz; });
    s.fetch.mockImplementation(async (girdi) => {
      const url = String(girdi instanceof Request ? girdi.url : girdi);
      if (!url.startsWith(`${SHOWCASE}/api/office/v1/finance-summary`)) return new Response('{}', { status: 404 });
      await serbest;
      return Response.json(bosFinansYaniti());
    });
    const host = await hostAc(hostSecenekleri(k, s), temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    await vi.waitFor(() => expect(s.fetch).toHaveBeenCalledTimes(1));

    let kapandi = false;
    const kapanis = host.kapat().then(() => { kapandi = true; });
    await new Promise((coz) => setTimeout(coz, 200));
    expect(kapandi).toBe(false);
    birak();
    await kapanis;
    const db = dbAc(host.yollar.ofisDb);
    try {
      expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM env_snapshot WHERE kind = 'finance'")?.n).toBe(1);
    } finally {
      db.kapat();
    }
  });

  it('D6 izlenen.ts:25: bekleme dolunca süren finans isteği iptal edilir; kapanış takılmaz', async () => {
    const k = await kurulumHazirla(kok, (p) => acikYaml(p));
    const s = sahteleriKur();
    let sinyal: AbortSignal | undefined;
    s.fetch.mockImplementation(async (girdi, init) => {
      const url = String(girdi instanceof Request ? girdi.url : girdi);
      if (!url.startsWith(`${SHOWCASE}/api/office/v1/finance-summary`)) return new Response('{}', { status: 404 });
      sinyal = init?.signal ?? undefined;
      return new Promise<Response>((_coz, reddet) => {
        init?.signal?.addEventListener('abort', () => reddet(new Error('iptal')), { once: true });
      });
    });
    const sec = hostSecenekleri(k, s);
    const host = await hostAc({ ...sec, servis: { ...sec.servis, kapanisBeklemeMs: 100 } }, temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    await vi.waitFor(() => expect(s.fetch).toHaveBeenCalledTimes(1));
    const t0 = Date.now();
    await host.kapat();
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(sinyal?.aborted).toBe(true);
  });
});
