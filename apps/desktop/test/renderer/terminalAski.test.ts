// @vitest-environment jsdom
// Arka plan tasarrufu: belge 5 sn gizli → `terminal.birak`, görününce `terminal.abone {sonSeq}`; WebGL yalnız görünür
// panelde; bellek baskısında yeni xterm geçmişi kısa. Seq/ACK ve kayıt perdesi davranışı korunur.
import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KaynakKademesi } from '@ofis/contracts';
import { OfisBaglamiNesnesi, type OfisBaglami } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { BellekKademeBaglami } from '../../src/renderer/durum/kaynakDurumu.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { kurumListesi, TUMU } from '../../src/renderer/ortak/kurumlar.js';
import { ASKI_BEKLEME_MS, belgeAskisiniIzle } from '../../src/renderer/sekmeler/terminal/belgeAskisi.js';
import { KabukPaneli } from '../../src/renderer/sekmeler/terminal/KabukPaneli.js';
import { TerminalPaneli, type TerminalSekmesi } from '../../src/renderer/sekmeler/terminal/TerminalPaneli.js';
import { TerminalBaglantisi } from '../../src/renderer/sekmeler/terminal/xtermBagla.js';
import { WebglYoneticisi, type XtermSecenekleri } from '../../src/renderer/sekmeler/terminal/xtermKur.js';
import { sahteKopru, sahteYuzey, type Isleyici, type SahteKopru, type SahteYuzey } from './yardimci.js';

vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));

const TERM = '11111111-1111-4111-8111-111111111111';
const OTURUM = '22222222-2222-4222-8222-222222222222';
const b64 = (s: string) => btoa(s);
const veri = (seq: number, metin: string) => ({ tur: 'terminal.veri' as const, termId: TERM, nesil: 1, seq, veri: b64(metin) });
const cagrilar = (k: SahteKopru, m: string) => k.cagrilar.filter((c) => c.method === m).map((c) => c.params);

let gorunurluk: DocumentVisibilityState = 'visible';
beforeEach(() => {
  gorunurluk = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => gorunurluk });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
function belgeyi(durum: DocumentVisibilityState) {
  gorunurluk = durum;
  document.dispatchEvent(new Event('visibilitychange'));
}

function baglantiKur(abone?: Isleyici) {
  const kopru = sahteKopru({
    'terminal.abone': abone ?? (() => ({ ok: true, nesil: 1, eksikGecmis: false })),
    'terminal.birak': () => ({ ok: true }),
    'terminal.onay': () => ({ ok: true }),
    'terminal.boyut': () => ({ ok: true }),
  });
  const yuzey = sahteYuzey();
  const eksik: boolean[] = [];
  const b = new TerminalBaglantisi({
    termId: TERM, yuzey, istemci: new RpcIstemcisi(kopru), durumDegisti: () => undefined, eksikDegisti: (e) => eksik.push(e), bildir: () => undefined,
  });
  return { kopru, yuzey, b, eksik };
}

describe('belgeAskisiniIzle', () => {
  it('5 sn kesintisiz gizlilikte askıya alır; kısa gizlenme dokunmaz; görününce sürdürür', () => {
    vi.useFakeTimers();
    const olaylar: boolean[] = [];
    const cik = belgeAskisiniIzle((a) => olaylar.push(a));
    belgeyi('hidden');
    vi.advanceTimersByTime(ASKI_BEKLEME_MS - 1);
    belgeyi('visible');
    vi.advanceTimersByTime(ASKI_BEKLEME_MS * 2);
    expect(olaylar).toEqual([]);

    belgeyi('hidden');
    vi.advanceTimersByTime(ASKI_BEKLEME_MS);
    expect(olaylar).toEqual([true]);
    belgeyi('hidden');
    vi.advanceTimersByTime(ASKI_BEKLEME_MS);
    expect(olaylar).toEqual([true]);
    belgeyi('visible');
    expect(olaylar).toEqual([true, false]);
    cik();
    belgeyi('hidden');
    vi.advanceTimersByTime(ASKI_BEKLEME_MS);
    expect(olaylar).toEqual([true, false]);
  });

  it('kurulurken belge gizliyse sayaç hemen başlar; söküm sayacı iptal eder', () => {
    vi.useFakeTimers();
    gorunurluk = 'hidden';
    const olaylar: boolean[] = [];
    const cik = belgeAskisiniIzle((a) => olaylar.push(a));
    vi.advanceTimersByTime(ASKI_BEKLEME_MS);
    expect(olaylar).toEqual([true]);
    cik();
    const olaylar2: boolean[] = [];
    const cik2 = belgeAskisiniIzle((a) => olaylar2.push(a));
    cik2();
    vi.advanceTimersByTime(ASKI_BEKLEME_MS);
    expect(olaylar2).toEqual([]);
  });
});

describe('TerminalBaglantisi.askiya', () => {
  it('askıda birak çağrılır, çerçeve ve ACK yok; görününce son seq ile yeniden abone', async () => {
    const k = baglantiKur();
    k.b.kayitModu(false);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(1));
    k.b.cerceve(veri(1, 'a'));
    k.b.cerceve(veri(2, 'b'));
    k.yuzey.yazilanlar[0]?.bitti();
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.onay')).toEqual([{ termId: TERM, seq: 1 }]));

    k.b.askiya(true);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.birak')).toEqual([{ termId: TERM }]));
    // Askıdan önce kuyruğa giren yazım tamamlansa da ACK gitmez (abonelik bırakıldı).
    k.yuzey.yazilanlar[1]?.bitti();
    k.b.cerceve(veri(3, 'c'));
    await Promise.resolve();
    expect(k.yuzey.yazilanlar.map((y) => y.metin)).toEqual(['a', 'b']);
    expect(cagrilar(k.kopru, 'terminal.onay')).toHaveLength(1);
    // Askıda geri çekilmeli yeniden deneme ve kayıp kontrolü abone açmaz.
    await k.b.abone();
    expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(1);

    k.b.askiya(false);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(2));
    expect(cagrilar(k.kopru, 'terminal.abone')[1]).toEqual({ termId: TERM, sonSeq: 2 });
    k.b.cerceve(veri(3, 'c'));
    expect(k.yuzey.yazilanlar.map((y) => y.metin)).toEqual(['a', 'b', 'c']);
    expect(k.eksik).not.toContain(true);
  });

  it('halka taştıysa dönüşte eksik geçmiş uyarısı', async () => {
    let n = 0;
    const k = baglantiKur(() => ({ ok: true, nesil: 1, eksikGecmis: (n += 1) > 1 }));
    k.b.kayitModu(false);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(1));
    k.b.cerceve(veri(1, 'a'));
    k.b.askiya(true);
    k.b.askiya(false);
    await vi.waitFor(() => expect(k.eksik).toContain(true));
    expect(cagrilar(k.kopru, 'terminal.abone')[1]).toEqual({ termId: TERM, sonSeq: 1 });
  });

  it('uçuştaki abone yanıtı askıda yok sayılır; hiç abone olmadıysa birak çağrılmaz', async () => {
    let coz: (v: unknown) => void = () => undefined;
    const k = baglantiKur(() => new Promise((r) => { coz = r; }));
    k.b.askiya(true);
    expect(cagrilar(k.kopru, 'terminal.birak')).toHaveLength(0);
    k.b.askiya(false);
    k.b.kayitModu(false);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(1));
    k.b.askiya(true);
    coz({ ok: true, nesil: 1, eksikGecmis: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(k.eksik).not.toContain(true);
    expect(cagrilar(k.kopru, 'terminal.birak')).toHaveLength(1);
  });

  it('askıdayken kayıt perdesi kalkarsa abone olunmaz; askı bitince sonSeq’siz tam akış', async () => {
    const k = baglantiKur();
    k.b.kayitModu(false);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(1));
    k.b.cerceve(veri(1, 'a'));
    k.b.askiya(true);
    k.b.kayitModu(true);
    k.b.kayitModu(false);
    await Promise.resolve();
    expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(1);
    k.b.askiya(false);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(2));
    expect(cagrilar(k.kopru, 'terminal.abone')[1]).toEqual({ termId: TERM });
  });
});

describe('WebglYoneticisi', () => {
  it('görünürde yükler, gizlide bırakır; bağlam kaybından sonra sonraki görünürlükte yeniden dener', () => {
    const kurulan: { dispose: ReturnType<typeof vi.fn> }[] = [];
    const y = new WebglYoneticisi(() => {
      const a = { dispose: vi.fn() };
      kurulan.push(a);
      return a;
    });
    y.gorunurluk(true);
    y.gorunurluk(true);
    expect(kurulan).toHaveLength(1);
    expect(y.yuklu).toBe(true);
    y.gorunurluk(false);
    expect(kurulan[0]?.dispose).toHaveBeenCalledOnce();
    expect(y.yuklu).toBe(false);
    y.gorunurluk(true);
    expect(kurulan).toHaveLength(2);
    // Bağlam kaybı: yalnız etkin addon bırakılır; eski addon için çağrı yok sayılır.
    y.birak(kurulan[0] as { dispose(): void });
    expect(y.yuklu).toBe(true);
    y.birak(kurulan[1] as { dispose(): void });
    expect(y.yuklu).toBe(false);
    y.gorunurluk(true);
    expect(kurulan).toHaveLength(3);
  });

  it('WebGL yoksa (kurucu null) DOM çizicide kalır ve hata vermez', () => {
    const y = new WebglYoneticisi(() => null);
    y.gorunurluk(true);
    expect(y.yuklu).toBe(false);
    y.gorunurluk(false);
  });
});

const sekme: TerminalSekmesi = { termId: TERM, sessionId: OTURUM, hedef: { tur: 'proje', projeId: 'p', ad: 'P' }, hesapId: 'claude-is', baslik: 'iş' };

function panelKur(kademe: KaynakKademesi, gorunur: boolean, kabuk = false) {
  const kopru = sahteKopru({
    'terminal.abone': () => ({ ok: true, nesil: 1, eksikGecmis: false }),
    'terminal.birak': () => ({ ok: true }),
    'terminal.onay': () => ({ ok: true }),
    'terminal.boyut': () => ({ ok: true }),
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  const gorunurlukler: boolean[] = [];
  const secenekler: (XtermSecenekleri | undefined)[] = [];
  let yuzey: SahteYuzey | null = null;
  const yuzeyKur = (_kap: HTMLElement, _yeniSatir: () => void, secenek?: XtermSecenekleri) => {
    secenekler.push(secenek);
    const y = sahteYuzey();
    y.gorunurluk = (g) => { gorunurlukler.push(g); };
    return (yuzey = y);
  };
  const baglam: OfisBaglami = {
    istemci: new RpcIstemcisi(kopru), olaylar: new OlayDeposu(), kayitModu: false, kurum: TUMU, kurumlar: kurumListesi(new Map()),
    secKurum: () => undefined, kurumBildir: () => undefined,
  };
  const panel = (g: boolean) => createElement(OfisBaglamiNesnesi.Provider, { value: baglam },
    createElement(BellekKademeBaglami.Provider, { value: kademe }, kabuk
      ? createElement(KabukPaneli, { sekme: { termId: TERM, hedef: sekme.hedef, baslik: 'zsh' }, gorunur: g, odak: 0, yenidenAc: () => undefined, yuzeyKur })
      : createElement(TerminalPaneli, { sekme, gorunur: g, odak: 0, surdur: () => undefined, tekrarAc: () => undefined, yuzeyKur })));
  const r = render(panel(gorunur));
  return { kopru, gorunurlukler, secenekler, yuzey: () => yuzey, yeniden: (g: boolean) => r.rerender(panel(g)) };
}

describe('paneller: geçmiş uzunluğu, WebGL görünürlüğü ve belge askısı', () => {
  it.each([['normal', 10_000], ['uyari', 2_000], ['kritik', 2_000]] as const)('bellek %s iken yeni xterm geçmişi %i', (kademe, satir) => {
    const p = panelKur(kademe, true);
    expect(p.secenekler).toEqual([{ scrollback: satir }]);
  });

  it('kabuk paneli de kısa geçmişle açılır', () => {
    const p = panelKur('uyari', true, true);
    expect(p.secenekler).toEqual([{ scrollback: 2_000 }]);
  });

  it('görünmeyen sekme WebGL’i bırakır, seçilince yeniden yükler', () => {
    const p = panelKur('normal', false);
    expect(p.gorunurlukler.at(-1)).toBe(false);
    expect(p.gorunurlukler).not.toContain(true);
    p.yeniden(true);
    expect(p.gorunurlukler.at(-1)).toBe(true);
    p.yeniden(false);
    expect(p.gorunurlukler.at(-1)).toBe(false);
  });

  it.each([false, true])('belge 5 sn gizli kalınca birak, görününce sonSeq ile abone (kabuk: %s)', async (kabuk) => {
    vi.useFakeTimers();
    const p = panelKur('normal', true, kabuk);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(cagrilar(p.kopru, 'terminal.abone')).toEqual([{ termId: TERM }]);
    act(() => p.kopru.terminalGonder(veri(1, 'a')));
    act(() => belgeyi('hidden'));
    await act(async () => { await vi.advanceTimersByTimeAsync(ASKI_BEKLEME_MS); });
    expect(cagrilar(p.kopru, 'terminal.birak')).toEqual([{ termId: TERM }]);
    act(() => belgeyi('visible'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(cagrilar(p.kopru, 'terminal.abone')).toEqual([{ termId: TERM }, { termId: TERM, sonSeq: 1 }]);
    expect(p.yuzey()?.yazilanlar.map((y) => y.metin)).toEqual(['a']);
  });
});
