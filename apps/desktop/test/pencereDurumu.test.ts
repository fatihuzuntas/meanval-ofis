// Pencere durumu (main): tam ekran değişimi itilir; açılış durumu yalnız izinli çerçeveye verilir.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { KANALLAR } from '../src/ortak/kopru.js';
import type { HostVekili } from '../src/main/hostVekili.js';
import { tamEkranBagla, type TamEkranPenceresi } from '../src/main/pencereDurumu.js';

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

describe('tamEkranBagla', () => {
  it('giriş ve çıkışta pencereDurumu kanalına iter; yok edilmiş içeriğe göndermez', () => {
    const dinleyiciler = new Map<string, () => void>();
    let yokEdildi = false;
    const send = vi.fn();
    const p: TamEkranPenceresi = {
      on: (olay, fn) => dinleyiciler.set(olay, fn),
      webContents: { isDestroyed: () => yokEdildi, send },
    };
    tamEkranBagla(p);
    dinleyiciler.get('enter-full-screen')?.();
    expect(send).toHaveBeenLastCalledWith(KANALLAR.pencereDurumu, { tamEkran: true });
    dinleyiciler.get('leave-full-screen')?.();
    expect(send).toHaveBeenLastCalledWith(KANALLAR.pencereDurumu, { tamEkran: false });
    yokEdildi = true;
    dinleyiciler.get('enter-full-screen')?.();
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('kopruKur — pencereDurumuSor', () => {
  beforeEach(() => isleyiciler.clear());

  function kur(tamEkran?: () => boolean) {
    const mainFrame = { url: URL_IZINLI };
    const wc = { id: 1, mainFrame, isDestroyed: () => false, send: vi.fn() } as unknown as WebContents;
    const vekili = { durumDinle: () => () => undefined } as unknown as HostVekili;
    const birak = kopruKur({ vekili, izinli, hedef: () => wc, ...(tamEkran !== undefined ? { tamEkran } : {}) });
    const olay = (frame: { url: string } | null = mainFrame) => ({ sender: wc, senderFrame: frame }) as unknown as IpcMainInvokeEvent;
    return { birak, olay };
  }

  it('izinli çerçeveye tam ekran durumunu, izinsize null döndürür; bırakınca kalkar', () => {
    let tam = true;
    const t = kur(() => tam);
    const sor = isleyiciler.get(KANALLAR.pencereDurumuSor);
    expect(sor?.(t.olay())).toEqual({ tamEkran: true });
    tam = false;
    expect(sor?.(t.olay())).toEqual({ tamEkran: false });
    expect(sor?.(t.olay({ url: 'https://evil.example/' }))).toBeNull();
    t.birak();
    expect(isleyiciler.has(KANALLAR.pencereDurumuSor)).toBe(false);
  });

  it('tamEkran verilmezse tam ekran değil sayılır', () => {
    const t = kur();
    expect(isleyiciler.get(KANALLAR.pencereDurumuSor)?.(t.olay())).toEqual({ tamEkran: false });
  });
});
