// Yanıt yolundaki Claude slash komutları: yalnız izin listesindeki yerleşikler oturuma ham gider (spike 09 §11.1).
import { GOREV_HATA_KODLARI as K, type SaglayiciId } from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';

export const KOMUT_IZIN_LISTESI = ['compact', 'context', 'usage', 'cost', 'init', 'security-review'] as const;
/** İzin, hesap, ayar ve oturum yönetimi komutları; izin listesine girse bile yasak kazanır. */
export const YASAK_KOMUTLAR = [
  'permissions', 'config', 'login', 'logout', 'add-dir', 'mcp', 'plugin', 'plugins', 'hooks', 'model', 'clear', 'resume',
  'agents', 'memory', 'terminal-setup', 'vim', 'ide', 'install-github-app', 'bug', 'doctor', 'exit',
] as const;
export const KOMUT_ARGUMAN_SINIRI = 500;

export interface Komut {
  ad: string;
  arguman: string;
}

const IZINLI: ReadonlySet<string> = new Set(KOMUT_IZIN_LISTESI);
const YASAK: ReadonlySet<string> = new Set(YASAK_KOMUTLAR);
/** Komut biçimi: `/ad` ardından boşluk ya da son; `/Users/...` gibi yol komut sayılmaz. */
const KOMUT_BASI = /^\/([A-Za-z][A-Za-z0-9-]*)(?=\s|$)/;
const IZINLI_METIN = KOMUT_IZIN_LISTESI.map(ad => `/${ad}`).join(', ');

/** Tek satırlık komut; ad küçük harfe indirilir. Komut biçiminde değilse, çok satırlıysa ya da argüman uzunsa null. */
export function komutAyristir(mesaj: string): Komut | null {
  const m = mesaj.trim();
  const bas = KOMUT_BASI.exec(m);
  if (bas === null || /[\r\n]/.test(m)) return null;
  const arguman = m.slice(bas[0].length).trim();
  if (arguman.length > KOMUT_ARGUMAN_SINIRI) return null;
  return { ad: (bas[1] ?? '').toLowerCase(), arguman };
}

/** İzin listesinde ve yasak değil. */
export function komutIzinli(ad: string): boolean {
  return IZINLI.has(ad) && !YASAK.has(ad);
}

/** Oturuma ham gidecek izinli komut metni; değilse null. */
export function izinliKomutMetni(mesaj: string): string | null {
  const k = komutAyristir(mesaj);
  if (k === null || !komutIzinli(k.ad)) return null;
  return k.arguman === '' ? `/${k.ad}` : `/${k.ad} ${k.arguman}`;
}

/** Komut biçimindeki yanıtı denetler: yalnız Claude çalışanında ve izin listesindeyse geçer. Komutsa true. */
export function komutDogrula(mesaj: string, saglayici: SaglayiciId): boolean {
  const bas = KOMUT_BASI.exec(mesaj.trim());
  if (bas === null) return false;
  if (saglayici !== 'claude') throw new IpcHatasi(K.devamEdilemez, 'Komutlar yalnız Claude çalışanında');
  const k = komutAyristir(mesaj);
  if (k === null) {
    throw new IpcHatasi('gecersiz_istek', `Komut tek satır olmalı; argüman en çok ${KOMUT_ARGUMAN_SINIRI} karakter`);
  }
  if (!komutIzinli(k.ad)) throw new IpcHatasi('gecersiz_istek', `${k.ad} komutu desteklenmiyor; izinli: ${IZINLI_METIN}`);
  return true;
}

export interface KomutHedefi {
  gorevDurumu: string;
  kosu: { id: string; step_id: string; status: string };
  /** Görevin son adımı (zincirde en yüksek idx). */
  sonAdimId: string | undefined;
}

/**
 * Komut koşusu sıradan adım koşusu gibi işlenir (görev durumu, zincir ilerlemesi, kartın son koşusu): yalnız bitmiş
 * görevin son adımında ve bekleyen seçenekli soru yokken kabul edilir. Aksi halde ara adım ilerler, hata/iptal
 * görev "bitti" olur ya da sorunun seçenekleri kaybolur.
 */
export function komutHedefiDogrula(db: Db, h: KomutHedefi): void {
  if (h.gorevDurumu !== 'bitti' || h.kosu.status !== 'bitti') {
    throw new IpcHatasi(K.devamEdilemez, 'Komut yalnız başarıyla bitmiş göreve gönderilir');
  }
  if (h.sonAdimId !== h.kosu.step_id) throw new IpcHatasi(K.devamEdilemez, 'Zincirin ara adımına komut gönderilmez; önce yanıt yaz');
  if (soruBekliyor(db, h.kosu.id)) throw new IpcHatasi(K.devamEdilemez, 'Ajan bir soru bekliyor; önce soruyu yanıtla');
}

/** Koşunun son `done` olayı seçenekli soru taşıyor mu (hassas görevde gövde boş: soru yok). */
function soruBekliyor(db: Db, runId: string): boolean {
  const r = db.get<{ payload: string }>("SELECT payload FROM event WHERE type = 'done' AND run_id = ? ORDER BY id DESC LIMIT 1", runId);
  if (r === undefined) return false;
  try {
    const soru = (JSON.parse(r.payload) as { soru?: unknown }).soru;
    return soru !== undefined && soru !== null;
  } catch {
    return false;
  }
}
