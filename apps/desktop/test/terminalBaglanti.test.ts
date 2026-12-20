// Terminal bağlantı köprüsü: yalnız yetkili çerçeveden gelen kimliksiz http(s) adresi `tarayiciAc` ile açılır.
import { expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { KANALLAR } from '../src/ortak/kopru.js';
import type { HostVekili } from '../src/main/hostVekili.js';

type Isleyici = (olay: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
const isleyiciler = new Map<string, Isleyici>();
const { openExternal } = vi.hoisted(() => ({ openExternal: vi.fn(() => Promise.resolve()) }));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (kanal: string, fn: Isleyici) => void isleyiciler.set(kanal, fn),
    removeHandler: (kanal: string) => void isleyiciler.delete(kanal),
  },
  shell: { openExternal },
}));

const { kopruKur } = await import('../src/main/kopru.js');
const izinli = { tur: 'dosya' as const, url: 'file:///uygulama/index.html' };

function kur() {
  const mainFrame = { url: izinli.url };
  const wc = { id: 1, mainFrame, isDestroyed: () => false, send: vi.fn(), once: vi.fn(), on: vi.fn() } as unknown as WebContents;
  const vekili = {
    durum: { durum: 'bagli', hostVersion: '1', protocolVersion: 1 }, cagir: vi.fn(),
    abone: vi.fn(() => () => undefined), durumDinle: vi.fn(() => () => undefined), yenidenBaglan: vi.fn(),
  } as unknown as HostVekili;
  const tarayiciAc = vi.fn<(url: string) => Promise<void>>(async () => undefined);
  const birak = kopruKur({ vekili, izinli, hedef: () => wc, tarayiciAc });
  const isle = isleyiciler.get(KANALLAR.terminalBaglantiAc);
  if (isle === undefined) throw new Error('kanal kayıtlı değil');
  const olay = (cerceve: unknown = mainFrame) => ({ sender: wc, senderFrame: cerceve }) as unknown as IpcMainInvokeEvent;
  return { isle, olay, tarayiciAc, birak };
}

it('http ve https adresini normalleştirip tarayiciAc ile açar; kapanışta kanal kalkar', async () => {
  const { isle, olay, tarayiciAc, birak } = kur();
  expect(await isle(olay(), 'https://ornek.com/yol?q=1#a')).toEqual({ ok: true });
  expect(tarayiciAc).toHaveBeenLastCalledWith('https://ornek.com/yol?q=1#a');
  expect(await isle(olay(), 'http://LOCALHOST:3000')).toEqual({ ok: true });
  expect(tarayiciAc).toHaveBeenLastCalledWith('http://localhost:3000/');
  expect(openExternal).not.toHaveBeenCalled();
  tarayiciAc.mockRejectedValueOnce(new Error('x'));
  expect(await isle(olay(), 'https://ornek.com')).toMatchObject({ ok: false, hata: { kod: 'tarayici_acilamadi' } });
  birak();
  expect(isleyiciler.has(KANALLAR.terminalBaglantiAc)).toBe(false);
});

it('yetkisiz çerçeve ve http(s) dışı, kimlikli, uzun ya da metin olmayan adres açılmaz', async () => {
  const { isle, olay, tarayiciAc } = kur();
  expect(await isle(olay(null), 'https://ornek.com')).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
  expect(await isle(olay({ url: 'https://saldirgan.example/' }), 'https://ornek.com')).toMatchObject({
    ok: false, hata: { kod: 'yetkisiz' },
  });
  for (const kotu of [
    'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,<b>x</b>', 'ofis-eylem://x', 'ftp://ornek.com',
    'https://u:p@ornek.com', 'https://u@ornek.com', `https://ornek.com/${'a'.repeat(2048)}`, 'https://ornek.com/a b',
    'https://ornek.com/\u0007', '', 'ornek.com', 42, undefined, null, { href: 'https://ornek.com' },
  ]) {
    expect(await isle(olay(), kotu), String(kotu)).toMatchObject({ ok: false, hata: { kod: 'url_reddedildi' } });
  }
  expect(tarayiciAc).not.toHaveBeenCalled();
});
