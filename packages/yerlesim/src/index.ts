// @ofis/yerlesim — saf, three'siz tek bina yerleşimi ve navGraph (plan §12.1-§12.2, v4 §26.5).
export * from './tipler.js';
export { layout } from './layout.js';
export { yolBul, komsulukKur, yurumeSuresiMs } from './navGraph.js';
export type { Yol, Komsuluk } from './navGraph.js';
export { ofisYamlGirdisi, envanterdenUzakProjeler, VARSAYILAN_PROJE_DURUMU } from './girdi.js';
export type { LayoutGirdisi, UzakKaynak } from './girdi.js';
export { onerilenOfis, yedekOfis, GM_ID } from './tohum.js';
export {
  CEKIRDEK_KANAT, KISISEL_KURUM, PATRON_KANAT, PATRON_ODA_ID, PROJE_KANAT, TOPLANTI_ODA_ID, sentetikEkipOdaId,
  sentetikOdaId, sentetikProjeOdaId,
} from './kimlikler.js';
export {
  EN_BOY_ALT, EN_BOY_UST, GENISLETME_UST, KURUM_ODASI_KAPASITE, PATRON_ODA_GENISLIK, PRESTIJ_ODA_GENISLIK,
  PROJE_ODASI_KAPASITE, YENI_IS_MIN_MASA, odaGenisligi,
} from './sabitler.js';
export { patronKoltugu, patronMasasi } from './patron.js';
export { prestijliMi } from './odaSecimi.js';
export { salonDekorlari } from './salonDekor.js';
export type { KoltukKonumu } from './patron.js';
export { katPlaniSec, blokGenisligi } from './kat.js';
export type { Birim, KatOlcusu, KatPlani, Serit, SeritBirimi } from './kat.js';
export { katOlcusu, suitOdaDolulugu } from './layout.js';
export { bosZeminOrani, doguBosHaliOrani, birlesimAlani } from './olcut.js';
