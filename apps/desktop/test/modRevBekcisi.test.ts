// Kayıt modu revizyon bekçisi testi (v4 §28.4): eski modRev'li geç yanıt/olay atılır.
import { describe, expect, it } from 'vitest';
import { ModRevBekcisi } from '../src/ortak/modRevBekcisi.js';

describe('ModRevBekcisi', () => {
  it('aynı veya daha yeni modRev kabul edilir, daha eski modRev reddedilir', () => {
    const bekci = new ModRevBekcisi();
    expect(bekci.kabulEt(0)).toBe(true);
    expect(bekci.kabulEt(0)).toBe(true);
    expect(bekci.kabulEt(1)).toBe(true);
    expect(bekci.guncelRev).toBe(1);
    // Mod 1'e geçtikten sonra gecikmiş modRev=0 yanıtı/olayı atılır.
    expect(bekci.kabulEt(0)).toBe(false);
    expect(bekci.kabulEt(1)).toBe(true);
    expect(bekci.kabulEt(2)).toBe(true);
    expect(bekci.kabulEt(1)).toBe(false);
  });

  it('geçersiz revizyon reddedilir; sifirla sonrasında 0 yeniden kabul edilir', () => {
    const bekci = new ModRevBekcisi();
    expect(bekci.kabulEt(-1)).toBe(false);
    expect(bekci.kabulEt(1.5)).toBe(false);
    expect(bekci.kabulEt(3)).toBe(true);
    bekci.sifirla();
    expect(bekci.guncelRev).toBe(-1);
    expect(bekci.kabulEt(0)).toBe(true);
  });
});
