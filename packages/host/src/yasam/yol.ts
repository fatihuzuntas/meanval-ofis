// Proje klasörü çözümü, varsayılan proje kökü ve `proje.yolAyarla` doğrulaması (A4).
import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { mkdir, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import {
  GOREV_HATA_KODLARI,
  type OfisYaml,
  type PanoKlasorDurumu,
  type ProjeTanimi,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { EnvanterDeposu } from '../github/depo.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { yollariBelirle } from '../yollar.js';
import { projeKoku } from './git.js';

export const VARSAYILAN_PROJE_KOKU = '~/Documents/Projelerim';

export interface ProjeYolBilgisi {
  /** Çözümlenmiş yol (YAML `yol` ya da envanter `localPath`); yoksa null. */
  yol: string | null;
  durum: PanoKlasorDurumu;
  /** Yalnız `durum === 'var'` iken dolu: realpathSync çıktısı. */
  gercekYol: string | null;
}

export interface ProjeYolDogrulamaGirdisi {
  projeId: string;
  yol: string;
  olustur: boolean;
  ayar: OfisYaml;
  ofisYamlYolu: string;
  veriDizini?: string;
  db?: Db;
  ev?: string;
}

export interface ProjeYolPlani {
  /** YAML'a yazılacak gerçek (kanonik) dizin yolu. */
  gercekYol: string;
  /** `mkdir` yapılacak hedef yol (`olustur: true` iken). */
  hedef: string;
  /** `olustur: true` iken proje kökünün kanonik yolu (sonraki realpath doğrulaması için). */
  kanonikKok: string | null;
  /** Yeni klasör oluşturulacak mı. */
  olustur: boolean;
  /** Geri alma için ilk eksik ata dizin; oluşturulmayacaksa null. */
  ilkEksik: string | null;
}

/** `~` ve `~/` önekini ev dizinine genişletir. */
export function yolGenislet(yol: string, ev = homedir()): string {
  if (yol === '~') return ev;
  if (yol.startsWith('~/')) return join(ev, yol.slice(2));
  return yol;
}

/** `ofis.projeKoku` yoksa varsayılan `~/Documents/Projelerim` (mutlak yol). */
export function projeKokuDizini(veri: OfisYaml | null | undefined, ev = homedir()): string {
  const ham = veri?.ofis?.projeKoku?.trim();
  if (ham !== undefined && ham.length > 0) {
    const acik = yolGenislet(ham, ev);
    if (isAbsolute(acik)) return resolve(acik);
  }
  return resolve(join(ev, 'Documents', 'Projelerim'));
}

/** Klon kökü: `github.klonKoku` varsa o, yoksa `ofis.projeKoku` / varsayılan kök. */
export function klonKokuDizini(veri: OfisYaml | null | undefined, ev = homedir()): string {
  const klon = veri?.github?.klonKoku?.trim();
  if (klon !== undefined && klon.length > 0) {
    const acik = yolGenislet(klon, ev);
    if (isAbsolute(acik)) return resolve(acik);
  }
  return projeKokuDizini(veri, ev);
}

/** `hedef`, `kok` dizininin kesinlikle altında mı (`hedef === kok` false döner). */
export function icindeMi(kok: string, hedef: string): boolean {
  const fark = relative(kok, hedef);
  return fark !== '' && !fark.startsWith('..') && !isAbsolute(fark);
}

/**
 * Var olan en derin ata dizini `realpathSync` ile çözüp kalan parçaları ekler.
 * macOS `/var` → `/private/var` veya sembolik bağları dizin henüz yokken de yakalar.
 */
export function kanonikYol(yol: string): string {
  let mevcut = resolve(yol);
  const kalan: string[] = [];
  for (;;) {
    try {
      const gercek = realpathSync(mevcut);
      return kalan.length === 0 ? gercek : join(gercek, ...kalan.reverse());
    } catch {
      const ust = dirname(mevcut);
      if (ust === mevcut) return kalan.length === 0 ? mevcut : join(mevcut, ...kalan.reverse());
      kalan.push(basename(mevcut));
      mevcut = ust;
    }
  }
}

/** Envanterde `cloneState === 'local'` olan reponun yerel yolu; yoksa null. */
export function envanterYerelYolu(db: Db | undefined, repoId: string | null | undefined): string | null {
  if (db === undefined || !repoId) return null;
  try {
    const repo = new EnvanterDeposu(db).repoBul(repoId);
    return repo?.cloneState === 'local' && repo.localPath ? repo.localPath : null;
  } catch {
    return null;
  }
}

function hataKodu(hata: unknown): string | undefined {
  return typeof hata === 'object' && hata !== null && 'code' in hata && typeof hata.code === 'string'
    ? hata.code
    : undefined;
}

/** Diskteki klasör durumunu ve (varsa) gerçek yolunu ölçer. */
export function klasorDurumuOlc(yol: string | null): { durum: PanoKlasorDurumu; gercekYol: string | null } {
  if (yol === null) return { durum: 'yok', gercekYol: null };
  try {
    const bilgi = statSync(yol);
    if (!bilgi.isDirectory()) return { durum: 'dizin_degil', gercekYol: null };
    return { durum: 'var', gercekYol: realpathSync(yol) };
  } catch {
    return { durum: 'yok', gercekYol: null };
  }
}

/** Proje klasörünü sırayla `projeler.<id>.yol` → envanter `localPath` üzerinden çözer. */
export function projeYoluCoz(proje: ProjeTanimi, ofisYamlYolu: string, db?: Db): ProjeYolBilgisi {
  const ham = proje.yol !== undefined
    ? projeKoku(proje.yol, ofisYamlYolu)
    : envanterYerelYolu(db, proje.repoId);
  if (ham === null) return { yol: null, durum: 'yok', gercekYol: null };
  const olcum = klasorDurumuOlc(ham);
  return { yol: olcum.gercekYol ?? resolve(ham), durum: olcum.durum, gercekYol: olcum.gercekYol };
}

function baskaProjeKullaniyorMu(g: ProjeYolDogrulamaGirdisi, kanonikHedef: string): boolean {
  for (const [id, proje] of Object.entries(g.ayar.projeler ?? {})) {
    if (id === g.projeId) continue;
    const ham = proje.yol !== undefined
      ? projeKoku(proje.yol, g.ofisYamlYolu)
      : envanterYerelYolu(g.db, proje.repoId);
    if (ham !== null && kanonikYol(ham) === kanonikHedef) return true;
  }
  return false;
}

export function ilkEksikDizin(hedef: string): string | null {
  let mevcut = resolve(hedef);
  let eksik: string | null = null;
  for (;;) {
    try {
      lstatSync(mevcut);
      return eksik;
    } catch (hata) {
      if (hataKodu(hata) !== 'ENOENT') return eksik;
      eksik = mevcut;
      const ust = dirname(mevcut);
      if (ust === mevcut) return eksik;
      mevcut = ust;
    }
  }
}

/**
 * `proje.yolAyarla` doğrulaması (A4):
 * mutlak ya da `~/`; `$HOME` değil; uygulama veri dizini değil; başka projenin yolu değil;
 * `olustur:false` → realpath dizin; `olustur:true` → yalnız `projeKoku` altında, boş olmayan dizini ezmez.
 */
export function projeYoluHazirla(g: ProjeYolDogrulamaGirdisi): ProjeYolPlani {
  const ev = g.ev ?? homedir();
  const ham = g.yol.trim();
  if (ham.length === 0 || ham.includes('\0') || (!ham.startsWith('/') && !ham.startsWith('~/'))) {
    throw new IpcHatasi('gecersiz_yol', 'Proje yolu mutlak (/...) ya da ~/ ile başlamalıdır');
  }
  const hedef = resolve(yolGenislet(ham, ev));
  const kanonik = kanonikYol(hedef);
  const kanonikEv = kanonikYol(ev);
  const kanonikVeri = kanonikYol(g.veriDizini ?? yollariBelirle({ ev }).veri);

  if (kanonik === parse(kanonik).root) {
    throw new IpcHatasi('gecersiz_yol', 'Kök dizin proje klasörü olamaz');
  }
  if (kanonik === kanonikEv) {
    throw new IpcHatasi('gecersiz_yol', 'Ev dizini proje klasörü olamaz');
  }
  if (kanonik === kanonikVeri || icindeMi(kanonikVeri, kanonik)) {
    throw new IpcHatasi('gecersiz_yol', 'Uygulama veri dizini proje klasörü olamaz');
  }
  if (baskaProjeKullaniyorMu(g, kanonik)) {
    throw new IpcHatasi('yol_cakismasi', 'Bu klasör başka bir projeye bağlı');
  }

  if (!g.olustur) {
    const olcum = klasorDurumuOlc(hedef);
    if (olcum.durum === 'yok') {
      throw new IpcHatasi(GOREV_HATA_KODLARI.projeKlasoruYok, 'Proje klasörü bulunamadı');
    }
    if (olcum.durum === 'dizin_degil' || olcum.gercekYol === null) {
      throw new IpcHatasi('yol_dizin_degil', 'Seçilen yol bir klasör değil');
    }
    return { gercekYol: olcum.gercekYol, hedef, kanonikKok: null, olustur: false, ilkEksik: null };
  }

  const kanonikKok = kanonikYol(projeKokuDizini(g.ayar, ev));
  if (!icindeMi(kanonikKok, kanonik)) {
    throw new IpcHatasi('yol_kok_disi', 'Yeni klasör yalnız proje kökü altında oluşturulabilir');
  }

  let lstatVar = false;
  try {
    lstatSync(hedef);
    lstatVar = true;
  } catch (hata) {
    if (hataKodu(hata) !== 'ENOENT') throw new IpcHatasi('gecersiz_yol', 'Hedef yol okunamadı');
  }
  if (lstatVar) {
    const olcum = klasorDurumuOlc(hedef);
    if (olcum.durum !== 'var' || olcum.gercekYol === null) {
      throw new IpcHatasi('yol_dizin_degil', 'Hedef yol zaten bir dosya veya bozuk bağ olarak var');
    }
    if (readdirSync(olcum.gercekYol).length > 0) {
      throw new IpcHatasi('yol_bos_degil', 'Hedef klasör zaten var ve boş değil');
    }
    return { gercekYol: olcum.gercekYol, hedef, kanonikKok, olustur: false, ilkEksik: null };
  }

  return { gercekYol: kanonik, hedef, kanonikKok, olustur: true, ilkEksik: ilkEksikDizin(hedef) };
}

/** Planlanan yeni dizini oluşturur ve realpath'in hâlâ proje kökü altında olduğunu doğrular. */
export async function projeKlasoruOlustur(plan: ProjeYolPlani): Promise<string> {
  if (!plan.olustur) return plan.gercekYol;
  await mkdir(plan.hedef, { recursive: true });
  const gercek = realpathSync(plan.hedef);
  if (plan.kanonikKok !== null && !icindeMi(kanonikYol(plan.kanonikKok), gercek)) {
    await bosKlasorleriGeriAl(plan.hedef, plan.ilkEksik);
    throw new IpcHatasi('yol_kok_disi', 'Yeni klasör yalnız proje kökü altında oluşturulabilir');
  }
  return gercek;
}

/** YAML yazımı başarısız olursa yeni açılan boş dizinleri güvenle geri alır. */
export async function bosKlasorleriGeriAl(hedef: string, ilkEksik: string | null): Promise<void> {
  if (ilkEksik === null) return;
  let mevcut = resolve(hedef);
  const sinir = resolve(ilkEksik);
  for (;;) {
    try {
      await rmdir(mevcut);
    } catch {
      break;
    }
    if (mevcut === sinir) break;
    const ust = dirname(mevcut);
    if (ust === mevcut) break;
    mevcut = ust;
  }
}
