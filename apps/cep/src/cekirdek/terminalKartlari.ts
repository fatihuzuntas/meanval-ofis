// Telefondan gömülü terminale giden işlerin kartları: Mac bu işlere `is.durum` göndermez; kart durumu `is.liste`
// terminal satırlarından türetilir (termId = kartın gorevId'si). Terminal listeden düşünce kart "kapandı" olur.
import type { TerminalIsDurumu } from '@ofis/mobil-protokol';
import { SON_DURUMLAR, type IsKarti, type IsKartiDurumu } from './durum.js';

/** Terminal satırı görülmemiş, `mac_aldi`'de bu kadar kalan gorevId'li kart (eski sürüm kartı) kapanmış sayılır. */
export const ESKI_KART_MS = 10 * 60_000;

type Esleme = { durum: IsKartiDurumu; kod?: string };

function satirDurumu(d: TerminalIsDurumu): Esleme {
  if (d === 'bitti') return { durum: 'bitti', kod: 'terminal_bitti' };
  if (d === 'kesildi') return { durum: 'iptal', kod: 'terminal_kesildi' };
  if (d === 'onayBekliyor') return { durum: 'onay_bekliyor' };
  return { durum: 'calisiyor' };
}

function uygula(k: IsKarti, e: Esleme, simdi: number): IsKarti {
  if (k.terminal === true && k.durum === e.durum && k.kod === e.kod) return k;
  const yeni: IsKarti = { ...k, terminal: true, durum: e.durum, guncellendi: simdi };
  delete yeni.kod;
  delete yeni.mesaj;
  return e.kod === undefined ? yeni : { ...yeni, kod: e.kod };
}

/** Hiç `is.durum` almamış (başlık/adım yok), uzun süredir `mac_aldi`'de duran gorevId'li kart. */
function eskiTerminalKarti(k: IsKarti, simdi: number): boolean {
  return k.durum === 'mac_aldi' && k.baslik === undefined && k.adimlar === undefined && simdi - k.guncellendi > ESKI_KART_MS;
}

/** `terminaller` yoksa (bayrak kapalı ya da eski Mac) kartlara dokunmaz; değişiklik yoksa aynı diziyi döner. */
export function terminalKartlariUygula(
  isler: IsKarti[],
  terminaller: readonly { termId: string; durum: TerminalIsDurumu }[] | undefined,
  simdi: number,
): IsKarti[] {
  if (terminaller === undefined) return isler;
  const satirlar = new Map(terminaller.map((t) => [t.termId, t.durum]));
  let degisti = false;
  const sonuc = isler.map((k) => {
    if (k.gorevId === undefined) return k;
    const satir = satirlar.get(k.gorevId);
    let yeni = k;
    if (satir !== undefined) yeni = uygula(k, satirDurumu(satir), simdi);
    else if (k.terminal === true && !SON_DURUMLAR.has(k.durum)) yeni = uygula(k, { durum: 'bitti', kod: 'terminal_kapandi' }, simdi);
    else if (k.terminal !== true && eskiTerminalKarti(k, simdi)) {
      yeni = uygula(k, { durum: 'bitti', kod: 'terminal_kapandi' }, simdi);
    }
    if (yeni !== k) degisti = true;
    return yeni;
  });
  return degisti ? sonuc : isler;
}
