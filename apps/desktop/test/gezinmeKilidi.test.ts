// Gezinme kilidi birim testi (plan §8.4): renderer kaynaklı hiçbir URL dışarı açılmaz.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  gezinmeKilidiKur,
  type EngellenebilirOlay,
  type GezinmeOlayi,
  type GezinmeWebContents,
} from '../src/main/gezinmeKilidi.js';
import type { IzinliKaynak } from '../src/main/kopruDogrulama.js';

function sahteWebContents() {
  let pencereAcici: ((details: { url: string }) => { action: 'deny' }) | null = null;
  let willNavigate: ((olay: GezinmeOlayi) => void) | null = null;
  let willRedirect: ((olay: GezinmeOlayi) => void) | null = null;
  let willAttachWebview: ((olay: EngellenebilirOlay) => void) | null = null;

  const wc: GezinmeWebContents = {
    setWindowOpenHandler(handler) {
      pencereAcici = handler;
    },
    on(event: string, listener: unknown) {
      if (event === 'will-navigate') willNavigate = listener as (olay: GezinmeOlayi) => void;
      if (event === 'will-redirect') willRedirect = listener as (olay: GezinmeOlayi) => void;
      if (event === 'will-attach-webview') willAttachWebview = listener as (olay: EngellenebilirOlay) => void;
    },
  };

  return {
    wc,
    yeniPencere: (url: string) => {
      if (pencereAcici === null) throw new Error('setWindowOpenHandler kurulmadı');
      return pencereAcici({ url });
    },
    gezin: (url: string) => {
      const preventDefault = vi.fn();
      willNavigate?.({ url, preventDefault });
      return preventDefault;
    },
    yonlendir: (url: string) => {
      const preventDefault = vi.fn();
      willRedirect?.({ url, preventDefault });
      return preventDefault;
    },
    webviewEkle: () => {
      const preventDefault = vi.fn();
      willAttachWebview?.({ preventDefault });
      return preventDefault;
    },
  };
}

describe('gezinmeKilidiKur', () => {
  const dosyaKaynak: IzinliKaynak = { tur: 'dosya', url: 'file:///App/dist/renderer/index.html' };

  it('yeni pencere açma her URL için deny döner', () => {
    const sahte = sahteWebContents();
    gezinmeKilidiKur(sahte.wc, dosyaKaynak);
    expect(sahte.yeniPencere('https://saldirgan.example/?veri=gizli')).toEqual({ action: 'deny' });
    expect(sahte.yeniPencere('file:///App/dist/renderer/index.html')).toEqual({ action: 'deny' });
  });

  it('dış gezinme ve yönlendirme engellenir; yalnız kendi sayfa yeniden yüklemesi serbesttir', () => {
    const sahte = sahteWebContents();
    gezinmeKilidiKur(sahte.wc, dosyaKaynak);

    expect(sahte.gezin('https://saldirgan.example/?veri=gizli')).toHaveBeenCalledTimes(1);
    expect(sahte.gezin('file:///baska/index.html')).toHaveBeenCalledTimes(1);
    expect(sahte.gezin('file:///App/dist/renderer/index.html')).not.toHaveBeenCalled();

    expect(sahte.yonlendir('https://saldirgan.example/')).toHaveBeenCalledTimes(1);
    expect(sahte.yonlendir('file:///App/dist/renderer/index.html')).not.toHaveBeenCalled();
    expect(sahte.webviewEkle()).toHaveBeenCalledTimes(1);
  });

  it('main/index.ts renderer gezinmesinden shell.openExternal çağırmaz', async () => {
    const mainYolu = fileURLToPath(new URL('../src/main/index.ts', import.meta.url));
    const kaynak = await readFile(mainYolu, 'utf8');
    expect(kaynak).not.toContain('openExternal');
  });
});
