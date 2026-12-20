// main köprüsü birim testi: izinliMi (senderFrame/mainFrame/URL), modRev aktarımı ve temizlik.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import type { KayitliOlay, TerminalCercevesi } from '@ofis/contracts';
import { KANALLAR, type BaglantiDurumu, type OfisKoprusu } from '../src/ortak/kopru.js';
import { VekilHatasi, type HostVekili } from '../src/main/hostVekili.js';
import { TerminalKanali, type TerminalVekiliYuzu } from '../src/main/terminalKanali.js';
import { PRELOAD_KAYNAK_ONEKI } from '../src/preload/dogrulama.js';

type Isleyici = (olay: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
const isleyiciler = new Map<string, Isleyici>();
const preloadDinleyiciler = new Map<string, (...args: unknown[]) => void>();
const { terminalAc, openExternal, exposeInMainWorld, preloadInvoke, getPathForFile } = vi.hoisted(() => ({
  terminalAc: vi.fn((_komut: string, _args: string[], cb: (hata: Error | null) => void) => cb(null)),
  openExternal: vi.fn(() => Promise.resolve()),
  exposeInMainWorld: vi.fn(),
  preloadInvoke: vi.fn(),
  getPathForFile: vi.fn((f: File) => `/tmp/${f.name}`),
}));

vi.mock('node:child_process', () => ({ execFile: terminalAc }));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (kanal: string, fn: Isleyici) => { isleyiciler.set(kanal, fn); },
    removeHandler: (kanal: string) => { isleyiciler.delete(kanal); },
  },
  shell: { openExternal },
  contextBridge: { exposeInMainWorld },
  ipcRenderer: {
    invoke: preloadInvoke,
    on: (kanal: string, fn: (...args: unknown[]) => void) => { preloadDinleyiciler.set(kanal, fn); },
  },
  webUtils: { getPathForFile },
}));

const { kopruKur } = await import('../src/main/kopru.js');

function sahteWebContents(id: number, mainUrl: string) {
  const dinleyiciler = new Map<string, ((...args: unknown[]) => void)[]>();
  const send = vi.fn();
  const mainFrame = { url: mainUrl };
  const wc = {
    id,
    mainFrame,
    isDestroyed: () => false,
    send,
    once: (olay: string, fn: (...args: unknown[]) => void) => {
      dinleyiciler.set(olay, [...(dinleyiciler.get(olay) ?? []), fn]);
    },
    on: (olay: string, fn: (...args: unknown[]) => void) => {
      dinleyiciler.set(olay, [...(dinleyiciler.get(olay) ?? []), fn]);
    },
  };
  const tetikle = (olay: string, ...args: unknown[]) => {
    for (const fn of dinleyiciler.get(olay) ?? []) fn(...args);
  };
  return { wc: wc as unknown as WebContents, mainFrame, send, tetikle };
}

function olayOlustur(sender: WebContents, senderFrame: { url: string } | null): IpcMainInvokeEvent {
  return { sender, senderFrame } as unknown as IpcMainInvokeEvent;
}

describe('kopruKur — izinliMi ve modRev', () => {
  beforeEach(() => {
    isleyiciler.clear();
    terminalAc.mockClear();
    openExternal.mockClear();
  });

  const izinli = { tur: 'dosya', url: 'file:///App/dist/renderer/index.html' } as const;

  it('hesap.ekle komutunu yalnız veri dizinindeki gerçek .command dosyasından Terminal’de açar ve yolu döndürmez', async () => {
    const gecici = await mkdtemp(join(tmpdir(), 'ofis-hesap-terminal-'));
    const veri = join(gecici, 'veri');
    const komutlar = join(veri, 'hesaplar', 'komutlar');
    const komut = join(komutlar, 'giris.command');
    const disari = join(gecici, 'disari.command');
    const bag = join(komutlar, 'bag.command');
    const ana = sahteWebContents(1, izinli.url);
    const sonuc = { hesapId: 'claude-ek1', saglayici: 'claude', durum: 'girisBekliyor' };
    const cagir = vi.fn();
    const vekili = { cagir, durumDinle: vi.fn(() => () => undefined) } as unknown as HostVekili;
    const birak = kopruKur({ vekili, izinli, hedef: () => ana.wc, veri });
    try {
      await mkdir(komutlar, { recursive: true });
      await writeFile(komut, '', { mode: 0o700 });
      await writeFile(disari, '', { mode: 0o700 });
      await symlink(disari, bag);
      const params = { saglayici: 'claude', etiket: 'İş' };
      const handler = isleyiciler.get(KANALLAR.cagir)!;
      const gecerliOlay = olayOlustur(ana.wc, ana.mainFrame);

      for (const komutDosyasi of [disari, bag, 'giris.command', join(komutlar, 'yok.command'), join(komutlar, 'giris.txt')]) {
        cagir.mockResolvedValueOnce({ result: { ...sonuc, komutDosyasi }, modRev: 5 });
        expect(await handler(gecerliOlay, 'hesap.ekle', params)).toMatchObject({
          ok: false, hata: { kod: 'hesap_komut_yolu' }, modRev: 5,
        });
      }
      expect(terminalAc).not.toHaveBeenCalled();

      cagir.mockResolvedValueOnce({ result: { ...sonuc, komutDosyasi: komut }, modRev: 5 });
      expect(await handler(gecerliOlay, 'hesap.ekle', params)).toEqual({ ok: true, result: sonuc, modRev: 5 });
      expect(cagir).toHaveBeenLastCalledWith('hesap.ekle', params);
      expect(terminalAc).toHaveBeenCalledExactlyOnceWith(
        '/usr/bin/open', ['-a', '/System/Applications/Utilities/Terminal.app', await realpath(komut)], expect.any(Function),
      );
    } finally {
      birak();
      await rm(gecici, { recursive: true, force: true });
    }
  });

  it('alt çerçeve, yabancı WebContents, null senderFrame veya izinli olmayan URL reddedilir', async () => {
    const ana = sahteWebContents(1, 'file:///App/dist/renderer/index.html');
    const baska = sahteWebContents(2, 'file:///App/dist/renderer/index.html');
    const cagir = vi.fn();
    const vekili = {
      durum: { durum: 'bagli', hostVersion: '1', protocolVersion: 1 },
      cagir,
      abone: vi.fn(() => () => undefined),
      durumDinle: vi.fn(() => () => undefined),
      yenidenBaglan: vi.fn(),
    } as unknown as HostVekili;

    const birak = kopruKur({ vekili, izinli, hedef: () => ana.wc });
    const handler = isleyiciler.get(KANALLAR.cagir);
    if (handler === undefined) throw new Error('cagir handler yok');

    // Alt çerçeve (aynı URL olsa bile mainFrame değil).
    expect(await handler(olayOlustur(ana.wc, { url: izinli.url }), 'ofis.durum', {})).toMatchObject({
      ok: false,
      hata: { kod: 'yetkisiz' },
    });
    // senderFrame null.
    expect(await handler(olayOlustur(ana.wc, null), 'ofis.durum', {})).toMatchObject({
      ok: false,
      hata: { kod: 'yetkisiz' },
    });
    // Farklı WebContents.
    expect(await handler(olayOlustur(baska.wc, baska.mainFrame), 'ofis.durum', {})).toMatchObject({
      ok: false,
      hata: { kod: 'yetkisiz' },
    });
    // Ana çerçeve ama izinli olmayan URL.
    ana.mainFrame.url = 'https://saldirgan.example/';
    expect(await handler(olayOlustur(ana.wc, ana.mainFrame), 'ofis.durum', {})).toMatchObject({
      ok: false,
      hata: { kod: 'yetkisiz' },
    });
    expect(cagir).not.toHaveBeenCalled();
    birak();
  });

  it('cagir ve abone yanıt/olaylarında modRev korunur; sayfa yenilemesinde abonelik bırakılır', async () => {
    const ana = sahteWebContents(1, izinli.url);
    let aboneCb: ((olay: KayitliOlay, modRev: number) => void) | null = null;
    const aboneCik = vi.fn();
    const cagir = vi
      .fn()
      .mockResolvedValueOnce({ result: { lastEventId: 3 }, modRev: 2 })
      .mockRejectedValueOnce(new VekilHatasi('yetkisiz', 'ret', 5));

    const vekili = {
      durum: { durum: 'bagli', hostVersion: '1', protocolVersion: 1 },
      cagir,
      abone: vi.fn((_after: number, cb: (olay: KayitliOlay, modRev: number) => void) => {
        aboneCb = cb;
        return aboneCik;
      }),
      durumDinle: vi.fn(() => () => undefined),
      yenidenBaglan: vi.fn(),
    } as unknown as HostVekili;

    const birak = kopruKur({ vekili, izinli, hedef: () => ana.wc });
    const cagirHandler = isleyiciler.get(KANALLAR.cagir)!;
    const aboneHandler = isleyiciler.get(KANALLAR.abone)!;
    const gecerliOlay = olayOlustur(ana.wc, ana.mainFrame);

    expect(await cagirHandler(gecerliOlay, 'ofis.durum', {})).toEqual({
      ok: true,
      result: { lastEventId: 3 },
      modRev: 2,
    });
    expect(await cagirHandler(gecerliOlay, 'ofis.durum', {})).toEqual({
      ok: false,
      hata: { kod: 'yetkisiz', mesaj: 'ret' },
      modRev: 5,
    });

    expect(aboneHandler(gecerliOlay, 'a1', 3)).toEqual({ ok: true });
    const ornekOlay = { id: 4, type: 'text', provider: 'demo', accountId: 'h', runId: 'r', seq: 1, ts: 1, text: 'x' } as KayitliOlay;
    const cb = aboneCb as ((olay: KayitliOlay, modRev: number) => void) | null;
    cb?.(ornekOlay, 3);
    expect(ana.send).toHaveBeenCalledWith(KANALLAR.olay, 'a1', ornekOlay, 3);

    ana.tetikle('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(aboneCik).toHaveBeenCalledTimes(1);
    birak();
  });

  it('yalnız-main ve kanca.* metotları renderer’dan reddedilir', async () => {
    const ana = sahteWebContents(1, izinli.url);
    const cagir = vi.fn();
    const vekili = {
      durum: { durum: 'bagli', hostVersion: '1', protocolVersion: 1 },
      cagir,
      abone: vi.fn(() => () => undefined),
      durumDinle: vi.fn(() => () => undefined),
      yenidenBaglan: vi.fn(),
    } as unknown as HostVekili;

    const birak = kopruKur({ vekili, izinli, hedef: () => ana.wc });
    const handler = isleyiciler.get(KANALLAR.cagir)!;
    const gecerliOlay = olayOlustur(ana.wc, ana.mainFrame);

    for (const [method, params] of [
      ['bildirim.macSonuc', { outboxId: 'o1', yanit: 'aldim' }],
      ['bildirim.abone', {}],
      ['olay.abone', { afterEventId: 0 }],
      ['olay.aboneIptal', { abonelikId: 'sub-1' }],
      ['kanca.onayIste', {}],
      ['kanca.terminalOlay', {}],
      ['kanca.kalkanSor', {}],
    ] as const) {
      expect(await handler(gecerliOlay, method, params), method).toMatchObject({
        ok: false,
        hata: { kod: 'yetkisiz' },
      });
    }
    expect(cagir).not.toHaveBeenCalled();
    birak();
  });

  it('googleGirisAc yalnız https://accounts.google.com/ önekini sistem tarayıcısında açar; diğer URL’leri reddeder', async () => {
    const ana = sahteWebContents(1, izinli.url);
    const vekili = {
      durum: { durum: 'bagli', hostVersion: '1', protocolVersion: 1 },
      cagir: vi.fn(),
      abone: vi.fn(() => () => undefined),
      durumDinle: vi.fn(() => () => undefined),
      yenidenBaglan: vi.fn(),
    } as unknown as HostVekili;
    const birak = kopruKur({ vekili, izinli, hedef: () => ana.wc });
    const handler = isleyiciler.get(KANALLAR.googleGirisAc)!;
    const gecerliOlay = olayOlustur(ana.wc, ana.mainFrame);

    // Yetkisiz çerçeve reddedilir.
    expect(await handler(olayOlustur(ana.wc, null), 'https://accounts.google.com/o/oauth2/v2/auth')).toMatchObject({
      ok: false, hata: { kod: 'yetkisiz' },
    });

    // İzinli liste dışındaki tüm adresler reddedilir.
    for (const kotu of [
      'http://accounts.google.com/o/oauth2/v2/auth',
      'https://accounts.google.com.evil.example/o/oauth2/v2/auth',
      'https://accounts.google.com@evil.example/auth',
      'https://accounts.google.com:8443/o/oauth2/v2/auth',
      'https://evil.example/?next=https://accounts.google.com/',
      'https://google.com/',
      'file:///etc/passwd',
      'javascript:alert(1)',
      '',
    ]) {
      expect(await handler(gecerliOlay, kotu), kotu).toMatchObject({ ok: false, hata: { kod: 'url_reddedildi' } });
    }
    expect(openExternal).not.toHaveBeenCalled();

    const gecerliUrl = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc&response_type=code';
    expect(await handler(gecerliOlay, gecerliUrl)).toEqual({ ok: true });
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(gecerliUrl);
    birak();
  });
});

function sahteTerminalVekili() {
  let cerceveCb: ((c: Record<string, unknown>) => void) | null = null;
  let durumCb: ((d: BaglantiDurumu) => void) | null = null;
  const vekil: TerminalVekiliYuzu = {
    durum: { durum: 'bagli', hostVersion: '1', protocolVersion: 1 },
    baslat: vi.fn(), kapat: vi.fn(), yenidenBaglan: vi.fn(),
    cagir: vi.fn().mockResolvedValue({ result: { ok: true, nesil: 1, eksikGecmis: false }, modRev: 4 }),
    durumDinle: vi.fn((fn) => { durumCb = fn; return () => { durumCb = null; }; }),
    mainCercevesiDinle: vi.fn((fn) => { cerceveCb = fn; return () => { cerceveCb = null; }; }),
  };
  return { vekil, it: (c: Record<string, unknown>) => cerceveCb?.(c), durumIt: (d: BaglantiDurumu) => durumCb?.(d) };
}

describe('TerminalKanali ve preload terminal yüzeyi', () => {
  const izinli = { tur: 'dosya', url: 'file:///App/dist/renderer/index.html' } as const;
  const termId = '11111111-1111-4111-8111-111111111111';
  const sessionId = '22222222-2222-4222-8222-222222222222';
  const bosAnaVekil = () => ({ cagir: vi.fn(), durumDinle: vi.fn(() => () => undefined), yenidenBaglan: vi.fn() }) as unknown as HostVekili;

  beforeEach(() => {
    isleyiciler.clear(); preloadDinleyiciler.clear(); exposeInMainWorld.mockClear(); getPathForFile.mockClear();
  });

  it('terminal.* ikinci vekilden geçer; yanlış pencere ve eski modRev çerçevesi atılır', async () => {
    const ana = sahteWebContents(1, izinli.url);
    const baska = sahteWebContents(2, izinli.url);
    let aktifWc: WebContents = ana.wc;
    const anaVekil = bosAnaVekil();
    const term = sahteTerminalVekili();
    const terminalKanali = new TerminalKanali({ vekili: term.vekil, hedef: () => aktifWc, izinli });
    const birak = kopruKur({ vekili: anaVekil, izinli, hedef: () => aktifWc, terminalKanali });
    const handler = isleyiciler.get(KANALLAR.cagir)!;

    expect(await handler(olayOlustur(ana.wc, ana.mainFrame), 'terminal.abone', { termId })).toEqual({
      ok: true, result: { ok: true, nesil: 1, eksikGecmis: false }, modRev: 4,
    });
    expect(anaVekil.cagir).not.toHaveBeenCalled();
    expect(term.vekil.cagir).toHaveBeenCalledWith('terminal.abone', { termId });

    const veri: TerminalCercevesi = { tur: 'terminal.veri', termId, nesil: 1, seq: 1, veri: 'YWJj', modRev: 4 };
    const eski: TerminalCercevesi = { tur: 'terminal.veri', termId, nesil: 1, seq: 2, veri: 'YWJj', modRev: 3 };
    const sahne: TerminalCercevesi = { tur: 'terminal.sahne', termId, olay: { olay: 'SessionStart', sessionId } };
    term.it(veri); term.it(eski); term.it(sahne);
    expect(ana.send).toHaveBeenCalledTimes(2);
    expect(ana.send).toHaveBeenNthCalledWith(1, KANALLAR.terminal, veri);
    expect(ana.send).toHaveBeenNthCalledWith(2, KANALLAR.terminal, sahne);
    // Yanlış pencere veya izinli olmayan URL çerçeve almaz.
    aktifWc = baska.wc;
    term.it({ tur: 'terminal.durum', termId, nesil: 1, durum: 'bitti', cikisKodu: 0, modRev: 5 });
    expect(ana.send).toHaveBeenCalledTimes(2);
    expect(baska.send).not.toHaveBeenCalled();
    aktifWc = ana.wc;
    ana.mainFrame.url = 'https://saldirgan.example/';
    term.it({ tur: 'terminal.durum', termId, nesil: 1, durum: 'bitti', cikisKodu: 0, modRev: 5 });
    expect(ana.send).toHaveBeenCalledTimes(2);
    birak(); terminalKanali.kapat();
  });

  it('terminal.onay yalnız abonelik sahibi pencereyle eşleşir; yenileme/kapanış host aboneliğini bırakır', async () => {
    const ana = sahteWebContents(1, izinli.url);
    const baska = sahteWebContents(2, izinli.url);
    let aktifWc: WebContents = ana.wc;
    const term = sahteTerminalVekili();
    const terminalKanali = new TerminalKanali({ vekili: term.vekil, hedef: () => aktifWc, izinli });
    const birak = kopruKur({ vekili: bosAnaVekil(), izinli, hedef: () => aktifWc, terminalKanali });
    const handler = isleyiciler.get(KANALLAR.cagir)!;
    // Abonelik olmadan ACK reddedilir.
    expect(await handler(olayOlustur(ana.wc, ana.mainFrame), 'terminal.onay', { termId, seq: 1 })).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    expect(term.vekil.cagir).not.toHaveBeenCalled();
    await handler(olayOlustur(ana.wc, ana.mainFrame), 'terminal.abone', { termId });
    expect(await handler(olayOlustur(ana.wc, ana.mainFrame), 'terminal.onay', { termId, seq: 1 })).toMatchObject({ ok: true });
    // Başka pencerenin ACK'si reddedilir.
    aktifWc = baska.wc;
    expect(await handler(olayOlustur(baska.wc, baska.mainFrame), 'terminal.onay', { termId, seq: 2 })).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    // Yeniden yükleme ve kapanış abonelikleri temizler, host soketini yeniler.
    aktifWc = ana.wc;
    ana.tetikle('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(term.vekil.yenidenBaglan).toHaveBeenCalledTimes(1);
    term.it({ tur: 'terminal.veri', termId, nesil: 1, seq: 3, veri: 'YWJj' });
    expect(ana.send).not.toHaveBeenCalled();
    expect(await handler(olayOlustur(ana.wc, ana.mainFrame), 'terminal.onay', { termId, seq: 3 })).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    await handler(olayOlustur(ana.wc, ana.mainFrame), 'terminal.abone', { termId });
    ana.tetikle('destroyed');
    expect(term.vekil.yenidenBaglan).toHaveBeenCalledTimes(2);
    birak(); terminalKanali.kapat();
  });

  it('preload terminalDinle ve dosyaYolu köprülerini açar', async () => {
    const eskiArgv = process.argv;
    const pencere: { top?: unknown; location: { href: string } } = { location: { href: izinli.url } };
    pencere.top = pencere;
    Object.defineProperty(globalThis, 'window', { value: pencere, configurable: true, writable: true });
    process.argv = ['electron', `${PRELOAD_KAYNAK_ONEKI}dosya:${izinli.url}`];
    try {
      vi.resetModules();
      await import('../src/preload/index.js');
      const kopru = exposeInMainWorld.mock.calls[0]?.[1] as OfisKoprusu;
      const alinan: TerminalCercevesi[] = [];
      const birak = kopru.terminalDinle?.((c) => alinan.push(c));
      const veri: TerminalCercevesi = { tur: 'terminal.veri', termId, nesil: 1, seq: 1, veri: 'YWJj' };
      preloadDinleyiciler.get(KANALLAR.terminal)?.({}, { tur: 'gecersiz' });
      preloadDinleyiciler.get(KANALLAR.terminal)?.({}, veri);
      expect(alinan).toEqual([veri]);
      birak?.();
      preloadDinleyiciler.get(KANALLAR.terminal)?.({}, veri);
      expect(alinan).toHaveLength(1);
      const dosya = new File(['x'], 'ekran.png', { type: 'image/png' });
      expect(kopru.dosyaYolu?.(dosya)).toBe('/tmp/ekran.png');
      expect(getPathForFile).toHaveBeenCalledExactlyOnceWith(dosya);
      expect(kopru.dosyaYolu?.(null as unknown as File)).toBe('');
    } finally {
      process.argv = eskiArgv;
      delete (globalThis as { window?: unknown }).window;
    }
  });
});
