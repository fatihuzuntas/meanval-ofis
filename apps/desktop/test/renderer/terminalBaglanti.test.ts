// @vitest-environment jsdom
// Gömülü terminal bağlantısı (xtermBagla): seq süzgeci, yazım sonrası onay, girdi birleştirme, kayıt perdesi, görsel ekleme.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TERMINAL_VERI_BAYT } from '@ofis/contracts';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import {
  girisOlaylariniBagla, kabukTirnak, TerminalBaglantisi, utf8Parcala, type TerminalPanelDurumu,
} from '../../src/renderer/sekmeler/terminal/xtermBagla.js';
import { SahteHata, sahteKopru, sahteYuzey, type SahteKopru } from './yardimci.js';

// Gerçek xterm jsdom'da çizemez; bağlantı sahte yüzeyle sınanır.
vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));

const TERM = '11111111-1111-4111-8111-111111111111';
const b64 = (s: string) => btoa(s);

function kur(isleyiciler: Parameters<typeof sahteKopru>[0] = {}) {
  const kopru = sahteKopru({
    'terminal.abone': () => ({ ok: true, nesil: 1, eksikGecmis: false }),
    'terminal.onay': () => ({ ok: true }),
    'terminal.yaz': () => ({ ok: true }),
    'terminal.boyut': () => ({ ok: true }),
    'terminal.ekle': () => ({ ok: true }),
    ...isleyiciler,
  });
  const yuzey = sahteYuzey();
  const durumlar: TerminalPanelDurumu[] = [];
  const eksik: boolean[] = [];
  const mesajlar: (string | null)[] = [];
  const b = new TerminalBaglantisi({
    termId: TERM, yuzey, istemci: new RpcIstemcisi(kopru),
    durumDegisti: (d) => durumlar.push(d), eksikDegisti: (e) => eksik.push(e), bildir: (m) => mesajlar.push(m),
  });
  return { kopru, yuzey, b, durumlar, eksik, mesajlar };
}

const cagrilar = (k: SahteKopru, m: string) => k.cagrilar.filter((c) => c.method === m).map((c) => c.params);
const veri = (seq: number, metin: string, termId = TERM, nesil = 1) => ({ tur: 'terminal.veri' as const, termId, nesil, seq, veri: b64(metin) });

afterEach(() => vi.useRealTimers());

describe('TerminalBaglantisi akışı', () => {
  let k: ReturnType<typeof kur>;
  beforeEach(async () => {
    k = kur();
    k.b.kayitModu(false);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(1));
  });

  it('perde kalkınca sonSeq olmadan abone olur', () => {
    expect(cagrilar(k.kopru, 'terminal.abone')[0]).toEqual({ termId: TERM });
  });

  it('seq <= son olan çerçeveyi atar, başka terminalin çerçevesini yok sayar', () => {
    k.b.cerceve(veri(1, 'a'));
    k.b.cerceve(veri(2, 'b'));
    k.b.cerceve(veri(2, 'b-tekrar'));
    k.b.cerceve(veri(1, 'eski'));
    k.b.cerceve(veri(3, 'yabanci', '22222222-2222-4222-8222-222222222222'));
    expect(k.yuzey.yazilanlar.map((y) => y.metin)).toEqual(['a', 'b']);
    expect(k.eksik).not.toContain(true);
  });

  it('onay yalnız xterm yazım geri çağrısından sonra gider', async () => {
    k.b.cerceve(veri(5, 'merhaba'));
    await Promise.resolve();
    expect(cagrilar(k.kopru, 'terminal.onay')).toHaveLength(0);
    k.yuzey.yazilanlar[0]?.bitti();
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.onay')).toEqual([{ termId: TERM, seq: 5 }]));
  });

  it('seq atlaması eksik geçmiş sayılır; yeniden abone son seq ile', async () => {
    k.b.cerceve(veri(1, 'a'));
    k.b.cerceve(veri(4, 'd'));
    expect(k.eksik).toContain(true);
    await k.b.abone();
    expect(cagrilar(k.kopru, 'terminal.abone')[1]).toEqual({ termId: TERM, sonSeq: 4 });
  });

  it('durum çerçevesi bildirilir, xterm kapatılmaz', () => {
    k.b.cerceve({ tur: 'terminal.durum', termId: TERM, nesil: 1, durum: 'guvenReddi' });
    expect(k.durumlar).toEqual(['guvenReddi']);
    expect(k.yuzey.sifirlama).toBe(1); // yalnız perde kalkarkenki temizlik
  });

  it.each(['durum', 'veri'])('yeni neslin ilk %s çerçevesi akışı yeniler ve eski ACK düşer', async (tur) => {
    k.b.cerceve(veri(8, 'eski'));
    const oncekiYazim = k.yuzey.yazilanlar[0];
    k.kopru.isleyiciler['terminal.abone'] = () => ({ ok: true, nesil: 2, eksikGecmis: false });
    if (tur === 'durum') k.b.cerceve({ tur: 'terminal.durum', termId: TERM, nesil: 2, durum: 'canli' });
    k.b.cerceve(veri(1, 'yeni', TERM, 2));
    k.b.cerceve(veri(9, 'geciken'));
    k.b.cerceve({ tur: 'terminal.durum', termId: TERM, nesil: 1, durum: 'bitti' });
    oncekiYazim?.bitti();
    expect(k.yuzey.sifirlama).toBe(2);
    expect(k.yuzey.yazilanlar.map((y) => y.metin)).toEqual(['eski', 'yeni']);
    expect(k.durumlar).not.toContain('bitti');
    expect(cagrilar(k.kopru, 'terminal.abone')).toEqual([{ termId: TERM }, { termId: TERM }]);
    expect(cagrilar(k.kopru, 'terminal.onay')).toEqual([]);
    k.yuzey.yazilanlar.at(-1)?.bitti();
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.onay')).toEqual([{ termId: TERM, seq: 1 }]));
  });

  it('girdi 16 ms içinde birleştirilir; sıra korunur', async () => {
    vi.useFakeTimers();
    k.b.girdi('l');
    k.b.girdi('s');
    k.b.girdi('\r');
    expect(cagrilar(k.kopru, 'terminal.yaz')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(16);
    expect(cagrilar(k.kopru, 'terminal.yaz')).toEqual([{ termId: TERM, veri: 'ls\r' }]);
  });

  it('64 KiB üstü girdi bölünerek ve hemen gönderilir', async () => {
    const buyuk = 'ğ'.repeat(TERMINAL_VERI_BAYT / 2 + 10);
    k.b.girdi(buyuk);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.yaz')).toHaveLength(2));
    const parcalar = cagrilar(k.kopru, 'terminal.yaz').map((p) => (p as { veri: string }).veri);
    expect(parcalar.join('')).toBe(buyuk);
    for (const p of parcalar) expect(new TextEncoder().encode(p).byteLength).toBeLessThanOrEqual(TERMINAL_VERI_BAYT);
  });

  it('boyut beklenir ve aynı boyut yinelenmez', async () => {
    vi.useFakeTimers();
    k.b.boyut(80, 24);
    k.b.boyut(120, 40);
    await vi.advanceTimersByTimeAsync(100);
    k.b.boyut(120, 40);
    await vi.advanceTimersByTimeAsync(100);
    expect(cagrilar(k.kopru, 'terminal.boyut')).toEqual([{ termId: TERM, cols: 120, rows: 40 }]);
  });

  it('kayıt modunda ekran sıfırlanır, çerçeve işlenmez, girdi gönderilmez; kapanınca sonSeq\'siz yeniden abone', async () => {
    k.b.cerceve(veri(1, 'gizli-olmayan'));
    k.b.kayitModu(true);
    expect(k.yuzey.sifirlama).toBe(2);
    k.b.cerceve(veri(2, 'kayitta'));
    k.b.girdi('x');
    k.b.boyut(90, 30);
    await new Promise((r) => setTimeout(r, 120));
    expect(k.yuzey.yazilanlar.map((y) => y.metin)).toEqual(['gizli-olmayan']);
    expect(cagrilar(k.kopru, 'terminal.yaz')).toHaveLength(0);
    expect(cagrilar(k.kopru, 'terminal.boyut')).toHaveLength(0);
    k.b.kayitModu(false);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(2));
    expect(cagrilar(k.kopru, 'terminal.abone')[1]).toEqual({ termId: TERM });
    k.b.cerceve(veri(1, 'yeniden'));
    expect(k.yuzey.yazilanlar.at(-1)?.metin).toBe('yeniden');
    k.yuzey.yazilanlar.at(-1)?.bitti();
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.onay')).toContainEqual({ termId: TERM, seq: 1 }));
  });
});

describe('tam akış sonrası zorla yeniden çizim', () => {
  const boyutlar = (k: ReturnType<typeof kur>) => cagrilar(k.kopru, 'terminal.boyut');

  it('tam abonelikten 300 ms sonra rows-1 ve gerçek boyut; ardından aynı boyut yinelenmez', async () => {
    vi.useFakeTimers();
    const k = kur();
    k.b.kayitModu(false);
    await vi.advanceTimersByTimeAsync(299);
    expect(boyutlar(k)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(5);
    expect(boyutlar(k)).toEqual([{ termId: TERM, cols: 100, rows: 29 }, { termId: TERM, cols: 100, rows: 30 }]);
    k.b.boyut(100, 30);
    await vi.advanceTimersByTimeAsync(100);
    expect(boyutlar(k)).toHaveLength(2);
  });

  it('sonSeq ile artımlı abonelikte yeniden çizim yok', async () => {
    vi.useFakeTimers();
    const k = kur();
    k.b.kayitModu(false);
    await vi.advanceTimersByTimeAsync(400);
    k.b.cerceve(veri(1, 'a'));
    await k.b.abone();
    expect(cagrilar(k.kopru, 'terminal.abone').at(-1)).toEqual({ termId: TERM, sonSeq: 1 });
    await vi.advanceTimersByTimeAsync(400);
    expect(boyutlar(k)).toHaveLength(2);
  });

  it('kapanış ve kayıt modu bekleyen yeniden çizimi iptal eder', async () => {
    vi.useFakeTimers();
    const k = kur();
    k.b.kayitModu(false);
    await vi.advanceTimersByTimeAsync(100);
    k.b.kapat();
    const g = kur();
    g.b.kayitModu(false);
    await vi.advanceTimersByTimeAsync(100);
    g.b.kayitModu(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(boyutlar(k)).toHaveLength(0);
    expect(boyutlar(g)).toHaveLength(0);
  });

  it('yeni neslin tam aboneliği de yeniden çizer', async () => {
    vi.useFakeTimers();
    const k = kur();
    k.b.kayitModu(false);
    await vi.advanceTimersByTimeAsync(400);
    k.kopru.isleyiciler['terminal.abone'] = () => ({ ok: true, nesil: 2, eksikGecmis: false });
    k.b.cerceve(veri(1, 'yeni', TERM, 2));
    await vi.advanceTimersByTimeAsync(400);
    expect(cagrilar(k.kopru, 'terminal.abone')).toEqual([{ termId: TERM }, { termId: TERM }]);
    expect(boyutlar(k).slice(-2)).toEqual([{ termId: TERM, cols: 100, rows: 29 }, { termId: TERM, cols: 100, rows: 30 }]);
  });

  it('gizli panelde çizim bekler; ilk görünürlükte sarsarak çizilir', async () => {
    vi.useFakeTimers();
    const k = kur();
    k.b.gorunurluk(false);
    k.b.kayitModu(false);
    await vi.advanceTimersByTimeAsync(400);
    expect(boyutlar(k)).toHaveLength(0);
    k.b.gorunurluk(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(boyutlar(k)).toEqual([{ termId: TERM, cols: 100, rows: 29 }, { termId: TERM, cols: 100, rows: 30 }]);
    k.b.gorunurluk(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(boyutlar(k)).toHaveLength(2);
  });

  it('boyut bilinmiyorsa bekler; ilk boyut bildirimi düz değil sarsarak gider', async () => {
    vi.useFakeTimers();
    const k = kur();
    k.yuzey.sigdir = () => null;
    k.b.kayitModu(false);
    await vi.advanceTimersByTimeAsync(400);
    k.b.gorunurluk(true);
    expect(boyutlar(k)).toHaveLength(0);
    k.b.boyut(100, 30);
    await vi.advanceTimersByTimeAsync(100);
    expect(boyutlar(k)).toEqual([{ termId: TERM, cols: 100, rows: 29 }, { termId: TERM, cols: 100, rows: 30 }]);
  });

  it('bekleyen çizim kapanış, kayıt modu ve yeni nesille düşer', async () => {
    vi.useFakeTimers();
    const ks = [kur(), kur(), kur()];
    for (const k of ks) { k.b.gorunurluk(false); k.b.kayitModu(false); }
    await vi.advanceTimersByTimeAsync(400);
    ks[0]?.b.kapat();
    ks[1]?.b.kayitModu(true);
    // Yeni nesil: bekleyen düşer; yeni tam abonelik görünmezken yine bekler.
    if (ks[2] !== undefined) ks[2].kopru.isleyiciler['terminal.abone'] = () => ({ ok: true, nesil: 2, eksikGecmis: false });
    ks[2]?.b.cerceve(veri(1, 'yeni', TERM, 2));
    await vi.advanceTimersByTimeAsync(400);
    for (const k of ks.slice(0, 2)) k.b.gorunurluk(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(ks.slice(0, 2).map((k) => boyutlar(k).length)).toEqual([0, 0]);
    // Nesil değişimindeki düz boyut kalır; eski bekleyen sarsma gitmez.
    expect(boyutlar(ks[2] as ReturnType<typeof kur>)).toEqual([{ termId: TERM, cols: 100, rows: 30 }]);
  });
});

describe('TerminalBaglantisi görsel ve yapıştırma', () => {
  it('Cmd+V görseli: ek.yukle → terminal.ekle; metin yapıştırma xterm\'e kalır', async () => {
    const k = kur({ 'ek.yukle': (p) => ({ ekId: (p as { ekId: string }).ekId, sonrakiSira: 1, tamamlandi: true }) });
    k.b.kayitModu(false);
    const kap = document.createElement('div');
    const cik = girisOlaylariniBagla(kap, k.b);
    const gorsel = new File([new Uint8Array(10)], 'ekran.png', { type: 'image/png' });
    const olay = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    Object.defineProperty(olay, 'clipboardData', { value: { files: [gorsel] } });
    kap.dispatchEvent(olay);
    expect(olay.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.ekle')).toHaveLength(1));
    const sira = k.kopru.cagrilar.map((c) => c.method).filter((m) => m === 'ek.yukle' || m === 'terminal.ekle');
    expect(sira).toEqual(['ek.yukle', 'terminal.ekle']);
    const ekId = (cagrilar(k.kopru, 'ek.yukle')[0] as { ekId: string }).ekId;
    expect(cagrilar(k.kopru, 'terminal.ekle')[0]).toEqual({ termId: TERM, ekId });

    const metinOlayi = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(metinOlayi, 'clipboardData', { value: { files: [] } });
    kap.dispatchEvent(metinOlayi);
    expect(metinOlayi.defaultPrevented).toBe(false);
    cik();
  });

  it('kayıt modunda görsel yüklenmez', async () => {
    const k = kur({ 'ek.yukle': () => ({ ekId: 'x', sonrakiSira: 1, tamamlandi: true }) });
    await k.b.gorselEkle(new File([new Uint8Array(4)], 'a.png', { type: 'image/png' }));
    expect(cagrilar(k.kopru, 'ek.yukle')).toHaveLength(0);
  });

  it('görsel olmayan bırakılan dosyanın yolu tırnaklanıp yapıştırılır', () => {
    const k = kur();
    k.b.kayitModu(false);
    const kap = document.createElement('div');
    const f = new File(['x'], 'not defteri.txt', { type: 'text/plain' });
    girisOlaylariniBagla(kap, k.b, () => "/Users/f/Belgeler/not defteri's.txt");
    const olay = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(olay, 'dataTransfer', { value: { types: ['Files'], files: [f] } });
    kap.dispatchEvent(olay);
    expect(k.yuzey.yapistirilan).toEqual([`'/Users/f/Belgeler/not defteri'\\''s.txt' `]);
  });

  it('kabukta bırakılan görsel yüklenmez, yolu yapışır; ⌘V görseli PTY\'ye bırakılır', () => {
    const k = kur();
    k.b.kayitModu(false);
    const kap = document.createElement('div');
    const gorsel = new File([new Uint8Array(10)], 'ekran.png', { type: 'image/png' });
    girisOlaylariniBagla(kap, k.b, () => '/Users/f/Desktop/ekran.png', true);
    const birak = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(birak, 'dataTransfer', { value: { types: ['Files'], files: [gorsel, gorsel] } });
    kap.dispatchEvent(birak);
    expect(k.yuzey.yapistirilan).toEqual(['/Users/f/Desktop/ekran.png ', '/Users/f/Desktop/ekran.png ']);
    const yapistir = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    Object.defineProperty(yapistir, 'clipboardData', { value: { files: [gorsel] } });
    kap.dispatchEvent(yapistir);
    expect(yapistir.defaultPrevented).toBe(false);
    expect(cagrilar(k.kopru, 'ek.yukle')).toHaveLength(0);
  });

  it('yardımcılar: utf8Parcala kod noktasını bölmez, kabukTirnak güvenli yolu korur', () => {
    expect(utf8Parcala('😀😀', 5)).toEqual(['😀', '😀']);
    expect(kabukTirnak('/tmp/a-b_c.png')).toBe('/tmp/a-b_c.png');
  });
});


describe('bağlantı kurtarma', () => {
  it.each(['terminal.yaz', 'terminal.onay', 'terminal.boyut'])('%s kayıp terminalde bir kez yeniden abone olur', async (metod) => {
    const k = kur({ [metod]: () => {
      if (metod === 'terminal.onay') return { ok: false };
      throw new SahteHata('terminal_yok', 'yok');
    } });
    k.b.kayitModu(false);
    await vi.waitFor(() => expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(1));
    k.kopru.isleyiciler['terminal.abone'] = () => ({ ok: false, nesil: 1, eksikGecmis: false,
      kapanis: { durum: 'bitti', cikisKodu: 1 } });
    if (metod === 'terminal.yaz') { k.b.girdi('a'); await new Promise((r) => setTimeout(r, 30)); }
    if (metod === 'terminal.onay') { k.b.cerceve(veri(1, 'a')); k.yuzey.yazilanlar[0]?.bitti(); }
    if (metod === 'terminal.boyut') { k.b.boyut(80, 24); await new Promise((r) => setTimeout(r, 100)); }
    await vi.waitFor(() => expect(k.durumlar).toContain('bitti'));
    if (metod === 'terminal.onay') k.yuzey.yazilanlar[0]?.bitti();
    if (metod === 'terminal.yaz') { k.b.girdi('b'); await new Promise((r) => setTimeout(r, 30)); }
    expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(2);
    expect(k.mesajlar.filter((m) => m !== null)).toEqual([]);
    k.b.kapat();
  });

  it('bağlantı hatasında geri çekilerek dener, başarı bildirimi temizler', async () => {
    vi.useFakeTimers();
    let sayi = 0;
    const k = kur({ 'terminal.abone': () => {
      sayi += 1;
      if (sayi < 3) throw new SahteHata('baglanti_yok', 'yok');
      return { ok: true, nesil: 1, eksikGecmis: false };
    } });
    k.b.kayitModu(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(k.mesajlar.at(-1)).toBe('Terminal bağlantısı kuruluyor…');
    await vi.advanceTimersByTimeAsync(1000);
    expect(sayi).toBe(2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(sayi).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sayi).toBe(3);
    expect(k.mesajlar.at(-1)).toBeNull();
    k.b.kapat();
  });
  it('uçuştaki abone baglanti_koptu ile düşerse geri çekilerek yeniden dener, panel çıktısız kalmaz', async () => {
    vi.useFakeTimers();
    let sayi = 0;
    const k = kur({ 'terminal.abone': () => {
      sayi += 1;
      if (sayi === 1) throw new SahteHata('baglanti_koptu', 'koptu');
      return { ok: true, nesil: 1, eksikGecmis: false };
    } });
    k.b.kayitModu(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(k.mesajlar.at(-1)).toBe('Terminal bağlantısı kuruluyor…');
    await vi.advanceTimersByTimeAsync(1000);
    expect(sayi).toBe(2);
    expect(k.mesajlar.at(-1)).toBeNull();
    k.b.cerceve(veri(1, 'a'));
    expect(k.yuzey.yazilanlar).toHaveLength(1);
    k.b.kapat();
  });

  it('gizlenince deneme durur, görünür olunca sürer ve kapanınca durur', async () => {
    vi.useFakeTimers();
    const k = kur({ 'terminal.abone': () => { throw new SahteHata('zaman_asimi', 'bekleme'); } });
    k.b.kayitModu(false);
    await vi.advanceTimersByTimeAsync(0);
    k.b.gorunurluk(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(1);
    k.b.gorunurluk(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(2);
    k.b.kapat();
    await vi.advanceTimersByTimeAsync(30000);
    expect(cagrilar(k.kopru, 'terminal.abone')).toHaveLength(2);
  });

});
