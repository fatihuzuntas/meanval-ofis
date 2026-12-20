// İş girişi zamanlaması: SessionStart'a dek sınırlı bekleme (tuşu tıkamaz, sıra korunur, güven diyaloğunda
// erken çıkış), ek sonrası görsel etiketi beklemesi, paste→Enter beklemesi (Mac Enter'ı), yarım giriş Ctrl+U, teslim
// izi ve koşullu durdur.
import { TERMINAL_HATA_KODLARI as K } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { TerminalIsGirisi, type TerminalIsGirisiSecenekleri } from '../../src/terminal/isGirisi.js';

const T = 't1';
type Durum = 'hazir' | 'hazirDegil' | 'onayda' | 'yok';

interface Kurulum {
  giris: TerminalIsGirisi;
  gunluk: string[];
  durum: { d: Durum };
  /** Yalnız PTY'ye gidenler. */
  yazilan: () => string[];
}

interface Ayar {
  durum?: Durum;
  /** bekle(ms) her çağrıda: n = o ms'in kaçıncı çağrısı. */
  bekleyince?: (ms: number, n: number, k: Kurulum) => void | Promise<void>;
  ekran?: (k: Kurulum) => string[] | undefined;
  aynasiz?: boolean;
  ekle?: (ekId: string, n: number) => void;
  teslim?: 'yok' | 'firlat';
  /** mobil.enterSayaci (Mac'ten Enter); yoksa tanımsız. */
  enter?: () => number | undefined;
  /** mobil.durdurKosuluTutar sonucu; yoksa tanımsız. */
  kosul?: boolean;
  /** true dönerse servis.yaz fırlatır (ör. kayıt modu). */
  yazFirlat?: (v: string) => boolean;
}

function kur(a: Ayar = {}): Kurulum {
  const gunluk: string[] = [];
  const durum = { d: a.durum ?? 'hazir' };
  const sayac = new Map<number, number>();
  let ekSayisi = 0;
  const k: Kurulum = {
    giris: undefined as unknown as TerminalIsGirisi, gunluk, durum,
    yazilan: () => gunluk.filter((g) => g.startsWith('yaz:')).map((g) => g.slice(4)),
  };
  const mobil: TerminalIsGirisiSecenekleri['mobil'] = {
    yazilabilirlik: () => durum.d,
    ...(a.enter === undefined ? {} : { enterSayaci: a.enter }),
    ...(a.kosul === undefined ? {} : { durdurKosuluTutar: () => a.kosul === true }),
    ...(a.teslim === 'yok' ? {} : {
      teslimBekle: (termId: string, neden: 'mesaj' | 'kesme') => {
        gunluk.push(`teslim:${termId}:${neden}`);
        if (a.teslim === 'firlat') throw new Error('durum bozuk');
      },
    }),
  };
  const s: TerminalIsGirisiSecenekleri = {
    servis: {
      secim: () => Promise.reject(new Error('yok')), baslat: () => Promise.reject(new Error('yok')),
      surdur: () => Promise.reject(new Error('yok')), kapat: () => ({ ok: true }),
      yaz: (_t, v) => {
        if (a.yazFirlat?.(v) === true) throw new IpcHatasi(K.kayitModu, 'kayıt');
        gunluk.push(`yaz:${v}`);
        return { ok: true };
      },
      ekle: (_t, ekId) => {
        ekSayisi += 1;
        a.ekle?.(ekId, ekSayisi);
        gunluk.push(`yaz:ek-${ekId}`);
        return Promise.resolve({ ok: true });
      },
    },
    mobil,
    yuvalar: { cwdTutan: () => undefined },
    depo: { getir: () => undefined, liste: () => [] },
    kokCoz: () => Promise.resolve('/kok'),
    kayitModuAcik: () => false,
    log: (satir) => { gunluk.push(`log:${satir}`); },
    ...(a.aynasiz === true ? {} : {
      ayna: { ekran: () => {
        const satirlar = a.ekran?.(k) ?? [];
        return Promise.resolve({ satirlar, sutun: 80 });
      } },
    }),
    bekle: async (ms) => {
      const n = (sayac.get(ms) ?? 0) + 1;
      sayac.set(ms, n);
      gunluk.push(`bekle:${ms}`);
      await a.bekleyince?.(ms, n, k);
    },
  };
  k.giris = new TerminalIsGirisi(s);
  return k;
}

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try { await p; } catch (e) { if (e instanceof IpcHatasi) return e.kod; throw e; }
  throw new Error('Hata beklenirdi');
}

const paste = (m: string): string => `\x1b[200~${m}\x1b[201~`;
const sayi = (g: string[], x: string): number => g.filter((y) => y === x).length;

describe('hazır beklemesi', () => {
  it('3 yoklama sonra hazır: mesaj yazılır, öncesinde PTY\'ye hiçbir şey gitmez', async () => {
    const k = kur({ durum: 'hazirDegil', bekleyince: (ms, n, x) => { if (ms === 250 && n === 3) x.durum.d = 'hazir'; } });
    await k.giris.mesaj(T, 'merhaba');
    expect(k.gunluk).toEqual(['bekle:250', 'bekle:250', 'bekle:250', `yaz:${paste('merhaba')}`, 'bekle:100', `teslim:${T}:mesaj`, 'yaz:\r']);
  });

  it('hep hazır değil: tam 80 yoklama sonra oturum_mesgul, yazı yok', async () => {
    const k = kur({ durum: 'hazirDegil' });
    expect(await hataKodu(k.giris.mesaj(T, 'x'))).toBe(K.oturumMesgul);
    expect(sayi(k.gunluk, 'bekle:250')).toBe(80);
    expect(k.yazilan()).toEqual([]);
  });

  it('mesaj hazır beklerken tuş hemen yazılır', async () => {
    let birak: () => void = () => undefined;
    const k = kur({
      durum: 'hazirDegil',
      bekleyince: (ms, n) => (ms === 250 && n === 1 ? new Promise<void>((r) => { birak = r; }) : undefined),
    });
    const mesaj = k.giris.mesaj(T, 'iş');
    await vi.waitFor(() => expect(k.gunluk).toContain('bekle:250'));
    expect(await k.giris.tus(T, 'enter')).toEqual({ ok: true });
    expect(k.yazilan()).toEqual(['\r']);
    k.durum.d = 'hazir';
    birak();
    await mesaj;
    expect(k.yazilan()).toEqual(['\r', paste('iş'), '\r']);
  });

  it('hazır bekleyen iki mesaj çağrı sırasıyla yazılır', async () => {
    const k = kur({ durum: 'hazirDegil', bekleyince: (ms, n, x) => { if (ms === 250 && n === 2) x.durum.d = 'hazir'; } });
    await Promise.all([k.giris.mesaj(T, 'bir'), k.giris.mesaj(T, 'iki', ['e1'])]);
    expect(k.yazilan()).toEqual([paste('bir'), '\r', 'ek-e1', ' ', paste('iki'), '\r']);
    expect(sayi(k.gunluk, 'bekle:250')).toBe(2);
  });

  it('onay beklerken beklemeden onay_bekliyor', async () => {
    const k = kur({ durum: 'onayda' });
    expect(await hataKodu(k.giris.mesaj(T, 'x'))).toBe(K.onayBekliyor);
    expect(k.gunluk).toEqual([]);
  });

  it('ekranda güven diyaloğu: 80 yoklamayı beklemeden ret', async () => {
    const k = kur({ durum: 'hazirDegil', ekran: () => ['Do you trust the files in this folder?', '❯ 1. Yes'] });
    expect(await hataKodu(k.giris.mesaj(T, 'x'))).toBe(K.oturumMesgul);
    expect(k.gunluk).toEqual([]);
  });

  it('durdur hazır değilken hâlâ oturum_mesgul (beklemez)', async () => {
    const k = kur({ durum: 'hazirDegil' });
    expect(await hataKodu(k.giris.durdur(T))).toBe(K.oturumMesgul);
    expect(k.gunluk).toEqual([]);
  });
});

describe('ek ve Enter zamanlaması', () => {
  it('ayna 2. yoklamada [Image #1] gösterir: iki kez bekle(100), sonra boşluk; Enter öncesi bekle(300)', async () => {
    let yoklama = 0;
    const k = kur({ ekran: (x) => {
      if (!x.gunluk.includes('yaz:ek-a')) return ['❯ '];
      yoklama += 1;
      return yoklama >= 2 ? ['❯ [Image #1] '] : ['❯ '];
    } });
    await k.giris.mesaj(T, 'bak', ['a']);
    expect(k.gunluk).toEqual([
      'yaz:ek-a', 'bekle:100', 'bekle:100', 'yaz: ', `yaz:${paste('bak')}`, 'bekle:300', `teslim:${T}:mesaj`, 'yaz:\r',
    ]);
  });

  it('etiket hiç gelmez: 30 yoklama sonra devam, hata yok, içeriksiz günlük satırı', async () => {
    const k = kur({ ekran: () => ['[Image #1] önceki'] });
    await k.giris.mesaj(T, 'bak', ['a']);
    expect(sayi(k.gunluk, 'bekle:100')).toBe(30);
    expect(k.yazilan()).toEqual(['ek-a', ' ', paste('bak'), '\r']);
    expect(k.gunluk.filter((g) => g.startsWith('log:'))).toEqual(['log:terminal: görsel etiketi görülmedi']);
  });

  it('aynasız: ek sonrası tek bekle(1000)', async () => {
    const k = kur({ aynasiz: true });
    await k.giris.mesaj(T, 'bak', ['a']);
    expect(k.gunluk).toEqual(['yaz:ek-a', 'bekle:1000', 'yaz: ', `yaz:${paste('bak')}`, 'bekle:300', `teslim:${T}:mesaj`, 'yaz:\r']);
  });

  it('eksiz mesajda Enter öncesi bekle(100); o beklemede onay açılırsa Enter yok, sonraki yazım Ctrl+U ile başlar', async () => {
    const k = kur({ bekleyince: (ms, n, x) => { if (ms === 100 && n === 1) x.durum.d = 'onayda'; } });
    expect(await hataKodu(k.giris.mesaj(T, 'yarım'))).toBe(K.onayBekliyor);
    expect(k.yazilan()).toEqual([paste('yarım')]);
    expect(await hataKodu(k.giris.mesaj(T, 'yine'))).toBe(K.onayBekliyor);
    k.durum.d = 'hazir';
    await k.giris.mesaj(T, 'tam');
    expect(k.yazilan()).toEqual([paste('yarım'), '\x15', paste('tam'), '\r']);
  });

  it('Ctrl+U yazımı reddedilirse kirli kalır: sonraki iş yine Ctrl+U ile başlar', async () => {
    let ret = false;
    const k = kur({
      bekleyince: (ms, n, x) => { if (ms === 100 && n === 1) x.durum.d = 'onayda'; },
      yazFirlat: (v) => ret && v === '\x15',
    });
    expect(await hataKodu(k.giris.mesaj(T, 'A'))).toBe(K.onayBekliyor);
    k.durum.d = 'hazir';
    ret = true;
    expect(await hataKodu(k.giris.mesaj(T, 'B'))).toBe(K.kayitModu);
    ret = false;
    await k.giris.mesaj(T, 'C');
    expect(k.yazilan()).toEqual([paste('A'), '\x15', paste('C'), '\r']);
  });

  it('paste ile Enter arasında Mac\'ten Enter basılırsa ikinci Enter ve teslim izi yok', async () => {
    let enter = 4;
    const k = kur({ enter: () => enter, bekleyince: (ms) => { if (ms === 100) enter += 1; } });
    await k.giris.mesaj(T, 'selam');
    expect(k.gunluk).toEqual([`yaz:${paste('selam')}`, 'bekle:100']);
    const sabit = kur({ enter: () => 4 });
    await sabit.giris.mesaj(T, 'selam');
    expect(sabit.yazilan()).toEqual([paste('selam'), '\r']);
  });

  it('ikinci ek hata verir, durum hazır: hemen Ctrl+U, hata yayılır', async () => {
    const k = kur({ aynasiz: true, ekle: (_e, n) => { if (n === 2) throw new IpcHatasi('ek_gecersiz', 'bozuk'); } });
    expect(await hataKodu(k.giris.mesaj(T, 'x', ['a', 'b']))).toBe('ek_gecersiz');
    expect(k.yazilan()).toEqual(['ek-a', ' ', '\x15']);
  });

  it('ilk ek yazılmadan hata verirse Ctrl+U yazılmaz', async () => {
    const k = kur({ aynasiz: true, ekle: () => { throw new IpcHatasi('ek_gecersiz', 'bozuk'); } });
    expect(await hataKodu(k.giris.mesaj(T, 'x', ['a']))).toBe('ek_gecersiz');
    expect(k.yazilan()).toEqual([]);
  });
});

describe('teslim izi', () => {
  it('Enter\'dan hemen önce mesaj; yerleşik komutta yok', async () => {
    const k = kur();
    await k.giris.mesaj(T, 'selam');
    expect(k.gunluk.slice(-2)).toEqual([`teslim:${T}:mesaj`, 'yaz:\r']);
    k.gunluk.length = 0;
    await k.giris.mesaj(T, '  /clear');
    expect(k.gunluk).toEqual([`yaz:${paste('  /clear')}`, 'bekle:100', 'yaz:\r']);
  });

  it('metinsiz durdur: Esc sonra kesme; metinli durdurda yalnız mesaj', async () => {
    const k = kur();
    expect(await k.giris.durdur(T)).toEqual({ ok: true });
    expect(k.gunluk).toEqual(['yaz:\x1b', `teslim:${T}:kesme`]);
    k.gunluk.length = 0;
    await k.giris.durdur(T, 'şunu yap');
    expect(k.gunluk).toEqual(['yaz:\x1b', 'bekle:300', `yaz:${paste('şunu yap')}`, 'bekle:100', `teslim:${T}:mesaj`, 'yaz:\r']);
  });

  it('koşullu durdur: koşul tutarsa Esc, tutmazsa ya da denetlenemezse yazı yok ve degisti', async () => {
    const tutar = kur({ kosul: true });
    expect(await tutar.giris.durdur(T, undefined, { acikArac: 5 })).toEqual({ ok: true });
    expect(tutar.yazilan()).toEqual(['\x1b']);
    const tutmaz = kur({ kosul: false });
    expect(await tutmaz.giris.durdur(T, undefined, { dongu: true })).toEqual({ ok: false, degisti: true });
    const yok = kur();
    expect(await yok.giris.durdur(T, undefined, { dongu: true })).toEqual({ ok: false, degisti: true });
    expect([...tutmaz.yazilan(), ...yok.yazilan()]).toEqual([]);
    expect(await tutmaz.giris.durdur(T)).toEqual({ ok: true });
  });

  it('teslimBekle tanımsızken ve fırlatırken yazım bozulmaz', async () => {
    const yok = kur({ teslim: 'yok' });
    await yok.giris.mesaj(T, 'a');
    expect(await yok.giris.durdur(T)).toEqual({ ok: true });
    expect(yok.yazilan()).toEqual([paste('a'), '\r', '\x1b']);
    const firlat = kur({ teslim: 'firlat' });
    await firlat.giris.mesaj(T, 'b');
    expect(await firlat.giris.durdur(T)).toEqual({ ok: true });
    expect(firlat.yazilan()).toEqual([paste('b'), '\r', '\x1b']);
  });
});
