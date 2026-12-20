// Mac bildirimi Electron bağlayıcısı (`bildirimKur`): kayıt modu geçişinde açık bildirimleri kapatır (v4 §28.4).
import { describe, expect, it, vi } from 'vitest';
import type { BaglantiDurumu } from '../src/ortak/kopru.js';
import type { HostVekili } from '../src/main/hostVekili.js';
import type { BildirimKapisi, MiniOlaylar, YerelGirdi, YerelOlaylar } from '../src/main/bildirimMantik.js';

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  Notification: { isSupported: () => true },
  session: { fromPartition: vi.fn() },
}));

const { bildirimKur } = await import('../src/main/bildirim.js');

function sahteKapi() {
  const yerel: Array<{ girdi: YerelGirdi; olaylar: YerelOlaylar; kapandi: boolean }> = [];
  const mini: Array<{ girdi: YerelGirdi; olaylar: MiniOlaylar; kapandi: boolean }> = [];
  const kapi: BildirimKapisi = {
    destek: () => ({ bildirim: true, eylemDugmesi: true }),
    yerelGoster: (girdi, olaylar) => {
      const k = { girdi, olaylar, kapandi: false };
      yerel.push(k);
      return { kapat: () => void (k.kapandi = true) };
    },
    miniPencere: (girdi, olaylar) => {
      const k = { girdi, olaylar, kapandi: false };
      mini.push(k);
      return { kapat: () => void (k.kapandi = true) };
    },
  };
  return { kapi, yerel, mini };
}

function sahteVekil() {
  const durumFn: Array<(d: BaglantiDurumu) => void> = [];
  const cerceveFn: Array<(c: Record<string, unknown>) => void> = [];
  const modGecisiFn: Array<() => void> = [];
  const cagir = vi.fn(async () => ({ result: { abone: true }, modRev: 0 }));
  const vekili = {
    cagir,
    durumDinle: (fn: (d: BaglantiDurumu) => void) => {
      durumFn.push(fn);
      return () => {
        const i = durumFn.indexOf(fn);
        if (i >= 0) durumFn.splice(i, 1);
      };
    },
    mainCercevesiDinle: (fn: (c: Record<string, unknown>) => void) => {
      cerceveFn.push(fn);
      return () => {
        const i = cerceveFn.indexOf(fn);
        if (i >= 0) cerceveFn.splice(i, 1);
      };
    },
    modGecisiDinle: (fn: () => void) => {
      modGecisiFn.push(fn);
      return () => {
        const i = modGecisiFn.indexOf(fn);
        if (i >= 0) modGecisiFn.splice(i, 1);
      };
    },
  } as unknown as HostVekili;
  return {
    vekili,
    cagir,
    cerceveGonder: (c: Record<string, unknown>) => {
      for (const fn of [...cerceveFn]) fn(c);
    },
    durumGonder: (d: BaglantiDurumu) => {
      for (const fn of [...durumFn]) fn(d);
    },
    modGecisiTetikle: () => {
      for (const fn of [...modGecisiFn]) fn();
    },
    dinleyiciSayisi: () => durumFn.length + cerceveFn.length + modGecisiFn.length,
  };
}

describe('bildirimKur', () => {
  it('kayıt modu geçişinde açık yerel bildirim ve yedek mini pencere kapatılır, eski tıklamalar gönderilmez', async () => {
    const { kapi, yerel, mini } = sahteKapi();
    const v = sahteVekil();
    const birak = bildirimKur({ vekili: v.vekili, gunluk: () => undefined, kapi });

    // Yerel bildirim açılır, gövde tıklamasıyla yedek mini pencere de açılır.
    v.cerceveGonder({
      tur: 'bildirim.mac',
      yuk: { outboxId: 'o1', tur: 'hatirlatma', dilim: 'sabah', ad: 'Kanarya', eylemler: ['aldim', 'ertele'] },
    });
    expect(yerel).toHaveLength(1);
    yerel[0]?.olaylar.tiklandi();
    expect(mini).toHaveLength(1);
    expect(yerel[0]?.kapandi).toBe(false);
    expect(mini[0]?.kapandi).toBe(false);

    // Kayıt modu geçişi tetiklenince ikisi de kapanır.
    v.modGecisiTetikle();
    expect(yerel[0]?.kapandi).toBe(true);
    expect(mini[0]?.kapandi).toBe(true);

    // Kapanmış bildirimden gelen geç eylem host'a iletilmez.
    v.cagir.mockClear();
    yerel[0]?.olaylar.eylem('aldim');
    mini[0]?.olaylar.eylem('ertele');
    await new Promise((coz) => setImmediate(coz));
    expect(v.cagir).not.toHaveBeenCalled();

    birak();
    expect(v.dinleyiciSayisi()).toBe(0);
  });

  it('host bağlantısı kopunca açık yerel bildirim ve mini pencere kapatılır (D5 bildirim.ts:148)', () => {
    const { kapi, yerel, mini } = sahteKapi();
    const v = sahteVekil();
    const birak = bildirimKur({ vekili: v.vekili, gunluk: () => undefined, kapi });
    v.cerceveGonder({
      tur: 'bildirim.mac',
      yuk: { outboxId: 'o2', tur: 'hatirlatma', dilim: 'sabah', ad: 'Kanarya', eylemler: ['aldim', 'ertele'] },
    });
    yerel[0]?.olaylar.tiklandi();
    expect(yerel[0]?.kapandi).toBe(false);
    expect(mini[0]?.kapandi).toBe(false);

    v.durumGonder({ durum: 'kopuk', neden: 'baglanti_koptu', sonrakiDenemeMs: 250 });
    expect(yerel[0]?.kapandi).toBe(true);
    expect(mini[0]?.kapandi).toBe(true);
    birak();
  });
});
