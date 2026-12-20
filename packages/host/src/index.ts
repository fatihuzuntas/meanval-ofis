// @ofis/host — host çekirdeğinin dışa açık yüzü (istemciler yolları buradan alır).
// Kişisel modülden yalnız görünüm döndüren yüz dışa açılır; ham satır ve anahtar sağlayıcı açılmaz.
export const HOST_PAKETI = '@ofis/host';
export {
  CIKIS_KULLANIM,
  CIKIS_NODE_SURUMU,
  gelistirmeArgumani,
  HOST_SURUMU,
  hostBaslat,
  type CalisanHost,
  type HostSecenekleri,
  type ServisDikisleri,
  type YapilandirmaKaynagi,
} from './main.js';
export { dizinleriOlustur, ozelDizinHazirla, SOKET_YOLU_SINIRI, yollariBelirle, type OfisYollari, type YolSecenekleri } from './yollar.js';
export {
  BaskaHostCanliHatasi,
  CIKIS_BASKA_HOST,
  soketYokla,
  surecKilidiAl,
  tekOrnekAl,
  type SurecKilidi,
  type TekOrnekKilidi,
} from './tekOrnek.js';
export { IpcHatasi, IpcSunucusu, PROTOKOL_SURUMU, type IstekBaglami, type MetotSecenekleri, type Rol } from './ipc/sunucu.js';
export { BAGLANTI_BASINA_ABONELIK } from './ipc/metotlar.js';
export { tokenOku, TOKEN_DOSYASI } from './ipc/token.js';
export { KayitModu, SozlukYokHatasi, type ModAnligi, type ModDeposu, type TakmaAdlar } from './cikis/kayitModu.js';
export { dbModDeposu } from './cikis/modDeposu.js';
export { cikisaHazirla, kayitModuGorunumu, type CikisMesaji, type YanitGovdesi } from './cikis/cikis.js';
export { DisIslemHatasi, OlayYazici, OlayReddedildiHatasi, type Yayinci } from './olayYazici.js';
export { dbAc, type Db } from './db.js';
export { migrationUygula, MIGRATIONLAR } from './migrations/index.js';

// Config (G2): yükleyici, yazıcı, onaylı taban deposu.
export { ConfigYukleyici, type BantDurumu, type BekleyenOnay, type YuklemeSonucu } from './config/yukleyici.js';
export { ConfigYazici, ConfigYazimHatasi, type YazimSonucu } from './config/yazici.js';
export { DosyaOnayliDepo, OnayliDepoHatasi, type OnayliDepo } from './config/onayliDepo.js';

// Ağ sarmalayıcısı (v4 §27.0): host'ta tek ağ çıkışı.
export {
  AgHatasi,
  FetchSarmal,
  fetchSarmalOlustur,
  type AgHedefi,
  type AgIstekSecenekleri,
  type FetchSarmalSecenekleri,
} from './ag/fetchSarmal.js';

// Telegram düğmesi (v4 §27.0).
export {
  hatirlatmaMesajiOlustur,
  TelegramApiHatasi,
  TelegramHizSiniriHatasi,
  TelegramIstemci,
  type TelegramIstemciSecenekleri,
} from './telegram/istemci.js';
export {
  TelegramDinleyiciKilitHatasi,
  TelegramGelenDinleyici,
  type BaslatSonucu,
  type TelegramGelenSecenekleri,
} from './telegram/gelen.js';
export { bellekJetonDeposuOlustur, eylemJetonuUret, jetonCozucuOlustur, type JetonDeposu } from './telegram/jeton.js';

// Kişisel kasa: yalnız görünüm yüzü (panelGorunumu, bildirimMetni) ve çıkış kapısı.
export { kasaAc, KasaCozmeHatasi, KasaKilitli, type Kasa } from './kisisel/kasa.js';
export { cikisKapisi, CikisEngellendi, type KisiselCikis } from './kisisel/kapi.js';
