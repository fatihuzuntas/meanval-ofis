/// <reference lib="webworker" />
import { zarfAc } from '@ofis/mobil-protokol';
import { vi } from 'vitest';
import { eslenmisDepo, jsonYanit, macKur, ROLE, SahteRole } from './sahte.js';

const { idbAc } = vi.hoisted(() => ({ idbAc: vi.fn() }));
vi.mock('../src/cekirdek/idbDepo.js', () => ({ IdbDepo: { ac: idbAc } }));

type Dinleyici = (olay: Record<string, unknown>) => void;

export async function swTestiBaslat() {
  const mac = await macKur();
  const { depo, tel } = await eslenmisDepo(mac);
  const role = new SahteRole()
    .yol('POST', '/v1/push/abone', () => jsonYanit({ tamam: true }))
    .yol('POST', '/v1/zarf', (i) => jsonYanit({ alindi: (JSON.parse(i.govde) as { id: string }).id }));
  const register = vi.fn().mockResolvedValue(undefined);
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const subscribe = vi.fn();
  const dinleyiciler = new Map<string, Dinleyici>();
  idbAc.mockResolvedValue(depo);
  vi.stubGlobal('self', {
    location: { origin: ROLE },
    registration: { sync: { register }, pushManager: { getSubscription: async () => null, subscribe }, showNotification },
    addEventListener: (tur: string, dinleyici: Dinleyici) => dinleyiciler.set(tur, dinleyici),
  });
  vi.stubGlobal('__CEP_SURUMU__', 'test');
  vi.stubGlobal('fetch', role.fetch);
  vi.resetModules();
  await import('../src/sw/sw.js');
  return {
    depo, role, register, showNotification, subscribe,
    async olay(tur: string, veri: Record<string, unknown> = {}) {
      const dinleyici = dinleyiciler.get(tur);
      if (dinleyici === undefined) throw new Error(`Dinleyici yok: ${tur}`);
      const bekleyen: Promise<unknown>[] = [];
      dinleyici({ ...veri, waitUntil: (p: Promise<unknown>) => bekleyen.push(p) });
      await Promise.all(bekleyen);
    },
    async yukuAc() {
      const [kayit] = await depo.gidenListe();
      return (await zarfAc(kayit?.zarf, {
        aliciXGizli: mac.x.gizli, aliciXAcik: mac.x.acik, gonderenEdAcik: tel.e.acik, simdi: Date.now(),
      })).yuk;
    },
  };
}
