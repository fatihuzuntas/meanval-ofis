// Terminal çalışma kökü: proje klasörü ya da kişisel konu klasörü (mutlak gerçek yol).
// Kişisel konu `<kök>/<konu>` 0700 açılır; gerçek yol kökün dışına çıkarsa (sembolik bağ) reddedilir.
// Var olan kök/konu dizini sürecin kullanıcısına aitse 0700'e daraltılır; başkasınınsa açılış reddedilir.
// DB'de konu adı tutulmaz: opak `k_<sha256 ilk 16 hex>` kimliği diskteki klasör adlarından geri eşlenir.
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { chmod, mkdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { TERMINAL_HATA_KODLARI, type OfisYaml, type TerminalHedef } from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { icindeMi, projeYoluCoz, yolGenislet } from '../yasam/yol.js';

/** Konu adı: ASCII harf, rakam, `-`, `_`; 1..120 (nokta ve `/` yok, böylece `.`/`..` da yok). */
export const KONU_DESENI = /^[A-Za-z0-9_-]{1,120}$/;

export interface CalismaAlaniAyari {
  veri: OfisYaml | null;
  ofisYamlYolu: string;
  db?: Db;
  /** Testte ev dizini. */
  ev?: string;
  /** Testte beklenen sahip uid'i (varsayılan süreç uid'i). */
  uid?: number;
}

export function konuGecerliMi(konu: string): boolean {
  return KONU_DESENI.test(konu);
}

/** Konu önerisini ASCII slug'a indirger; boş kalırsa `genel`. */
export function konuSlug(ham: string): string {
  const tr: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', İ: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', Ö: 'o', Ş: 's', Ü: 'u' };
  const slug = ham.replace(/[çğıİöşüÇĞÖŞÜ]/g, (h) => tr[h] ?? '').toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  return slug.length > 0 ? slug : 'genel';
}

/** Kişisel konunun opak DB kimliği (konu adı ofis.db'ye yazılmaz). */
export function kisiselHedefId(konu: string): string {
  return `k_${createHash('sha256').update(konu, 'utf8').digest('hex').slice(0, 16)}`;
}

/** Kişisel kökteki konu klasörleri: opak kimlik → konu adı. Kök okunamazsa boş. */
export function kisiselKonuEslemesi(veri: OfisYaml | null, ev = homedir()): Map<string, string> {
  const eslem = new Map<string, string>();
  try {
    for (const d of readdirSync(kisiselKokDizini(veri, ev), { withFileTypes: true })) {
      if ((d.isDirectory() || d.isSymbolicLink()) && konuGecerliMi(d.name)) eslem.set(kisiselHedefId(d.name), d.name);
    }
  } catch {
    // Kök yok ya da okunamıyor: kişisel satırlar gösterilmez.
  }
  return eslem;
}

/**
 * Konunun diskteki yazımı: kişisel kökte büyük/küçük harf duyarsız eşleşen geçerli klasör (dizin ya da bağ) varsa
 * onun adı (birebir eşleşme önce), yoksa konu aynen. Duyarsız dosya sisteminde 'Is' ve 'is' aynı opak kimliği alır.
 */
export function kisiselKonuKanonik(konu: string, veri: OfisYaml | null, ev = homedir()): string {
  if (!konuGecerliMi(konu)) return konu;
  const aranan = konu.toLowerCase();
  try {
    const adlar = readdirSync(kisiselKokDizini(veri, ev), { withFileTypes: true })
      .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && konuGecerliMi(d.name) && d.name.toLowerCase() === aranan)
      .map((d) => d.name);
    return adlar.includes(konu) ? konu : adlar.sort()[0] ?? konu;
  } catch {
    return konu;
  }
}

/** Dizin bu kullanıcınınsa 0700'e daraltılır; başkasınınsa ya da daraltılamazsa reddedilir. */
async function ozelDizinDogrula(yol: string, uid = process.getuid?.()): Promise<void> {
  const bilgi = await stat(yol);
  if (!bilgi.isDirectory()) throw gecersiz('Konu yolu bir klasör değil');
  if (uid !== undefined && bilgi.uid !== uid) throw gecersiz('Kişisel klasör başka bir kullanıcıya ait');
  if ((bilgi.mode & 0o777) === 0o700) return;
  await chmod(yol, 0o700);
  if (((await stat(yol)).mode & 0o777) !== 0o700) throw gecersiz('Kişisel klasörün izinleri daraltılamadı');
}

function gecersiz(mesaj: string): IpcHatasi {
  return new IpcHatasi(TERMINAL_HATA_KODLARI.hedefGecersiz, mesaj);
}

/** `ofis.kisiselKoku` (mutlak ya da `~/`) yoksa `~/Documents/Kisisel`. */
export function kisiselKokDizini(veri: OfisYaml | null, ev = homedir()): string {
  const ham = veri?.ofis?.kisiselKoku?.trim();
  if (ham !== undefined && ham.length > 0) {
    const acik = yolGenislet(ham, ev);
    if (!isAbsolute(acik)) throw gecersiz('Kişisel kök mutlak ya da ~/ ile başlamalı');
    return resolve(acik);
  }
  return resolve(join(ev, 'Documents', 'Kisisel'));
}

async function kisiselKonuKoku(konu: string, ayar: CalismaAlaniAyari): Promise<string> {
  if (!konuGecerliMi(konu)) throw gecersiz('Konu adı yalnız harf, rakam, - ve _ içerebilir');
  const kok = kisiselKokDizini(ayar.veri, ayar.ev);
  try {
    await mkdir(kok, { recursive: true, mode: 0o700 });
    const gercekKok = await realpath(kok);
    await ozelDizinDogrula(gercekKok, ayar.uid);
    const hedef = join(gercekKok, konu);
    await mkdir(hedef, { recursive: true, mode: 0o700 });
    const gercek = await realpath(hedef);
    if (!icindeMi(gercekKok, gercek)) throw gecersiz('Konu klasörü kişisel kökün dışına çıkıyor');
    await ozelDizinDogrula(gercek, ayar.uid);
    return gercek;
  } catch (e) {
    if (e instanceof IpcHatasi) throw e;
    throw gecersiz('Kişisel konu klasörü hazırlanamadı');
  }
}

function projeKoku(projeId: string, ayar: CalismaAlaniAyari): string {
  const projeler = ayar.veri?.projeler;
  const proje = projeler !== undefined && Object.hasOwn(projeler, projeId) ? projeler[projeId] : undefined;
  if (proje === undefined) throw gecersiz('Proje kayıtlı değil');
  const cozum = projeYoluCoz(proje, ayar.ofisYamlYolu, ayar.db);
  if (cozum.durum !== 'var' || cozum.gercekYol === null) throw gecersiz('Proje klasörü yok ya da yerel değil');
  return cozum.gercekYol;
}

/** Hedefin çalışma kökü; açılışta çağrılır (kişiselde klasörü oluşturur). */
export async function calismaKokuCoz(hedef: TerminalHedef, ayar: CalismaAlaniAyari): Promise<string> {
  if (hedef.tur === 'proje') return projeKoku(hedef.projeId, ayar);
  return kisiselKonuKoku(hedef.konu, ayar);
}
