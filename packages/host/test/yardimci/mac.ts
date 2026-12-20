import { BildirimPolitikaKabulSonucuSemasi, MacBildirimCercevesiSemasi, type MacBildirimYuku } from '@ofis/contracts';
import { expect } from 'vitest';
import type { MacKanali } from '../../src/bildirim/macKanali.js';

export async function macPolitikaKabul(cagir: (metot: string, params?: unknown) => Promise<Record<string, unknown>>): Promise<void> {
  const once = await cagir('bildirim.politikaKabul', { kanal: 'mac', karar: 'onizle' });
  expect(once).toMatchObject({ ok: true });
  const { configHash, olaylar } = BildirimPolitikaKabulSonucuSemasi.parse(once['result']);
  expect(await cagir('bildirim.politikaKabul', { kanal: 'mac', karar: 'kabul', configHash, olaylar }))
    .toMatchObject({ ok: true, result: { kabul: { revizyon: expect.any(String) } } });
}

export function sahteMacBagla(mac: MacKanali) {
  const yukler: MacBildirimYuku[] = [];
  let imlec = 0;
  mac.abone({
    baglantiNo: 100_001, kapaninca: () => undefined,
    cerceveGonder: (c) => {
      const r = MacBildirimCercevesiSemasi.safeParse(c);
      if (r.success && r.data.yuk.tur === 'vade') yukler.push(r.data.yuk);
      return true;
    },
  });
  return {
    yukler,
    gosterildi() {
      for (const y of yukler.slice(imlec)) {
        expect(mac.sonucAl(100_001, { outboxId: y.outboxId, gosterildi: true })).toEqual({ kabul: true });
      }
      imlec = yukler.length;
    },
  };
}
