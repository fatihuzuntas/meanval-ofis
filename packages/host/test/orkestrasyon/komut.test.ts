// Yanıt yolundaki slash komutları: izin listesi, yasak liste, Claude dışı sağlayıcı ve ham prompt.
import { describe, expect, it } from 'vitest';
import {
  izinliKomutMetni, KOMUT_IZIN_LISTESI, komutAyristir, komutDogrula, YASAK_KOMUTLAR,
} from '../../src/orkestrasyon/komut.js';
import { yanitPromptu } from '../../src/orkestrasyon/yanit.js';

describe('komutAyristir', () => {
  it('ad küçük harfe iner, argüman ayrılır; yol, çok satır ve uzun argüman komut değildir', () => {
    expect(komutAyristir('  /compact  ')).toEqual({ ad: 'compact', arguman: '' });
    expect(komutAyristir('/COMPACT yalnız kimlik akışını koru')).toEqual({ ad: 'compact', arguman: 'yalnız kimlik akışını koru' });
    expect(komutAyristir('/security-review')).toEqual({ ad: 'security-review', arguman: '' });
    expect(komutAyristir('compact')).toBeNull();
    expect(komutAyristir('/Users/ornek/proje dosyasına bak')).toBeNull();
    expect(komutAyristir('/compact\nikinci satır')).toBeNull();
    expect(komutAyristir(`/compact ${'a'.repeat(501)}`)).toBeNull();
    expect(komutAyristir(`/compact ${'a'.repeat(500)}`)?.arguman).toHaveLength(500);
  });
});

describe('komutDogrula', () => {
  it('izinli komutlar Claude çalışanında geçer', () => {
    for (const ad of KOMUT_IZIN_LISTESI) expect(() => komutDogrula(`/${ad}`, 'claude')).not.toThrow();
    expect(() => komutDogrula('/Context', 'claude')).not.toThrow();
    expect(() => komutDogrula('/compact yalnız ödeme akışı', 'claude')).not.toThrow();
  });

  it('yasak ve bilinmeyen komut reddedilir', () => {
    for (const ad of YASAK_KOMUTLAR) {
      expect(() => komutDogrula(`/${ad}`, 'claude')).toThrow(expect.objectContaining({ kod: 'gecersiz_istek' }));
    }
    expect(() => komutDogrula('/review', 'claude')).toThrow(expect.objectContaining({
      kod: 'gecersiz_istek',
      message: 'review komutu desteklenmiyor; izinli: /compact, /context, /usage, /cost, /init, /security-review',
    }));
    expect(() => komutDogrula('/compact\nek', 'claude')).toThrow(expect.objectContaining({ kod: 'gecersiz_istek' }));
  });

  it('Claude dışı çalışanda komut reddedilir; düz metin ve yol geçer', () => {
    for (const s of ['codex', 'agy', 'demo'] as const) {
      expect(() => komutDogrula('/compact', s)).toThrow(expect.objectContaining({
        kod: 'devam_edilemez', message: 'Komutlar yalnız Claude çalışanında',
      }));
      expect(() => komutDogrula('1. seçenekle devam et', s)).not.toThrow();
      expect(() => komutDogrula('/Users/ornek/x.ts dosyasına bak', s)).not.toThrow();
    }
  });
});

describe('yanitPromptu', () => {
  it('izinli komut ham gider (küçük harfle); diğerleri sarmalanır', () => {
    expect(yanitPromptu('  /compact  ', 'claude')).toBe('/compact');
    expect(yanitPromptu('/Compact   ödeme akışını koru', 'claude')).toBe('/compact ödeme akışını koru');
    expect(izinliKomutMetni('/usage')).toBe('/usage');
    for (const m of ['/permissions', '/review', '/Users/ornek/x.ts', 'devam et']) {
      expect(yanitPromptu(m, 'claude')).toMatch(/^Kullanıcı yanıt verdi:\n\n/);
    }
    // Claude dışı ya da bilinmeyen sağlayıcıda komut da sarılır.
    expect(yanitPromptu('/compact', 'codex')).toMatch(/^Kullanıcı yanıt verdi:\n\n/);
    expect(yanitPromptu('/compact')).toMatch(/^Kullanıcı yanıt verdi:\n\n/);
  });
});
