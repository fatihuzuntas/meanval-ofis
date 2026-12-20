// Ofis sırları için tek Keychain okuyucu (Telegram bot/sohbet vb.). Yalnız `ofis.*` öğeleri okunur;
// geliştirmede `ofis.dev.*` ad alanına çevrilir. Sağlayıcı OAuth öğelerine erişim yoktur.
import { execFile, spawnSync } from 'node:child_process';

const AD = /^ofis\.[A-Za-z0-9._-]{1,120}$/;

export function keychainServisAdi(ad: string, gelistirme: boolean): string | null {
  if (!AD.test(ad)) return null;
  return gelistirme && !ad.startsWith('ofis.dev.') ? ad.replace(/^ofis\./, 'ofis.dev.') : ad;
}

export function keychainSirOkuyucu(gelistirme: boolean): (ad: string) => string | null {
  return (ad) => {
    const servis = keychainServisAdi(ad, gelistirme);
    if (servis === null) return null;
    const sonuc = spawnSync('/usr/bin/security', ['find-generic-password', '-s', servis, '-a', 'ofis', '-w'], {
      encoding: 'utf8', timeout: 5000, maxBuffer: 8192,
    });
    const deger = sonuc.status === 0 ? sonuc.stdout.trim() : '';
    return deger.length > 0 ? deger : null;
  };
}

/** Exit 44: `security` öğeyi bulamadı (yok); diğer hata/zaman aşımı fırlatılır (yok ≠ hata). */
const BULUNAMADI = 44;

type SecurityCalistir = (args: string[]) => Promise<{ kod: number | null; cikti: string }>;

const securityCalistir: SecurityCalistir = (args) => new Promise((coz) => {
  execFile('/usr/bin/security', args, { encoding: 'utf8', timeout: 5000, maxBuffer: 8192 }, (hata, cikti) => {
    const kod = hata === null ? 0 : typeof hata.code === 'number' ? hata.code : null;
    coz({ kod, cikti: typeof cikti === 'string' ? cikti : '' });
  });
});

/** Ana iş parçacığını bloklamayan okuyucu (koşu yolu); eşzamanlı okuyucuyla aynı ad kuralı ve komut. */
export function keychainSirOkuyucuAsenkron(
  gelistirme: boolean, calistir: SecurityCalistir = securityCalistir,
): (ad: string) => Promise<string | null> {
  return async (ad) => {
    const servis = keychainServisAdi(ad, gelistirme);
    if (servis === null) return null;
    const { kod, cikti } = await calistir(['find-generic-password', '-s', servis, '-a', 'ofis', '-w']);
    if (kod === BULUNAMADI) return null;
    if (kod !== 0) throw new Error('Keychain okunamadı');
    const deger = cikti.trim();
    return deger.length > 0 ? deger : null;
  };
}

/** Sırsız varlık denetimi: `-w` verilmez, değer okunmaz; yalnız çıkış kodu (44 yok, diğer hata fırlatılır). */
export function keychainOgeVarAsenkron(
  gelistirme: boolean, calistir: SecurityCalistir = securityCalistir,
): (ad: string) => Promise<boolean> {
  return async (ad) => {
    const servis = keychainServisAdi(ad, gelistirme);
    if (servis === null) return false;
    const { kod } = await calistir(['find-generic-password', '-s', servis, '-a', 'ofis']);
    if (kod === BULUNAMADI) return false;
    if (kod !== 0) throw new Error('Keychain okunamadı');
    return true;
  };
}
