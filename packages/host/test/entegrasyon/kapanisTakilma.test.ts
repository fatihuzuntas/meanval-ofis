// Kapanış (üretim takılması 23 Kas, hipotez denetimi): Telegram uzun yoklaması askıdayken, masaüstü
// istemcisi bağlıyken ve envanter senkronu (gh) takılıyken `kapat()` kısa sürede biter.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import { baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from './yardimci.js';

vi.setConfig({ testTimeout: 60_000 });

const BOT = '876543210:AAH_YEREL_SAHTE_BOT_9876543210';
const SOHBET = 1111;

const yaml = (): string => `surum: 4
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  kisisel: {ad: Kişisel}
github: {hesap: sahte-hesap}
telegram: {etkin: true, sir: ofis.telegram.bot, sohbetSir: ofis.telegram.sohbet, dugmeYaniti: true, olaylar: [kisisel_hatirlatma]}
kisisel:
  ilac: {etkin: true, gecerlilikDk: 30, ertelemeDk: 10, enFazlaErteleme: 1}
`;

/** getUpdates (timeout > 0) yalnız iptal sinyaliyle biter: gerçek uzun yoklama gibi. */
function askidaTelegram() {
  const d = { askida: 0, iptal: 0 };
  const fetchFn = vi.fn<typeof fetch>(async (girdi, init) => {
    const url = String(girdi instanceof Request ? girdi.url : girdi);
    if (!url.startsWith('https://api.telegram.org/')) return new Response('{}', { status: 404 });
    const ad = url.split('/').at(-1) ?? '';
    const govde = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    if (ad === 'getUpdates' && typeof govde['timeout'] === 'number' && govde['timeout'] > 0) {
      d.askida += 1;
      return new Promise<Response>((_, reddet) => {
        const sinyal = init?.signal;
        sinyal?.addEventListener('abort', () => { d.iptal += 1; reddet(sinyal.reason); }, { once: true });
      });
    }
    if (ad === 'getMe') return Response.json({ ok: true, result: { id: 876543210, is_bot: true, username: 'sahte_bot' } });
    return Response.json({ ok: true, result: ad === 'getUpdates' ? [] : true });
  });
  return { fetchFn, d };
}

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'okp-'));
});
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

describe('kapanış: Telegram uzun yoklaması + bağlı istemci + takılı envanter', () => {
  it('kapat() birkaç saniyede biter; uzun yoklama iptal edilir', async () => {
    const k = await kurulumHazirla(kok, () => yaml());
    const tg = askidaTelegram();
    let ghCagri = 0;
    const s = sahteleriKur();
    const temel = hostSecenekleri(k, s);
    const sec = { ...temel, servis: {
      ...temel.servis, fetchFn: tg.fetchFn, kasaAnahtari: new BellekAnahtarSaglayici(), kapanisBeklemeMs: 200, telegramAcik: true, ilacAcik: true,
      sirOku: (ad: string) => (ad === 'ofis.telegram.bot' ? BOT : ad === 'ofis.telegram.sohbet' ? String(SOHBET) : null),
      ghCalistirici: () => { ghCagri += 1; return new Promise<never>(() => undefined); },
    } };
    const host = await hostAc(sec, temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    await vi.waitFor(() => {
      expect(tg.d.askida).toBeGreaterThan(0);
      expect(ghCagri).toBeGreaterThan(0);
      expect(host.servisler.envanter.calisiyor).toBe(true);
    }, { timeout: 15_000 });
    expect(host.sunucu.baglantiSayisi).toBe(1);

    const basla = Date.now();
    await host.kapat();
    expect(Date.now() - basla).toBeLessThan(5_000);
    expect(tg.d.iptal).toBe(tg.d.askida);
    expect(host.kapanisAsamasi()).toBeNull();
  });
});
