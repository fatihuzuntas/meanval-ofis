// Tur 4 bulgu 1: köprünün host sürüm kanalları — izinli çerçeve, `zorla` doğrulaması, durum itme ve temizlik.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { KANALLAR, type HostSurumDurumu } from '../src/ortak/kopru.js';
import type { HostVekili } from '../src/main/hostVekili.js';

type Isleyici = (olay: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
const isleyiciler = new Map<string, Isleyici>();

vi.mock('electron', () => ({
  ipcMain: {
    handle: (kanal: string, fn: Isleyici) => {
      isleyiciler.set(kanal, fn);
    },
    removeHandler: (kanal: string) => {
      isleyiciler.delete(kanal);
    },
  },
  shell: { openExternal: vi.fn() },
}));

const { kopruKur } = await import('../src/main/kopru.js');

const URL_IZINLI = 'file:///App/dist/renderer/index.html';
const izinli = { tur: 'dosya', url: URL_IZINLI } as const;

function kur() {
  const send = vi.fn();
  const mainFrame = { url: URL_IZINLI };
  const wc = { id: 1, mainFrame, isDestroyed: () => false, send } as unknown as WebContents;
  const vekili = { durumDinle: () => () => undefined } as unknown as HostVekili;
  let surumDinleyici: ((d: HostSurumDurumu) => void) | null = null;
  const hostSurum = {
    durum: { durum: 'eski', etkinKosu: 2 } as HostSurumDurumu,
    dinle: vi.fn((fn: (d: HostSurumDurumu) => void) => {
      surumDinleyici = fn;
      return () => { surumDinleyici = null; };
    }),
    yenidenBaslat: vi.fn(() => Promise.resolve({ ok: true as const })),
  };
  const birak = kopruKur({ vekili, izinli, hedef: () => wc, hostSurum });
  const olay = (frame: { url: string } | null = mainFrame) => ({ sender: wc, senderFrame: frame }) as unknown as IpcMainInvokeEvent;
  return { birak, send, hostSurum, olay, it: (d: HostSurumDurumu) => surumDinleyici?.(d), aktif: () => surumDinleyici !== null };
}

describe('kopruKur — host sürüm kanalları', () => {
  beforeEach(() => isleyiciler.clear());

  it('durum sorulur ve değişimler pencereye itilir', () => {
    const t = kur();
    expect(isleyiciler.get(KANALLAR.hostSurumuSor)?.(t.olay())).toEqual({ durum: 'eski', etkinKosu: 2 });
    t.it({ durum: 'yeniden_baslatiliyor' });
    expect(t.send).toHaveBeenCalledWith(KANALLAR.hostSurumu, { durum: 'yeniden_baslatiliyor' });
  });

  it('yeniden başlat yalnız izinli çerçeveden ve boolean zorla ile iletilir', async () => {
    const t = kur();
    const fn = isleyiciler.get(KANALLAR.hostYenidenBaslat);
    expect(await fn?.(t.olay({ url: 'https://evil.example/' }), true)).toMatchObject({ ok: false, kod: 'yetkisiz' });
    expect(await fn?.(t.olay(), 'evet')).toMatchObject({ ok: false, kod: 'gecersiz_istek' });
    expect(t.hostSurum.yenidenBaslat).not.toHaveBeenCalled();
    expect(await fn?.(t.olay(), false)).toEqual({ ok: true });
    expect(t.hostSurum.yenidenBaslat).toHaveBeenCalledExactlyOnceWith(false);
    expect(isleyiciler.get(KANALLAR.hostSurumuSor)?.(t.olay(null))).toBeNull();
  });

  it('bırakınca kanallar ve dinleyici kalkar', () => {
    const t = kur();
    t.birak();
    expect(isleyiciler.has(KANALLAR.hostSurumuSor)).toBe(false);
    expect(isleyiciler.has(KANALLAR.hostYenidenBaslat)).toBe(false);
    expect(t.aktif()).toBe(false);
  });
});
