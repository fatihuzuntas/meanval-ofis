import { Buffer } from 'node:buffer';
import { spawnSync, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { randomBytes } from 'node:crypto';

type SecurityCalistir = (
  yol: string, argv: readonly string[], secenekler: SpawnSyncOptionsWithStringEncoding,
) => { status: number | null; stdout: string; error?: Error };

export type OnayAnahtariAl = (olustur?: boolean) => Uint8Array | null;

export function keychainOnayAnahtariAl(
  gelistirme = false, calistir: SecurityCalistir = spawnSync,
): OnayAnahtariAl {
  const servis = gelistirme ? 'ofis.dev.yapilandirma-onay' : 'ofis.yapilandirma-onay';
  const hedef = ['-s', servis, '-a', 'ofis'];
  const hata = 'Keychain yapılandırma onay anahtarı kullanılamıyor';

  function security(argv: readonly string[], input?: string): ReturnType<SecurityCalistir> {
    const sonuc = calistir('/usr/bin/security', argv, {
      input, encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 16_384,
    });
    if (sonuc.error || sonuc.status === null) throw new Error(hata);
    return sonuc;
  }

  function oku(): Buffer | null {
    const sonuc = security(['find-generic-password', ...hedef, '-w']);
    if (sonuc.status === 44) return null;
    if (sonuc.status !== 0) throw new Error(hata);
    const deger = sonuc.stdout.trim();
    const anahtar = Buffer.from(deger, 'base64url');
    if (anahtar.byteLength !== 32 || anahtar.toString('base64url') !== deger) throw new Error(hata);
    return anahtar;
  }

  return (olustur = false) => {
    const varOlan = oku();
    if (varOlan || !olustur) return varOlan;
    const anahtar = randomBytes(32);
    try {
      // Başka süreç anahtarı önce yazdıysa var olan kayıt kullanılır.
      security(['-i'], `add-generic-password ${hedef.join(' ')} -w ${anahtar.toString('base64url')}\n`);
      const kayitli = oku();
      if (!kayitli) throw new Error(hata);
      return kayitli;
    } finally {
      anahtar.fill(0);
    }
  };
}
