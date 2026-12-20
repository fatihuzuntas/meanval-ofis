// Yalnız ofis servis sırlarını okur. Keychain çıktısı ve hatası dışarı taşınmaz.
import { spawnSync } from 'node:child_process';

export const SHOWCASE_OKUMA_ANAHTARI = 'ofis.showcase.okuma';
export const SHOWCASE_YAZMA_ANAHTARI = 'ofis.showcase.yazma';
/** Tam kesit (`ledger:read`) için ayrı okuma token'ı. */
export const SHOWCASE_DEFTER_ANAHTARI = 'ofis.showcase.defter';
/** Defter yazımı (`ledger:write`) için ayrı token; yalnız onaylı Onay kutusu kartı kullanır. */
export const SHOWCASE_DEFTER_YAZMA_ANAHTARI = 'ofis.showcase.defterYazma';
export type ShowcaseAnahtarAdi =
  | typeof SHOWCASE_OKUMA_ANAHTARI | typeof SHOWCASE_YAZMA_ANAHTARI | typeof SHOWCASE_DEFTER_ANAHTARI
  | typeof SHOWCASE_DEFTER_YAZMA_ANAHTARI;

export interface ShowcaseAnahtarSaglayici {
  oku(ad: ShowcaseAnahtarAdi): string | null | Promise<string | null>;
}

/** `security` çıkış kodu 44: kayıt yok. Diğer hatalar (kilitli, zaman aşımı) "yok" sayılmaz. */
const KAYIT_YOK = 44;

export class ShowcaseKeychainHatasi extends Error {
  constructor() {
    super('Keychain okunamadı');
    this.name = 'ShowcaseKeychainHatasi';
  }
}

export type GuvenlikCalistir = (argumanlar: readonly string[]) => { status: number | null; stdout: string };

const varsayilanCalistir: GuvenlikCalistir = (argumanlar) => spawnSync('/usr/bin/security', [...argumanlar], {
  encoding: 'utf8', timeout: 5000, maxBuffer: 8192,
});

export class ShowcaseKeychain implements ShowcaseAnahtarSaglayici {
  constructor(private readonly gelistirme: boolean, private readonly calistir: GuvenlikCalistir = varsayilanCalistir) {}

  /** Kayıt yoksa null; Keychain başka bir nedenle okunamazsa `ShowcaseKeychainHatasi` (çıktı taşımaz). */
  oku(ad: ShowcaseAnahtarAdi): string | null {
    const servis = this.gelistirme ? ad.replace(/^ofis\./, 'ofis.dev.') : ad;
    const sonuc = this.calistir(['find-generic-password', '-s', servis, '-a', 'ofis', '-w']);
    if (sonuc.status === 0) return sonuc.stdout.trim();
    if (sonuc.status === KAYIT_YOK) return null;
    throw new ShowcaseKeychainHatasi();
  }
}

export class ShowcaseBellekAnahtarlari implements ShowcaseAnahtarSaglayici {
  constructor(private readonly anahtarlar: Readonly<Partial<Record<ShowcaseAnahtarAdi, string>>>) {}
  oku(ad: ShowcaseAnahtarAdi): string | null {
    return this.anahtarlar[ad] ?? null;
  }
}
