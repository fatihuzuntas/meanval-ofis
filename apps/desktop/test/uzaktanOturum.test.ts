// "claude.ai'de aç" köprüsü: renderer yalnız koşu kimliği gönderir; main host'tan adres alır, claude.ai önekini
// yeniden doğrular, yabancı/kimlik bilgili adresi reddeder; renderer `gorev.uzaktanAdres`'i doğrudan çağıramaz.
import { beforeEach, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { KANALLAR } from '../src/ortak/kopru.js';
import { VekilHatasi, type HostVekili } from '../src/main/hostVekili.js';
import { TERMINAL_UZAK_ADRES, terminalUzakAdresi } from '../src/main/uzaktanOturum.js';
import { kopruCagrisiDogrula } from '../src/main/kopruDogrulama.js';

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
const ADRES = 'https://claude.ai/code/session_abc';

function kur(yanit: () => unknown) {
  const mainFrame = { url: izinli.url };
  const wc = { id: 1, mainFrame, isDestroyed: () => false, send: vi.fn(), once: vi.fn(), on: vi.fn() } as unknown as WebContents;
  const cagir = vi.fn(async () => ({ result: yanit(), modRev: 0 }));
  const vekili = {
    durum: { durum: 'bagli', hostVersion: '1', protocolVersion: 1 }, cagir,
    abone: vi.fn(() => () => undefined), durumDinle: vi.fn(() => () => undefined), yenidenBaglan: vi.fn(),
  } as unknown as HostVekili;
  const birak = kopruKur({ vekili, izinli, hedef: () => wc });
  const isle = isleyiciler.get(KANALLAR.uzaktanAc);
  if (isle === undefined) throw new Error('kanal kayıtlı değil');
  const olay = (cerceve: unknown = mainFrame) => ({ sender: wc, senderFrame: cerceve }) as unknown as IpcMainInvokeEvent;
  return { isle, olay, cagir, birak, vekili };
}

beforeEach(() => {
  isleyiciler.clear();
  openExternal.mockClear();
});

it('host adresini claude.ai önekiyle doğrulayıp açar; yalnız kosuId host’a gider', async () => {
  const { isle, olay, cagir, birak } = kur(() => ({ url: ADRES }));
  expect(await isle(olay(), 'r1', 'https://evil.example/')).toEqual({ ok: true });
  expect(cagir).toHaveBeenCalledExactlyOnceWith('gorev.uzaktanAdres', { kosuId: 'r1' });
  expect(openExternal).toHaveBeenCalledExactlyOnceWith(ADRES);
  birak();
  expect(isleyiciler.has(KANALLAR.uzaktanAc)).toBe(false);
});

it('izinsiz çerçeve ve geçersiz kimlik host’a gitmez', async () => {
  const { isle, olay, cagir } = kur(() => ({ url: ADRES }));
  expect(await isle(olay(null), 'r1')).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
  for (const id of ['', 42, undefined, 'x'.repeat(129)]) {
    expect(await isle(olay(), id)).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  }
  expect(cagir).not.toHaveBeenCalled();
  expect(openExternal).not.toHaveBeenCalled();
});

it('claude.ai dışı, kimlik bilgili, http, null ya da bozuk yanıt açılmaz', async () => {
  const durumlar: [unknown, string][] = [
    [{ url: 'https://evil.example/code/x' }, 'url_reddedildi'],
    [{ url: 'https://claude.ai.evil.example/code/x' }, 'url_reddedildi'],
    [{ url: 'https://claude.ai/login' }, 'url_reddedildi'],
    [{ url: 'http://claude.ai/code/x' }, 'url_reddedildi'],
    [{ url: 'https://kullanici:sir@claude.ai/code/x' }, 'url_reddedildi'],
    [{ url: 'https://claude.ai@evil.example/code/x' }, 'url_reddedildi'],
    [{ url: 'javascript:alert(1)' }, 'url_reddedildi'],
    [{ url: null }, 'uzaktan_yok'],
    [{}, 'yanit_gecersiz'],
    ['x', 'yanit_gecersiz'],
  ];
  for (const [yanit, kod] of durumlar) {
    const { isle, olay, birak } = kur(() => yanit);
    expect(await isle(olay(), 'r1'), JSON.stringify(yanit)).toMatchObject({ ok: false, hata: { kod } });
    birak();
  }
  expect(openExternal).not.toHaveBeenCalled();
});

it('host hatası ve tarayıcı açma hatası kodla döner', async () => {
  const a = kur(() => ({ url: ADRES }));
  vi.mocked(a.vekili.cagir).mockRejectedValueOnce(new VekilHatasi('yok', 'Koşu yok'));
  expect(await a.isle(a.olay(), 'r1')).toMatchObject({ ok: false, hata: { kod: 'yok' } });
  a.birak();
  const b = kur(() => ({ url: ADRES }));
  openExternal.mockRejectedValueOnce(new Error('x'));
  expect(await b.isle(b.olay(), 'r1')).toMatchObject({ ok: false, hata: { kod: 'tarayici_acilamadi' } });
});

it('renderer gorev.uzaktanAdres metodunu doğrudan çağıramaz', () => {
  expect(kopruCagrisiDogrula('gorev.uzaktanAdres', { kosuId: 'r1' })).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
});

it('terminal uzak adresi sabittir ve yalnız yetkili çerçeveden açılır', async () => {
  const { olay, birak } = kur(() => ({}));
  const isle = isleyiciler.get(KANALLAR.terminalUzaktanAc);
  if (isle === undefined) throw new Error('kanal kayıtlı değil');
  expect(TERMINAL_UZAK_ADRES).toBe('https://claude.ai/code');
  expect(await isle(olay(null))).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
  expect(openExternal).not.toHaveBeenCalled();
  expect(await isle(olay(), 'https://evil.example')).toEqual({ ok: true });
  expect(openExternal).toHaveBeenCalledExactlyOnceWith('https://claude.ai/code');
  openExternal.mockRejectedValueOnce(new Error('x'));
  expect(await isle(olay())).toMatchObject({ ok: false, hata: { kod: 'tarayici_acilamadi' } });
  birak();
  expect(isleyiciler.has(KANALLAR.terminalUzaktanAc)).toBe(false);
});

it('terminal oturum adresi yalnız desene uyan claude.ai/code/session_ ise açılır, değilse genel adres', async () => {
  const iyi = 'https://claude.ai/code/session_011CUabcDEF123';
  expect(terminalUzakAdresi(iyi)).toBe(iyi);
  for (const kotu of [
    undefined, 42, '', 'https://claude.ai/code', 'https://claude.ai/code/session_kisa', `https://claude.ai/code/session_${'a'.repeat(65)}`,
    'https://evil.example/code/session_011CUabcDEF123', 'http://claude.ai/code/session_011CUabcDEF123',
    'https://claude.ai.evil.example/code/session_011CUabcDEF123', 'https://u:p@claude.ai/code/session_011CUabcDEF123',
    'https://claude.ai:444/code/session_011CUabcDEF123', `${iyi}?x=1`, `${iyi}#a`, `${iyi}/`, `${iyi}\n`, ` ${iyi}`,
    'https://claude.ai/code/session_011CU-abc_DEF', 'https://claude.ai/code/../session_011CUabcDEF123',
  ]) expect(terminalUzakAdresi(kotu)).toBe(TERMINAL_UZAK_ADRES);
  const { olay, birak } = kur(() => ({}));
  const isle = isleyiciler.get(KANALLAR.terminalUzaktanAc);
  if (isle === undefined) throw new Error('kanal kayıtlı değil');
  expect(await isle(olay(), iyi)).toEqual({ ok: true });
  expect(openExternal).toHaveBeenLastCalledWith(iyi);
  expect(await isle(olay(), 'https://claude.ai/code/session_x?redirect=https://evil.example')).toEqual({ ok: true });
  expect(openExternal).toHaveBeenLastCalledWith(TERMINAL_UZAK_ADRES);
  expect(await isle(olay(null), iyi)).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
  expect(openExternal).toHaveBeenCalledTimes(2);
  birak();
});
