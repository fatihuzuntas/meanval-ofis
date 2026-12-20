import { describe, expect, it } from 'vitest';
import { SatirOkuyucu, SatirSiniriAsildi } from '../../../src/adapters/ortak/satirOkuyucu.js';

describe('satır okuyucu', () => {
  it('parçalara bölünmüş satırları birleştirir, \\r atar', () => {
    const o = new SatirOkuyucu();
    expect(o.besle(Buffer.from('bir\r\nik'))).toEqual(['bir']);
    expect(o.besle(Buffer.from('i\n\nüç\n'))).toEqual(['iki', '', 'üç']);
    expect(o.bitir()).toBeUndefined();
  });
  it('çok baytlı karakter parça sınırında bölünse de bozulmaz', () => {
    const o = new SatirOkuyucu();
    const b = Buffer.from('çğ\n');
    expect(o.besle(b.subarray(0, 1))).toEqual([]);
    expect(o.besle(b.subarray(1))).toEqual(['çğ']);
  });
  it('akış sonunda yarım satırı verir', () => {
    const o = new SatirOkuyucu();
    o.besle(Buffer.from('yarım'));
    expect(o.bitir()).toBe('yarım');
    expect(o.bitir()).toBeUndefined();
  });
  it('tam sınırdaki satıra izin verir, bir bayt fazlasını reddeder', () => {
    expect(new SatirOkuyucu(10).besle(Buffer.from('0123456789\n'))).toEqual(['0123456789']);
    expect(() => new SatirOkuyucu(10).besle(Buffer.from('01234567890\n'))).toThrow(SatirSiniriAsildi);
  });
  it('satır parça parça sınırı aşarsa newline görülmeden fırlatır', () => {
    const o = new SatirOkuyucu(10);
    o.besle(Buffer.from('012345'));
    expect(() => o.besle(Buffer.from('67890'))).toThrow(SatirSiniriAsildi);
  });
  it.each(['01234567890', '01234567890\n'])('aynı parçadaki önceki satırı korur (%j)', fazla => {
    const o = new SatirOkuyucu(10);
    const satirlar: string[] = [];
    expect(() => o.besle(Buffer.from(`ok\n${fazla}`), satir => satirlar.push(satir))).toThrow(SatirSiniriAsildi);
    expect(satirlar).toEqual(['ok']);
  });
});
