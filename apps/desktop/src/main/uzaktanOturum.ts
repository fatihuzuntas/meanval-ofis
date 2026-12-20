// "claude.ai'de aç" (Remote Control): renderer yalnız koşu kimliği gönderir; adres host'tan (`gorev.uzaktanAdres`)
// gelir ve sistem tarayıcısına gitmeden önce burada yeniden doğrulanır (yalnız kimlik bilgisiz claude.ai/code).
import { GorevUzaktanAdresSonucuSemasi } from '@ofis/contracts';
import { TERMINAL_OTURUM_DESENI, type KopruHatasi } from '../ortak/kopru.js';

export type UzaktanIstegi = { ok: true; kosuId: string } | { ok: false; hata: KopruHatasi };
export type UzaktanCozumu = { ok: true; url: string } | { ok: false; hata: KopruHatasi };

// Terminal oturum adresi yakalanmadıysa ya da geçersizse açılan genel adres.
export const TERMINAL_UZAK_ADRES = 'https://claude.ai/code';

const ONEK = 'https://claude.ai/code/';

export function uzaktanIstegiDogrula(kosuId: unknown): UzaktanIstegi {
  if (typeof kosuId !== 'string' || kosuId.length === 0 || kosuId.length > 128) {
    return { ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Uzak oturum isteği geçersiz' } };
  }
  return { ok: true, kosuId };
}

/** Yalnız `https://claude.ai/code/…`, kimlik bilgisiz ve ayrıştırılabilir adres geçer. */
export function uzaktanUrlIzinliMi(ham: string): string | null {
  if (!ham.startsWith(ONEK)) return null;
  try {
    const u = new URL(ham);
    const tamam = u.protocol === 'https:' && u.hostname === 'claude.ai' && u.port === ''
      && u.username === '' && u.password === '' && u.pathname.startsWith('/code/');
    return tamam ? u.href : null;
  } catch {
    return null;
  }
}

/** Host yanıtından açılacak adresi çözer; null (kayıt modu, hassas, bitmiş) ya da yabancı adres reddedilir. */
export function uzaktanAdresiCoz(sonuc: unknown): UzaktanCozumu {
  const s = GorevUzaktanAdresSonucuSemasi.safeParse(sonuc);
  if (!s.success) return { ok: false, hata: { kod: 'yanit_gecersiz', mesaj: 'Uzak oturum yanıtı doğrulanamadı' } };
  if (s.data.url === null) return { ok: false, hata: { kod: 'uzaktan_yok', mesaj: 'Uzak oturum şu an açılamaz' } };
  const url = uzaktanUrlIzinliMi(s.data.url);
  if (url === null) return { ok: false, hata: { kod: 'url_reddedildi', mesaj: 'Yalnız https://claude.ai/code/ adresi açılır' } };
  return { ok: true, url };
}

/** Renderer'ın yakaladığı RC adresi: yalnız `https://claude.ai/code/session_<8-64 alfasayısal>`; başka her şey genel adres. */
export function terminalUzakAdresi(ham: unknown): string {
  if (typeof ham !== 'string' || !TERMINAL_OTURUM_DESENI.test(ham)) return TERMINAL_UZAK_ADRES;
  const url = uzaktanUrlIzinliMi(ham);
  return url === ham ? url : TERMINAL_UZAK_ADRES;
}
