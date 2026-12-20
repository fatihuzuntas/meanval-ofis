// RC oturum adresi (host kopyası): ANSI, sert satır kırması, parça sınırı, OSC 8, kötü/uzun kimlik.
import { describe, expect, it } from 'vitest';
import { sadelestir, sonAdres, UzakAdresTarayici } from '../../src/terminal/uzakAdres.js';

const URL_ = 'https://claude.ai/code/session_011CUabcDEF123xyz';
const MESAJ = `/remote-control is active · Continue here, on your phone, or at ${URL_}\r\n> `;

describe('sadelestir ve sonAdres', () => {
  it('kaçışları atar; dolu satırı girintisiz, kısa satırı boşlukla birleştirir', () => {
    expect(sadelestir('\x1b[1;32mab\x1b[0m\x1b]0;baslik\x07c')).toBe('abc');
    expect(sadelestir('abcd\r\n   ef', 4)).toBe('abcdef');
    expect(sadelestir('ab\r\n   ef', 10)).toBe('ab    ef');
  });

  it('düz mesajdan, sert kırılmış adresten ve OSC 8 köprüsünden yakalar', () => {
    expect(sonAdres(MESAJ)).toBe(URL_);
    const satir1 = `     ${URL_.slice(0, 35)}`;
    const ham = `\x1b[2K${satir1}\r\n     ${URL_.slice(35)}\r\n\r\n> `;
    expect(sonAdres(ham, 40)).toBe(URL_);
    expect(sonAdres(`\x1b]8;;${URL_}\x1b\\link\x1b]8;;\x1b\\`)).toBe(URL_);
  });

  it('kısa satır sonundaki adrese sonraki satırı eklemez; bitmemiş adresi bekler', () => {
    expect(sonAdres(`at ${URL_}\r\nFoo bar\r\n`, 120)).toBe(URL_);
    expect(sonAdres(`at ${URL_}`)).toBeNull();
  });

  it('kısa, uzun, devamlı ya da başka alan adlı kimliği almaz', () => {
    expect(sonAdres('https://claude.ai/code/session_abc \n')).toBeNull();
    expect(sonAdres(`https://claude.ai/code/session_${'a'.repeat(65)} `)).toBeNull();
    expect(sonAdres('https://evil.example/code/session_ABCDEFGH \n')).toBeNull();
    expect(sonAdres('https://claude.ai/code/session_ABCDEFGH-foo \n')).toBeNull();
  });
});

describe('UzakAdresTarayici', () => {
  it('string ve bayt parçalarını birleştirir; son adres kazanır', () => {
    const t = new UzakAdresTarayici(120);
    expect(t.adres).toBeUndefined();
    const ham = new TextEncoder().encode(MESAJ);
    for (let i = 0; i < ham.length; i += 7) t.ekle(ham.subarray(i, i + 7));
    expect(t.adres).toBe(URL_);
    const yeni = 'https://claude.ai/code/session_YeniOturum12345';
    t.ekle(`at ${yeni.slice(0, 20)}`);
    t.ekle(`${yeni.slice(20)}\r\n`);
    expect(t.adres).toBe(yeni);
  });

  it('sütun genişliğindeki sert kırmayı birleştirir, kısa satırda bitirir', () => {
    const t = new UzakAdresTarayici(40);
    t.ekle(`${URL_.slice(0, 40)}\r\n${URL_.slice(40)}\r\n`);
    expect(t.adres).toBe(URL_);
  });
});
