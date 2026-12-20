import { describe, expect, it } from 'vitest';
import { base64Coz } from '../../../src/kisisel/ilan/epostaTemizle.js';
import { UYARI_AZAMI_BAYT, uyariAyristir } from '../../../src/kisisel/ilan/uyariAyristir.js';

// Base64 gövde kenar durumları: geçersiz UTF-8, sınırdaki alfabe dışı karakter, yalnız CR satır sonu.
const KONU = 'Yeni iş ilanları';
const B64 = 'base64';
const ILAN = 'Analist\nİstanbul\nhttps://kariyer.net/is-ilani/a1\n\n';

/** Base64 uzunluğu tam `uzunluk` (4'ün katı) olan, ilanla başlayan düz metin. */
function dolguluMetin(uzunluk: number): string {
  const hedef = uzunluk / 4 * 3;
  const bas = Buffer.byteLength(ILAN, 'utf8');
  return `${ILAN}${'x'.repeat(hedef - bas - 1)}\n`;
}

describe('base64Coz', () => {
  it('geçersiz UTF-8 baytı bozuk sayılır', () => {
    const bayt = Buffer.concat([Buffer.from('Anal'), Buffer.from([0xff]), Buffer.from('ist\n')]);
    expect(base64Coz(bayt.toString('base64'))).toBeNull();
  });

  it('kesik girdide eksik son dörtlü atılmadan önce doğrulanır', () => {
    const tam = Buffer.from('abc').toString('base64');
    expect(base64Coz(`${tam}QQ`, true)).toBe('abc');
    expect(base64Coz(`${tam}Q*`, true)).toBeNull();
  });

  it('kesik girdide yarım son UTF-8 karakteri hata değildir', () => {
    const kodlu = Buffer.from('aaş').toString('base64');
    expect(base64Coz(kodlu.slice(0, 4), true)).toBe('aa');
  });
});

describe('uyariAyristir base64 kenar durumları', () => {
  it('geçersiz UTF-8 içeren gövde bozuk başlıklı ilan üretmez', () => {
    const bayt = Buffer.concat([Buffer.from('Anal'), Buffer.from([0xff]), Buffer.from('ist\nhttps://kariyer.net/is-ilani/a1\n')]);
    const s = uyariAyristir({ konu: KONU, aktarimKodlamasi: B64, govde: bayt.toString('base64') });
    expect(s.ilanlar).toEqual([]);
  });

  it('sınırdaki eksik dörtlüde alfabe dışı karakter tüm gövdeyi bozuk yapar', () => {
    const kodlu = Buffer.from(dolguluMetin(UYARI_AZAMI_BAYT - 4), 'utf8').toString('base64');
    expect(kodlu).toHaveLength(UYARI_AZAMI_BAYT - 4);
    const gecerli = uyariAyristir({ konu: KONU, aktarimKodlamasi: B64, govde: `${kodlu}\r\nQQ${'A'.repeat(100)}` });
    expect(gecerli.kesildi).toBe(true);
    expect(gecerli.ilanlar.map(i => i.baslik)).toEqual(['Analist']);
    const bozuk = uyariAyristir({ konu: KONU, aktarimKodlamasi: B64, govde: `${kodlu}\r\nQ*${'A'.repeat(100)}` });
    expect(bozuk.kesildi).toBe(true);
    expect(bozuk.ilanlar).toEqual([]);
  });

  it('yalnız CR satır sonlu kesik gövde tamamlanmış ilanı korur', () => {
    const satirlar = ['Analist', 'İstanbul', 'https://kariyer.net/is-ilani/a1', ''];
    for (let i = 0; Buffer.byteLength(satirlar.join('\n'), 'utf8') * 4 / 3 <= UYARI_AZAMI_BAYT + 4096; i++) {
      satirlar.push(`dipnot ${i} ${'y'.repeat(70)}`);
    }
    const ayni = (ayrac: string) => uyariAyristir({
      konu: KONU, aktarimKodlamasi: B64, govde: Buffer.from(satirlar.join(ayrac), 'utf8').toString('base64'),
    });
    const lf = ayni('\n');
    const cr = ayni('\r');
    expect(cr.kesildi).toBe(true);
    expect(cr.ilanlar.map(i => i.url)).toEqual(['https://kariyer.net/is-ilani/a1']);
    expect(cr.ilanlar).toEqual(lf.ilanlar);
  });

  it('sınırın ötesinde yalnız CRLF kalan tam base64 gövde kesik sayılmaz', () => {
    const kodlu = Buffer.from(dolguluMetin(UYARI_AZAMI_BAYT), 'utf8').toString('base64');
    expect(kodlu).toHaveLength(UYARI_AZAMI_BAYT);
    const s = uyariAyristir({ konu: KONU, aktarimKodlamasi: B64, govde: `${kodlu}\r\n` });
    expect(s.kesildi).toBe(false);
    expect(s.ilanlar.map(i => i.url)).toEqual(['https://kariyer.net/is-ilani/a1']);
  });

  it('ASCII olmayan önekte boşluk kuyruğu sınırı atlatmaz', () => {
    const s = uyariAyristir({ konu: KONU, aktarimKodlamasi: B64, govde: `${'ş'.repeat(UYARI_AZAMI_BAYT)}\r\n` });
    expect(s.kesildi).toBe(true);
  });
});
