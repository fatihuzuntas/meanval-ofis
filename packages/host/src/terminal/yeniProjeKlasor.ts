// Yeni proje kimliği, kurum ve klasör incelemesi (yan etkisiz) ile onay sonrası güvenli klasör açılışı.
// Yol karşılaştırmaları büyük/küçük harf duyarsızdır (APFS varsayılanı): `AcmeSite` ve `acmesite` aynı klasördür.
import { lstatSync, readdirSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { TERMINAL_HATA_KODLARI as K, YENI_PROJE_ID_DESENI, type OfisYaml } from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { projeKoku } from '../yasam/git.js';
import { envanterYerelYolu, icindeMi, kanonikYol, projeKokuDizini } from '../yasam/yol.js';
import { terminalEkKoku, yollariBelirle } from '../yollar.js';
import { kisiselKokDizini } from './calismaAlani.js';

export interface YeniProjeKlasorSecenekleri {
  ev?: string;
  veriDizini?: string;
  ofisYamlYolu?: string;
  db?: Db;
}

export interface YeniProjeKlasorIncelemesi {
  hedef: string;
  kanonikKok: string;
  klasorYolu: string;
  klasorVar: boolean;
  klasorBosDegil: boolean;
}

export function hataKodu(e: unknown): string | undefined {
  return typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : undefined;
}

/** Proje kimliği: ofis.yaml Kimlik kuralına uyar, `..` ve yol ayracı içermez. */
export function yeniProjeIdGecerliMi(id: string): boolean {
  return YENI_PROJE_ID_DESENI.test(id) && !id.includes('..');
}

/** Geçersiz kimlikte null; var olan proje kimliğiyle çakışırsa `-2`, `-3`… soneki ekler. */
export function yeniProjeIdCoz(hamId: string, veri: OfisYaml | null): string | null {
  if (!yeniProjeIdGecerliMi(hamId)) return null;
  const mevcut = new Set(Object.keys(veri?.projeler ?? {}).map((k) => k.toLowerCase()));
  if (!mevcut.has(hamId.toLowerCase())) return hamId;
  for (let i = 2; ; i += 1) {
    const ek = `-${i}`;
    const aday = `${hamId.slice(0, 64 - ek.length)}${ek}`;
    if (yeniProjeIdGecerliMi(aday) && !mevcut.has(aday.toLowerCase())) return aday;
  }
}

export function kayitliAktifKurumMu(veri: OfisYaml | null, kurumId: string): boolean {
  const k = veri?.kurumlar !== undefined && Object.hasOwn(veri.kurumlar, kurumId) ? veri.kurumlar[kurumId] : undefined;
  return k !== undefined && k.arsiv !== true;
}

/** Yeni proje için varsayılan kurum: `meanval`, yoksa arşivsiz ilk iş kurumu, o da yoksa ilk aktif kurum. */
export function varsayilanProjeKurumu(veri: OfisYaml | null): string | undefined {
  if (kayitliAktifKurumMu(veri, 'meanval')) return 'meanval';
  const aktifler = Object.entries(veri?.kurumlar ?? {}).filter(([, k]) => k.arsiv !== true).map(([id]) => id);
  return aktifler.find((id) => id !== 'kisisel') ?? aktifler[0];
}

function ayniYol(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Aynı, içinde ya da atası (harf duyarsız). */
function ortusur(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x === y || icindeMi(x, y) || icindeMi(y, x);
}

function baskaProjeKullaniyorMu(veri: OfisYaml | null, ofisYamlYolu: string, db: Db | undefined, kanonikHedef: string): boolean {
  for (const proje of Object.values(veri?.projeler ?? {})) {
    const ham = proje.yol !== undefined ? projeKoku(proje.yol, ofisYamlYolu) : envanterYerelYolu(db, proje.repoId);
    if (ham !== null && ayniYol(kanonikYol(ham), kanonikHedef)) return true;
  }
  return false;
}

/** Proje klasörü olamayacak korunan kökler: veri dizini, `<veri>-ekler` ve kişisel kök. */
function korunanKokler(veri: OfisYaml | null, ev: string, veriDizini: string | undefined): string[] {
  const veriKoku = veriDizini ?? yollariBelirle({ ev }).veri;
  const kokler = [veriKoku, terminalEkKoku(veriKoku)];
  try { kokler.push(kisiselKokDizini(veri, ev)); } catch { /* geçersiz kişisel kök ayarı: kişisel klasör yok */ }
  return kokler.map((k) => kanonikYol(k));
}

/**
 * Yan etkisiz klasör incelemesi: `<projeKoku>/<id>` (yoksa `~/Documents/Projelerim/<id>`).
 * Sembolik bağ, kök dışı, dosya, korunan kök (atası dahil) ve başka projeye ait klasör reddedilir; var olan
 * klasör doluysa yine kabul edilir (`klasorBosDegil: true`, kartta uyarılır).
 */
export function yeniProjeKlasoruIncele(
  id: string, veri: OfisYaml | null, sec: YeniProjeKlasorSecenekleri = {},
): YeniProjeKlasorIncelemesi {
  if (!yeniProjeIdGecerliMi(id)) throw new IpcHatasi(K.hedefGecersiz, 'Geçersiz proje kimliği');
  const ev = sec.ev ?? homedir();
  const kok = projeKokuDizini(veri, ev);
  const hedef = resolve(join(kok, id));
  const kanonikKok = kanonikYol(kok);
  const kanonikHedef = kanonikYol(hedef);
  if (!icindeMi(kanonikKok, kanonikHedef)) {
    throw new IpcHatasi(K.hedefGecersiz, 'Proje klasörü proje kökünün dışına çıkıyor');
  }
  if (korunanKokler(veri, ev, sec.veriDizini).some((k) => ortusur(k, kanonikHedef))) {
    throw new IpcHatasi(K.hedefGecersiz, 'Uygulama veri dizini, ek dizini ya da kişisel kök proje klasörü olamaz');
  }
  if (sec.ofisYamlYolu !== undefined && baskaProjeKullaniyorMu(veri, sec.ofisYamlYolu, sec.db, kanonikHedef)) {
    throw new IpcHatasi(K.hedefGecersiz, 'Bu klasör başka bir projeye bağlı');
  }

  let klasorVar = false;
  let klasorBosDegil = false;
  try {
    const bilgi = lstatSync(hedef);
    if (bilgi.isSymbolicLink()) throw new IpcHatasi(K.hedefGecersiz, 'Proje klasörü sembolik bağ olamaz');
    if (!bilgi.isDirectory()) throw new IpcHatasi(K.hedefGecersiz, 'Hedef yol bir klasör değil');
    klasorVar = true;
    klasorBosDegil = readdirSync(kanonikHedef).length > 0;
  } catch (e) {
    if (e instanceof IpcHatasi) throw e;
    if (hataKodu(e) !== 'ENOENT') throw new IpcHatasi(K.hedefGecersiz, 'Proje klasörü okunamadı');
  }
  return { hedef, kanonikKok, klasorYolu: kanonikHedef, klasorVar, klasorBosDegil };
}

/**
 * Onay sonrası klasör açılışı: atalar özyinelemeli, son bileşen özyinelemesiz (arada bağ ya da dosya konduysa
 * EEXIST verir, bağın hedefine dokunulmaz). Mod denetimi ve chmod çağıranda lstat'tan sonra yapılır.
 */
export async function yeniProjeKlasoruAc(hedef: string): Promise<void> {
  await mkdir(dirname(hedef), { recursive: true, mode: 0o700 });
  await mkdir(hedef, { mode: 0o700 });
}
