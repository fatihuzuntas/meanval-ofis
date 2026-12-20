export {
  ASLA_BAGLANMAZ, CLAUDE_SYMLINK_LISTESI, CODEX_CONFIG, altindaMi, hesapDiziniKur, hesapDiziniSil, hesapDizini,
  hesaplarKoku, komutDosyaYolu, type DizinSecenekleri, type DizinSonucu,
} from './dizin.js';
export {
  agyDurumundan, etiketGorunumu, girisDurumundan, hesapEviCoz, sureyleSinirla, type BaglantiDegerlendirmesi,
} from './baglanti.js';
export { girisDurumu, girisVarMi, homeOrtami, resmiCikis, varsayilanHesapKomutu, type HesapKomutu } from './giris.js';
export { girisKomutuGovdesi, girisKomutuYaz } from './komut.js';
export { hesabiKullananlar, hesapEtiketiYaz, hesapKaydiEkle, hesapKaydiSil, type HesapKaydi } from './kayit.js';
export { HesapServisi, type HesapServisSecenekleri } from './servis.js';
export { hesapMetotlariKaydet } from './rpc.js';

import { HesapServisi, type HesapServisSecenekleri } from './servis.js';

/** Tek giriş noktası: baslat/ bu fabrikayı çağırır (L bağlantısı). */
export function hesapServisiKur(secenekler: HesapServisSecenekleri): HesapServisi {
  return new HesapServisi(secenekler);
}
