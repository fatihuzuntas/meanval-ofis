import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { keychainOnayAnahtariAl } from '../../src/config/onayAnahtari.js';

describe('Keychain yapılandırma onay anahtarı', () => {
  it('geliştirme anahtarını yalnız yazımda oluşturur ve komut argümanlarına koymaz', () => {
    const cagrilar: { yol: string; argv: readonly string[]; input: string | undefined }[] = [];
    let saklanan = '';
    const anahtarAl = keychainOnayAnahtariAl(true, (yol, argv, { input }) => {
      const metin = typeof input === 'string' ? input : undefined;
      cagrilar.push({ yol, argv, input: metin });
      if (argv[0] === '-i') {
        const eslesme = /^add-generic-password -s ofis\.dev\.yapilandirma-onay -a ofis -w ([\w-]{43})\n$/.exec(metin ?? '');
        expect(eslesme).not.toBeNull();
        saklanan = eslesme?.[1] ?? '';
        return { status: 0, stdout: '' };
      }
      return { status: saklanan ? 0 : 44, stdout: saklanan };
    });

    expect(anahtarAl()).toBeNull();
    expect(cagrilar).toHaveLength(1);
    const anahtar = anahtarAl(true);
    expect(anahtar).toEqual(Buffer.from(saklanan, 'base64url'));
    expect(anahtar?.length).toBe(32);
    expect(anahtarAl(true)).toEqual(anahtar);
    expect(cagrilar.filter(({ argv }) => argv[0] === '-i')).toHaveLength(1);
    expect(cagrilar.every(({ yol, argv }) => yol === '/usr/bin/security' && !argv.join(' ').includes(saklanan))).toBe(true);
  });

  it('Keychain erişimi reddedilirse var olan anahtarın yerine yeni anahtar yazmaz', () => {
    const cagrilar: string[][] = [];
    const anahtarAl = keychainOnayAnahtariAl(false, (_yol, argv) => {
      cagrilar.push([...argv]);
      return { status: 1, stdout: 'KEYCHAIN_KANARYA' };
    });
    expect(() => anahtarAl(true)).toThrow('Keychain yapılandırma onay anahtarı kullanılamıyor');
    expect(cagrilar).toEqual([['find-generic-password', '-s', 'ofis.yapilandirma-onay', '-a', 'ofis', '-w']]);
  });
});
