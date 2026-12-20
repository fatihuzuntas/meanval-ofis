// Görev ekleri (`<veri>-ekler/gorev/<gorevId>`): veri dizini dışında; claude/agy ek dizini ve codex `-i` buradan okur.
// Ajan kendi ek dizinine yazabildiğinden zincir her bağlamada bağ izlenmeden onarılır; göç, profil ve süpürme bağa sapmaz.
import {
  chmodSync, constants, copyFileSync, linkSync, lstatSync, readdirSync, renameSync, rmdirSync, rmSync, unlinkSync,
  type Dirent, type Stats,
} from 'node:fs';
import { utimes } from 'node:fs/promises';
import { basename, dirname, join, normalize, sep } from 'node:path';
import { EkKimligiSemasi } from '@ofis/contracts';
import { bagsizDizinHazirla, bagsizDizinMi, gorevEkDizini, gorevEkKoku, terminalEkKoku } from '../yollar.js';

/** Bağlı görev eki adı: `<sira>-<sha8>.<uzanti>`. */
export const GOREV_DOSYASI = /^[1-6]-[0-9a-f]{8}\.(?:png|jpg|gif|webp)$/;

export function gorevKimligiGecerli(gorevId: string): boolean {
  return gorevId !== 'gelen' && EkKimligiSemasi.safeParse(gorevId).success;
}

function hataKodu(hata: unknown): unknown {
  return hata !== null && typeof hata === 'object' && 'code' in hata ? hata.code : undefined;
}

function bilgi(yol: string): Stats | undefined {
  try {
    return lstatSync(yol, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

function benimMi(b: Stats): boolean {
  const uid = process.getuid?.();
  return uid === undefined || b.uid === uid;
}

function gercekDizin(yol: string): boolean {
  const b = bilgi(yol);
  return b !== undefined && b.isDirectory() && benimMi(b);
}

/** Kök, `gorev` ve görev dizini sırayla bağsız hazırlanır (ara bileşen bağa dönmüşse onarılır); her bağlamada çağrılır. */
export async function gorevEkDizininiHazirla(veri: string, gorevId: string): Promise<string> {
  if (!gorevKimligiGecerli(gorevId)) throw new Error('Ek dizini görev kimliği geçersiz');
  const dizin = gorevEkDizini(veri, gorevId);
  for (const d of [terminalEkKoku(veri), gorevEkKoku(veri), dizin]) await bagsizDizinHazirla(d);
  // Taze zaman: bağlama beklerken süpürme boş dizini eski sanıp silmesin.
  const simdi = new Date();
  await utimes(dizin, simdi, simdi);
  return dizin;
}

/** Görev dizini, `gorev` ve kök gerçek dizin (bağ değil) ve bu kullanıcınınsa true. */
export function gorevEkZinciriSaglam(dizin: string): boolean {
  return [dizin, dirname(dizin), dirname(dirname(dizin))].every(gercekDizin);
}

/** Sabit bağ; veri dizini ayrı birimdeyse (EXDEV) dışlayıcı kopya + 0600. */
export function ekDosyasiBagla(kaynak: string, hedef: string): void {
  try {
    linkSync(kaynak, hedef);
  } catch (hata) {
    if (hataKodu(hata) !== 'EXDEV') throw hata;
    copyFileSync(kaynak, hedef, constants.COPYFILE_EXCL);
    chmodSync(hedef, 0o600);
  }
}

function dosyaTasi(kaynak: string, hedef: string): void {
  try {
    renameSync(kaynak, hedef);
  } catch (hata) {
    if (hataKodu(hata) !== 'EXDEV') throw hata;
    ekDosyasiBagla(kaynak, hedef);
    unlinkSync(kaynak);
  }
}

/**
 * Göç: `<veri>/ekler/<gorevId>` → `<veri>-ekler/gorev/<gorevId>` (açılışta, idempotent). Hedef yoksa dizin taşınır,
 * varsa dosya dosya; çakışan ya da dosya olmayan girdi eski yerde kalır ve loglanır (kaynak silinmez). Bağlar atlanır.
 */
export async function eskiGorevEkleriniTasi(veri: string, log: (satir: string) => void): Promise<number> {
  const eski = join(veri, 'ekler');
  if (!gercekDizin(eski)) return 0;
  const adlar = readdirSync(eski, { withFileTypes: true })
    .filter(g => g.isDirectory() && gorevKimligiGecerli(g.name)).map(g => g.name);
  let tasinan = 0;
  for (const ad of adlar) {
    const kaynak = join(eski, ad);
    try {
      if (!gercekDizin(kaynak)) continue;
      for (const d of [terminalEkKoku(veri), gorevEkKoku(veri)]) await bagsizDizinHazirla(d);
      const hedef = gorevEkDizini(veri, ad);
      if (bilgi(hedef) === undefined) {
        try {
          renameSync(kaynak, hedef);
          tasinan += 1;
          continue;
        } catch (hata) {
          if (hataKodu(hata) !== 'EXDEV') throw hata;
        }
      }
      await bagsizDizinHazirla(hedef);
      let kalan = 0;
      for (const g of readdirSync(kaynak, { withFileTypes: true })) {
        const yeni = join(hedef, g.name);
        if (!g.isFile() || bilgi(yeni) !== undefined) kalan += 1;
        else dosyaTasi(join(kaynak, g.name), yeni);
      }
      if (kalan === 0) rmdirSync(kaynak);
      else log(`Görev ekleri tam taşınamadı: ${kalan} girdi eski yerde kaldı`);
      tasinan += 1;
    } catch {
      log('Görev ekleri yeni yere taşınamadı');
    }
  }
  return tasinan;
}

/** Eski profil yolu (`<veri>/ekler/<gorevId>[/dosya]`) yeni köke çevrilir; başka yol aynen döner. Saf. */
export function eskiEkYolunuCevir(yol: string, veri: string): string {
  const eski = join(veri, 'ekler');
  if (normalize(yol) !== yol || !yol.startsWith(eski + sep)) return yol;
  const [gorevId, ...kalan] = yol.slice(eski.length + 1).split(sep);
  if (gorevId === undefined || !gorevKimligiGecerli(gorevId) || kalan.length > 1) return yol;
  return join(gorevEkDizini(veri, gorevId), ...kalan);
}

function ekKokunde(yol: string, veri: string): boolean {
  const kok = terminalEkKoku(veri);
  return yol === kok || yol.startsWith(kok + sep);
}

/** Koşuya verilebilir ek dizini: tam `gorev/<gorevId>` ve zinciri sağlam (kök, `gorev` ya da terminal dizini asla). */
function gorevDizinUygun(dizin: string, veri: string): boolean {
  return normalize(dizin) === dizin && dirname(dizin) === gorevEkKoku(veri)
    && gorevKimligiGecerli(basename(dizin)) && gorevEkZinciriSaglam(dizin);
}

function gorevEkUygun(yol: string, veri: string): boolean {
  if (!GOREV_DOSYASI.test(basename(yol)) || !gorevDizinUygun(dirname(yol), veri)) return false;
  const b = bilgi(yol);
  return b !== undefined && b.isFile() && benimMi(b);
}

/**
 * Profil ek yolları: eski yol yeni köke çevrilir; ek kökündeki zinciri bozuk, biçimsiz ya da dosyası olmayan girdi
 * düşer. Ek kökü dışındaki girdilere dokunulmaz.
 */
export function profilEkYollari(
  ekler: readonly string[] | undefined, ekDizinler: readonly string[], veri: string,
): { ekler: string[] | undefined; ekDizinler: string[] } {
  const cevir = (yol: string): string => eskiEkYolunuCevir(yol, veri);
  return {
    ekler: ekler?.map(cevir).filter(y => !ekKokunde(y, veri) || gorevEkUygun(y, veri)),
    ekDizinler: ekDizinler.map(cevir).filter(d => !ekKokunde(d, veri) || gorevDizinUygun(d, veri)),
  };
}

export interface SupurmeKaynagi {
  dosyalar(gorevId: string): string[];
  saklamaDoldu(gorevId: string, esik: number): boolean;
}

/**
 * Görev ek kökü süpürmesi: saklaması dolan görevin dizini tümüyle, bağlı olmayan eski desenli dosya tek tek silinir.
 * Kök ya da `gorev` bağa dönmüşse hiçbir şey silinmez (veri dizinine sapmasın); alt bağlar izlenmez.
 */
export function gorevEkleriniSupur(
  veri: string, kaynak: SupurmeKaynagi, esik: number, saklamaEsigi: number, log: (satir: string) => void,
): void {
  const kok = gorevEkKoku(veri);
  if (!bagsizDizinMi(terminalEkKoku(veri)) || !bagsizDizinMi(kok)) return;
  let girdiler: Dirent[];
  try {
    girdiler = readdirSync(kok, { withFileTypes: true });
  } catch {
    return;
  }
  for (const girdi of girdiler) {
    if (!girdi.isDirectory() || !gorevKimligiGecerli(girdi.name)) continue;
    const dizin = join(kok, girdi.name);
    try {
      // Yeni (bağlanmayı bekleyen) boş dizin silinmez; zaman dosya silinmeden önce alınır.
      const dizinEski = (bilgi(dizin)?.mtimeMs ?? Infinity) <= esik;
      if (kaynak.saklamaDoldu(girdi.name, saklamaEsigi)) {
        rmSync(dizin, { recursive: true, force: true });
        continue;
      }
      const bagli = new Set(kaynak.dosyalar(girdi.name));
      for (const dosya of readdirSync(dizin)) {
        if (bagli.has(dosya) || !GOREV_DOSYASI.test(dosya)) continue;
        const b = bilgi(join(dizin, dosya));
        if (b !== undefined && b.mtimeMs <= esik) rmSync(join(dizin, dosya), { force: true });
      }
      if (dizinEski && bagli.size === 0 && readdirSync(dizin).length === 0) rmdirSync(dizin);
    } catch {
      log('Görev eki temizlenemedi');
    }
  }
}
