// RC oturum adresi yakalama: ANSI, sert satır kırması, girinti, parça sınırı, OSC 8, kötü/uzun kimlik.
import { describe, expect, it } from 'vitest';
import { adresiIzle, OturumAdresiTarayici, sadelestir, sonAdres } from '../../src/renderer/sekmeler/terminal/oturumAdresi.js';
import { sahteYuzey } from './yardimci.js';

const ID = 'session_011CUabcDEF123xyz';
const URL_ = `https://claude.ai/code/${ID}`;
const MESAJ = `/remote-control is active · Continue here, on your phone, or at ${URL_}\r\n> `;
const bayt = (m: string) => new TextEncoder().encode(m);

describe('sadelestir', () => {
  it('kaçışları atar, dolu satırı girintisiz birleştirir, kısa satırı boşlukla ayırır', () => {
    expect(sadelestir('\x1b[1;32mab\x1b[0m\x1b]0;baslik\x07c')).toBe('abc');
    expect(sadelestir('abcd\r\n   ef', 4)).toBe('abcdef');
    expect(sadelestir('ab\r\n   ef', 10)).toBe('ab    ef');
    expect(sadelestir('ab\n  ef')).toBe('abef');
  });
});

describe('sonAdres', () => {
  it('düz mesajdan yakalar', () => {
    expect(sonAdres(MESAJ)).toBe(URL_);
  });

  it('ANSI ile parçalanmış ve 40 sütunda sert kırılmış (girintili) adresi birleştirir', () => {
    const satir1 = `     ${URL_.slice(0, 35)}`;
    const satir2 = `     ${URL_.slice(35)}`;
    const ham = `\x1b[2K\x1b[38;5;246m${satir1}\x1b[39m\r\n\x1b[2K${satir2.slice(0, 9)}\x1b[1m${satir2.slice(9)}\x1b[22m\r\n\r\n> `;
    expect(Array.from(satir1)).toHaveLength(40);
    expect(sonAdres(ham, 40)).toBe(URL_);
  });

  it('kısa satır sonundaki adrese sonraki satırı eklemez', () => {
    expect(sonAdres(`at ${URL_}\r\nFoo bar\r\n`, 120)).toBe(URL_);
  });

  it('metin sonuna değen eşleşmeyi bekler; OSC 8 adresini doğrudan alır', () => {
    expect(sonAdres(`at ${URL_}`)).toBeNull();
    expect(sonAdres(`\x1b]8;;${URL_}\x1b\\link\x1b]8;;\x1b\\`)).toBe(URL_);
  });

  it('kısa, uzun ya da başka alan adlı kimliği almaz', () => {
    expect(sonAdres('https://claude.ai/code/session_abc \n')).toBeNull();
    expect(sonAdres(`https://claude.ai/code/session_${'a'.repeat(65)} `)).toBeNull();
    expect(sonAdres(`https://evil.example/code/${ID} `)).toBeNull();
    // Kimlikten sonra URL sürüyorsa başka adrestir: önek alınmaz; cümle sonu noktası adresi bitirir.
    expect(sonAdres('https://claude.ai/code/session_ABCDEFGH-foo \n')).toBeNull();
    expect(sonAdres('https://claude.ai/code/session_ABCDEFGH/baska \n')).toBeNull();
    expect(sonAdres(`at ${URL_}. \n`)).toBe(URL_);
  });
});

describe('OturumAdresiTarayici', () => {
  it('parça sınırında bölünen kaçış ve adresi birleştirir; son adres kazanır; sıfırlama unutur', () => {
    const t = new OturumAdresiTarayici();
    const ham = bayt(`\x1b[3${'8;5;2'}m${MESAJ}`);
    for (let i = 0; i < ham.length; i += 7) t.ekle(ham.subarray(i, i + 7));
    expect(t.adres).toBe(URL_);
    const yeni = 'https://claude.ai/code/session_YeniOturum12345';
    t.ekle(bayt(`at ${yeni}\r\n`));
    t.ekle(bayt('> '));
    expect(t.adres).toBe(yeni);
    t.sifirla();
    expect(t.adres).toBeNull();
  });

  it('yüzey sarmalayıcı yazılanı geçirir, sütunu ölçer, sıfırlamayı iletir', () => {
    const y = sahteYuzey();
    const t = new OturumAdresiTarayici();
    const s = adresiIzle(y, t);
    expect(s.sigdir()).toEqual({ cols: 100, rows: 30 });
    expect(t.sutun).toBe(100);
    s.yaz(bayt(MESAJ), () => undefined);
    expect(y.yazilanlar[0]?.metin).toBe(MESAJ);
    expect(t.adres).toBe(URL_);
    s.sifirla();
    expect(y.sifirlama).toBe(1);
    expect(t.adres).toBeNull();
  });
});
