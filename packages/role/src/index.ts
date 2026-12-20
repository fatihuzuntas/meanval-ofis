// @ofis/role — Meanval Cep rölesi: şifreli kuyruk, WS/HTTP, eşleme, push zamanlayıcı, soru modülü.
export const ROLE_SURUMU = 1;
export {
  ayarOku,
  AyarHatasi,
  SORU_VARSAYILAN_MODEL,
  soruSaglayiciSec,
  VARSAYILAN_PUSH_KOKLERI,
  type RoleAyari,
  type SoruSaglayici,
  type VapidAyari,
} from './ayar.js';
export { roleKur, type Role, type RoleKurulumu } from './sunucu.js';
export { logcuOlustur, type LogYazici } from './log.js';
export type { FetchFn } from './push/gonderici.js';
export type { SoruIstemcisi, SoruAkisGirdisi, SoruAkisSonucu } from './soru/istemci.js';
export { SoruModelHatasi, SoruIptalHatasi } from './soru/istemci.js';
export { geminiIstemcisi, type GeminiFetch } from './soru/gemini.js';
