// @vitest-environment jsdom
// Tur 4 bulgu 1: eski host şeridi — güncelken görünmez; onaysız yeniden başlatma yok; etkin koşuda ikinci onay.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostSurumDurumu, HostYenidenBaslatSonucu, OfisKoprusu } from '../../src/ortak/kopru.js';
import { HostSurumSeridi } from '../../src/renderer/kabuk/HostSurumSeridi.js';

afterEach(() => {
  cleanup();
  delete (window as { ofis?: unknown }).ofis;
});

function kur(ilk: HostSurumDurumu, yanitlar: HostYenidenBaslatSonucu[] = []) {
  let cb: ((d: HostSurumDurumu) => void) | null = null;
  const hostYenidenBaslat = vi.fn<(zorla: boolean) => Promise<HostYenidenBaslatSonucu>>(
    () => Promise.resolve(yanitlar.shift() ?? { ok: true }),
  );
  const kopru: Partial<OfisKoprusu> = {
    hostSurumu: (fn) => {
      cb = fn;
      fn(ilk);
      return () => { cb = null; };
    },
    hostYenidenBaslat,
  };
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  render(createElement(HostSurumSeridi));
  return { hostYenidenBaslat, it: (d: HostSurumDurumu) => act(() => cb?.(d)) };
}

describe('HostSurumSeridi', () => {
  it('güncel host’ta görünmez; eski olunca kalıcı şerit çıkar', () => {
    const t = kur({ durum: 'guncel' });
    expect(screen.queryByRole('alert')).toBeNull();
    t.it({ durum: 'eski', etkinKosu: 2 });
    expect(screen.getByRole('alert').textContent).toContain('Host eski sürüm — koşular bitince yeniden başlat');
    expect(screen.getByRole('alert').textContent).toContain('2 etkin koşu');
  });

  it('onay olmadan çağırmaz; etkin koşuda uyarıp zorla ile yineler', async () => {
    const t = kur({ durum: 'eski', etkinKosu: null }, [
      { ok: false, kod: 'etkin_kosu', mesaj: 'x', etkinKosu: 3 },
      { ok: true },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Şimdi yeniden başlat' }));
    expect(t.hostYenidenBaslat).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Evet, yeniden başlat' })); });
    expect(t.hostYenidenBaslat).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('alert').textContent).toContain('3 etkin koşu var; yeniden başlatma bunları keser');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Yine de yeniden başlat' })); });
    expect(t.hostYenidenBaslat).toHaveBeenLastCalledWith(true);
    t.it({ durum: 'yeniden_baslatiliyor' });
    expect(screen.getByRole('status').textContent).toContain('Host yeniden başlatılıyor');
  });

  it('vazgeç onayı kapatır, hata mesajı gösterilir', async () => {
    const t = kur({ durum: 'eski', etkinKosu: 0 }, [{ ok: false, kod: 'durdurulamadi', mesaj: 'Host kapanmadı' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Şimdi yeniden başlat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(screen.queryByRole('button', { name: 'Evet, yeniden başlat' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Şimdi yeniden başlat' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Evet, yeniden başlat' })); });
    expect(t.hostYenidenBaslat).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toContain('Host kapanmadı');
  });
});
