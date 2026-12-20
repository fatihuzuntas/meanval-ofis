import { afterEach, describe, expect, it, vi } from 'vitest';
import { kesifKur } from '../../src/baslat/kesif.js';
import { oneriKur } from '../../src/baslat/oneri.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { AN, m5Ayar, m5Db } from '../simdi/kurulum.js';

const AYAR = m5Ayar({ ortamlar: { coolify: [{ id: 'main', kurum: 'meanval', url: 'https://panel.ornek.com', sir: 'ofis.coolify.main' }] } });

afterEach(() => { vi.useRealTimers(); });

describe('Onay kutusu tiki kapanışı', () => {
  it('süren Coolify envanter isteği kapanış sınırında iptal edilir; kapanış turu beklemez', async () => {
    const db = m5Db();
    const sinyaller: AbortSignal[] = [];
    const fetchFn = vi.fn<typeof globalThis.fetch>((_url, init) => new Promise<Response>((_coz, reddet) => {
      const s = init?.signal;
      if (s) { sinyaller.push(s); s.addEventListener('abort', () => reddet(new Error('iptal')), { once: true }); }
    }));
    const sunucu = { kayitModu: { acik: false }, metotKaydet: () => undefined };
    const kesif = kesifKur({ sunucu, db, etkin: () => null, yazici: { yaz: () => undefined }, coolify: () => [], dikis: { saat: () => AN } });
    const katman = oneriKur({
      sunucu, db, etkin: () => AYAR, yazici: { yaz: () => undefined }, sirOku: () => 'sahte-token',
      kesif: kesif.servis, ortamlar: { coolifyDurumu: () => [] }, ilkMs: 0,
      dikis: { saat: () => AN, fetchFn, cozumleFn: async () => ['203.0.113.7'], kapanisBeklemeMs: 20 },
      musteri: { depo: new MusteriDepo(db), esitle: async () => ({ durum: 'guncel' }) } as never,
      defter: { hedef: () => null, bitis: vi.fn(), hizmetGuncelle: vi.fn(), changeset: vi.fn() } as never,
    });
    const durdur = katman.tikBaslat();
    await vi.waitFor(() => { expect(fetchFn).toHaveBeenCalledTimes(1); });
    const once = Date.now();
    await durdur();
    expect(Date.now() - once).toBeLessThan(2_000);
    expect(sinyaller[0]?.aborted).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    db.kapat();
  });
});
