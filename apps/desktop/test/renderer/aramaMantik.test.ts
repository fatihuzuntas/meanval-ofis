import { describe, expect, it } from 'vitest';
import { aramaAktifMi, aramaEslesir, aramaKatla, aramaSozcukleri, aramaSuz } from '../../src/renderer/ortak/arama.js';

describe('arama.ts (Türkçe katlama)', () => {
  it('İ/I/ı ve aksanlar aynı biçime katlanır', () => {
    expect(aramaKatla('İSTANBUL ışık ŞÜKRÜ Çağlayan Öğrenci Iğdır')).toBe('istanbul isik sukru caglayan ogrenci igdir');
    expect(aramaKatla('İ')).toBe('i');
  });
  it('aksansız sorgu aksanlı alanı, aksanlı sorgu aksansız alanı bulur', () => {
    expect(aramaEslesir('sukru', ['Şükrü Bey'])).toBe(true);
    expect(aramaEslesir('ŞÜKRÜ', ['sukru'])).toBe(true);
    expect(aramaEslesir('ISIK', ['ışık'])).toBe(true);
    expect(aramaEslesir('istanbul', ['İstanbul'])).toBe(true);
    expect(aramaEslesir('İSTANBUL', ['istanbul'])).toBe(true);
  });
  it('çok sözcük VE ile, sırasız ve alanlar arası eşleşir', () => {
    expect(aramaEslesir('ali yildiz', ['YİLDİZ', null, 'Ali'])).toBe(true);
    expect(aramaEslesir('ali yok', ['YİLDİZ', 'Ali'])).toBe(false);
  });
  it('boş/boşluk sorgu her şeyi eşler; null ve sayı alanları güvenli', () => {
    expect(aramaEslesir('   ', [])).toBe(true);
    expect(aramaAktifMi('  ')).toBe(false);
    expect(aramaAktifMi(' a ')).toBe(true);
    expect(aramaEslesir('42', [null, undefined, 42])).toBe(true);
    expect(aramaSozcukleri('  Ab   cD ')).toEqual(['ab', 'cd']);
  });
  it('aramaSuz boş sorguda aynı diziyi döner', () => {
    const l = [{ a: 'Çay' }, { a: 'Kahve' }];
    expect(aramaSuz(l, '', (o) => [o.a])).toBe(l);
    expect(aramaSuz(l, 'cay', (o) => [o.a])).toEqual([{ a: 'Çay' }]);
  });
});
