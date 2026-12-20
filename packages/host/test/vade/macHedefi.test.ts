// Mac vade hedefi: kilitli kasa deneme harcamadan erteler; kapanmış fatura iptal olur, bildirim gitmez.
import { expect, it, vi } from 'vitest';
import type { MacKanali } from '../../src/bildirim/macKanali.js';
import type { ModAnligi } from '../../src/cikis/kayitModu.js';
import { KasaKilitli } from '../../src/kisisel/kasa.js';
import type { OutboxLease } from '../../src/outbox/depo.js';
import { macVadeHedefi } from '../../src/vade/macHedefi.js';

const KAYIT = { id: 'o1', topic: 'bill_due', ref_id: 'f1' } as unknown as OutboxLease;
const MOD = { acik: false, rev: 0 } as unknown as ModAnligi;

const kilitli = (): boolean => { throw new KasaKilitli(); };
const kapali = (): boolean => false;

it.each([
  [kilitli, 'ertele'],
  [kapali, 'iptal'],
] as const)('bill_due izni %#', async (izinli, durum) => {
  const gonder = vi.fn();
  const mac = { gosterildiMi: () => false, gonder } as unknown as MacKanali;
  const hedef = await macVadeHedefi(mac, () => null, izinli, () => 0)();
  await expect(hedef?.gonder(KAYIT, MOD, new AbortController().signal)).resolves.toEqual({ durum });
  expect(gonder).not.toHaveBeenCalled();
});
