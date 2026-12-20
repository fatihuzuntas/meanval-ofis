import { describe, expect, it } from 'vitest';
import { AsiriBuyukHatasi, MAKS_SATIR_BAYT, SatirCozucu, satirYap } from '../src/ipc/cerceve.js';

describe('NDJSON çerçeve', () => {
  it('parçalı gelen satırları birleştirir, boş satırları atlar', () => {
    const c = new SatirCozucu();
    expect(c.ekle(Buffer.from('{"a":'))).toEqual([]);
    expect(c.ekle(Buffer.from('1}\n\n{"b":2}\n{"c"'))).toEqual(['{"a":1}', '{"b":2}']);
    expect(c.bekleyen).toBe(4);
    expect(c.ekle(Buffer.from(':3}\n'))).toEqual(['{"c":3}']);
    expect(c.bekleyen).toBe(0);
  });

  it('çok baytlı UTF-8 karakteri parça sınırında bölünse de bozulmaz', () => {
    const c = new SatirCozucu();
    const bayt = Buffer.from('{"ad":"çğış"}\n');
    expect([...c.ekle(bayt.subarray(0, 9)), ...c.ekle(bayt.subarray(9))]).toEqual(['{"ad":"çğış"}']);
  });

  it('satirYap tek satır üretir; metindeki yeni satır kaçışlanır', () => {
    const satir = satirYap({ metin: 'a\nb' });
    expect(satir.endsWith('\n')).toBe(true);
    expect(satir.slice(0, -1).includes('\n')).toBe(false);
    expect(JSON.parse(satir)).toEqual({ metin: 'a\nb' });
  });

  it('tam sınırdaki satırı kabul eder', () => {
    const c = new SatirCozucu(10);
    expect(c.ekle(Buffer.from('0123456789\n'))).toEqual(['0123456789']);
  });

  it("sınırı aşan satır '\\n' gelmeden asiri_buyuk fırlatır ve çözücü bozuk kalır", () => {
    const c = new SatirCozucu(10);
    c.ekle(Buffer.from('012345'));
    expect(() => c.ekle(Buffer.from('67890'))).toThrow(AsiriBuyukHatasi);
    expect(() => c.ekle(Buffer.from('\n'))).toThrow(AsiriBuyukHatasi);
  });

  it('varsayılan sınır 1 MB', () => {
    expect(MAKS_SATIR_BAYT).toBe(1024 * 1024);
    const c = new SatirCozucu();
    let hata: unknown;
    try {
      c.ekle(Buffer.alloc(MAKS_SATIR_BAYT + 1, 0x61));
    } catch (e) {
      hata = e;
    }
    expect(hata).toBeInstanceOf(AsiriBuyukHatasi);
    expect((hata as AsiriBuyukHatasi).kod).toBe('asiri_buyuk');
  });
});
