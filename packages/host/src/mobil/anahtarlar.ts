// Mac'in mobil anahtar çiftleri (mobil-uygulama §3): X25519 (mühür) + Ed25519 (imza). Gizli anahtarlar
// PKCS8 b64url olarak Keychain'de (`ofis.mobil.mac.*`); çalışma anında extractable=false içe aktarılır.
import { pkcs8Disa, pkcs8IceAktar, ucAnahtariUret, type UcAnahtari } from '@ofis/mobil-protokol';
import type { SirYazici } from '../baglanti/sirYazici.js';

export const MAC_X_SIRRI = 'ofis.mobil.mac.x25519';
export const MAC_ED_SIRRI = 'ofis.mobil.mac.ed25519';

export interface MacAnahtarlari {
  x: UcAnahtari;
  ed: UcAnahtari;
}

export class MobilAnahtarHatasi extends Error {
  constructor(readonly kod: 'anahtar_yok' | 'keychain_yazilamadi') {
    super(kod === 'anahtar_yok' ? 'Mac mobil anahtarı yok' : 'Mac mobil anahtarı Keychain’e yazılamadı');
    this.name = 'MobilAnahtarHatasi';
  }
}

export interface MacAnahtarDeposu {
  /** Keychain'den okur (önbellekli); yoksa ya da bozuksa null. */
  oku(): Promise<MacAnahtarlari | null>;
  /** Yoksa üretir ve Keychain'e yazar; varsa olanı döner. */
  hazirla(): Promise<MacAnahtarlari>;
  /** Son okunan Ed25519 açık anahtarı (rölenin ROLE_MAC_ANAHTARI); okunmadıysa null. */
  edAcik(): string | null;
}

type SirOku = (ad: string) => string | null | Promise<string | null>;

export function macAnahtarDeposuKur(k: { sirOku: SirOku; sirYazici: () => SirYazici }): MacAnahtarDeposu {
  let onbellek: MacAnahtarlari | null = null;
  let suren: Promise<MacAnahtarlari | null> | null = null;

  async function okuIc(): Promise<MacAnahtarlari | null> {
    const [x, ed] = await Promise.all([k.sirOku(MAC_X_SIRRI), k.sirOku(MAC_ED_SIRRI)]);
    if (x == null || ed == null) return null;
    try {
      return { x: await pkcs8IceAktar(x.trim(), 'X25519'), ed: await pkcs8IceAktar(ed.trim(), 'Ed25519') };
    } catch {
      return null;
    }
  }

  async function oku(): Promise<MacAnahtarlari | null> {
    if (onbellek !== null) return onbellek;
    suren ??= okuIc().finally(() => { suren = null; });
    const sonuc = await suren;
    if (sonuc !== null) onbellek = sonuc;
    return sonuc;
  }

  return {
    oku,
    async hazirla() {
      const var_ = await oku();
      if (var_ !== null) return var_;
      // Yalnız üretimde extractable: PKCS8 Keychain'e yazılır, çalışma anı kopyası çıkarılamaz.
      const x = await ucAnahtariUret('X25519', true);
      const ed = await ucAnahtariUret('Ed25519', true);
      const [xPkcs8, edPkcs8] = [await pkcs8Disa(x.gizli), await pkcs8Disa(ed.gizli)];
      try {
        const yazici = k.sirYazici();
        yazici.yaz(MAC_X_SIRRI, xPkcs8);
        yazici.yaz(MAC_ED_SIRRI, edPkcs8);
      } catch {
        throw new MobilAnahtarHatasi('keychain_yazilamadi');
      }
      onbellek = { x: await pkcs8IceAktar(xPkcs8, 'X25519'), ed: await pkcs8IceAktar(edPkcs8, 'Ed25519') };
      return onbellek;
    },
    edAcik: () => onbellek?.ed.acik ?? null,
  };
}
