// Terminal akışı bağlantı tipleri, çerçeve yazım yardımcıları ve izleyici (yalnız sahne/durum) kümesi.
import type { TerminalDurumCercevesi, TerminalSahneCercevesi } from '@ofis/contracts';
import type { CerceveBasincSonucu } from '../ipc/tipler.js';
import type { PtyDuraklamaBildirimi } from '../kaynak/izleyici.js';

export interface TerminalAkisiSecenekleri {
  /** Hata fırlarsa kayıt modu açık sayılır. */
  kayitModuAcik: () => boolean;
  /** Güncel kayıt modu revizyonu; verilirse tüm çerçevelere `modRev` eklenir. */
  modRev?: () => number;
  nesilTabani?: number;
  birlesmeMs?: number; birlesmeBayt?: number; duraklatBayt?: number; surdurBayt?: number; halkaBayt?: number;
  /** PTY `pause()`/`resume()` bildirimi (termId'siz yalnız sayı ve süre; hatası yutulur). */
  duraklamaBildir?: (olay: PtyDuraklamaBildirimi) => void;
  saat?: () => number;
}

export interface TerminalBaglantisi {
  readonly baglantiNo: number;
  cerceveGonder(cerceve: { readonly tur: string }): boolean;
  cerceveGonderBasincli?(cerceve: { readonly tur: string }): CerceveBasincSonucu;
  bosalinca?(fn: () => void): () => void;
  kapaninca(fn: () => void): void;
  yanittanSonra?(fn: () => void): void;
  aboneOldu?(birak: (termId: string) => boolean): void;
}

export interface BaglantiDurumu {
  readonly baglanti: TerminalBaglantisi;
  soketDolu: boolean;
  drainIptal: (() => void) | null;
  readonly terminaller: Set<string>;
}

export interface AboneKaydi {
  readonly baglantiNo: number;
  readonly baglantiDurumu: BaglantiDurumu;
  hazir: boolean; sonGonderilenSeq: number; bekleyenBas: number; bekleyenBayt: number; baskiAltinda: boolean;
  bekleyenler: { readonly seq: number; readonly bayt: number }[];
  readonly bekleyenDurumlar: { readonly sonSeq: number; readonly cerceve: TerminalDurumCercevesi }[];
  durumGitti: boolean;
}

export class AkisIzleyici {
  readonly #baglantilar = new Map<number, TerminalBaglantisi>();

  ekle(baglanti: TerminalBaglantisi): void {
    const { baglantiNo } = baglanti;
    if (this.#baglantilar.has(baglantiNo)) return;
    this.#baglantilar.set(baglantiNo, baglanti);
    baglanti.kapaninca(() => {
      if (this.#baglantilar.get(baglantiNo) === baglanti) this.#baglantilar.delete(baglantiNo);
    });
  }

  yaz(cerceve: TerminalDurumCercevesi | TerminalSahneCercevesi, haric: (baglantiNo: number) => boolean): void {
    for (const [baglantiNo, baglanti] of this.#baglantilar) {
      if (!haric(baglantiNo) && !baglanti.cerceveGonder(cerceve)) this.#baglantilar.delete(baglantiNo);
    }
  }

  temizle(): void { this.#baglantilar.clear(); }
}

export function cerceveYaz(bd: BaglantiDurumu, cerceve: { readonly tur: string }): CerceveBasincSonucu {
  // Drain dinlenemiyorsa düz yazım kullanılır.
  return bd.baglanti.cerceveGonderBasincli !== undefined && bd.baglanti.bosalinca !== undefined
    ? bd.baglanti.cerceveGonderBasincli(cerceve)
    : (bd.baglanti.cerceveGonder(cerceve) ? 'gonderildi' : 'yazilamaz');
}

export function drainTemizle(bd: BaglantiDurumu): void {
  const iptal = bd.drainIptal;
  bd.soketDolu = false; bd.drainIptal = null;
  if (iptal !== null) { try { iptal(); } catch { /* temizlik hatası akışı bozmaz */ } }
}

export function soketDoldur(bd: BaglantiDurumu, bosaldi: () => void): void {
  bd.soketDolu = true;
  if (bd.drainIptal === null && bd.baglanti.bosalinca !== undefined) {
    bd.drainIptal = bd.baglanti.bosalinca(bosaldi);
  }
}

export function siraliDurumlariYaz(
  abone: AboneKaydi, rev: number | undefined, yaz: (cerceve: TerminalDurumCercevesi) => boolean,
): boolean {
  if (abone.baglantiDurumu.soketDolu) return false;
  const { bekleyenDurumlar } = abone;
  while (true) {
    const ilk = bekleyenDurumlar[0];
    if (ilk === undefined || ilk.sonSeq > abone.sonGonderilenSeq) return true;
    bekleyenDurumlar.shift();
    if (ilk.cerceve.modRev === rev && !yaz(ilk.cerceve)) return false;
  }
}

export function durumZorla(aboneler: Iterable<AboneKaydi>, cerceve: TerminalDurumCercevesi | null): void {
  if (cerceve === null) return;
  for (const abone of aboneler) {
    if (abone.durumGitti) continue;
    abone.durumGitti = true;
    abone.baglantiDurumu.baglanti.cerceveGonder(cerceve);
  }
}

export interface DuraklatilabilirKayit {
  duraklatildi: boolean;
  duraklamaBaslangic: number | null;
  readonly pty: { pause(): void; resume(): void };
}

function duraklamaSay(kayitlar: Iterable<DuraklatilabilirKayit>): number {
  let n = 0;
  for (const k of kayitlar) if (k.duraklatildi) n += 1;
  return n;
}

/** PTY duraklatma ve isteğe bağlı geri çağrı (hatası akışı bozmaz). */
export function duraklamaBaslat(
  kayit: DuraklatilabilirKayit,
  kayitlar: Iterable<DuraklatilabilirKayit>,
  saat: () => number,
  bildir?: (olay: PtyDuraklamaBildirimi) => void,
): void {
  kayit.duraklatildi = true;
  kayit.duraklamaBaslangic = saat();
  kayit.pty.pause();
  try { bildir?.({ tur: 'basladi', aktifSayi: duraklamaSay(kayitlar) }); } catch { /* yok say */ }
}

/** PTY sürdürme ve süre bildirimi (hatası akışı bozmaz). */
export function duraklamaBitir(
  kayit: DuraklatilabilirKayit,
  kayitlar: Iterable<DuraklatilabilirKayit>,
  saat: () => number,
  guvenliResume: boolean,
  bildir?: (olay: PtyDuraklamaBildirimi) => void,
): void {
  const sureMs = kayit.duraklamaBaslangic === null ? 0 : Math.max(0, saat() - kayit.duraklamaBaslangic);
  kayit.duraklatildi = false;
  kayit.duraklamaBaslangic = null;
  if (guvenliResume) { try { kayit.pty.resume(); } catch { /* yok say */ } } else kayit.pty.resume();
  try { bildir?.({ tur: 'bitti', aktifSayi: duraklamaSay(kayitlar), sureMs }); } catch { /* yok say */ }
}
