// Telefondan imzalı yönetici komutu: liste (mac → tel), karar ve anahtar (tel → mac), imzalanan metin, karakter kuralı, risk rozetleri.
// Host güvenilmez taşıyıcıdır: yükte özet/hash alanı yok; telefon özetleri ekrandaki metinden kendisi hesaplar.
// yukler.ts buradan alır; tersi yok (b64 şeması bu yüzden burada yerel).
import { z } from 'zod';
import { ACIK_ANAHTAR_BAYT, sha256 } from './anahtar.js';
import { B64URL_DESENI, b64Uzunlugu, utf8 } from './b64.js';
import { Kimlik22Semasi } from './kimlik.js';

const Tam = z.int().nonnegative();
const b64Bayt = (bayt: number) => z.string().length(b64Uzunlugu(bayt)).regex(B64URL_DESENI);

export const YONETICI_KOMUT_EN_COK = 4000;
export const YONETICI_CWD_EN_COK = 1024;
export const YONETICI_SONUC_DURUMLARI = ['tamam', 'hata', 'reddedildi', 'suresi_doldu'] as const;
export const YONETICI_ONAY_ONEKI = 'meanval-kok/v1/onay';

export const YONETICI_ROZETLERI = ['kalici_silme', 'uzak_betik', 'kullanici_yurutulebilir', 'guven_capasi', 'ag'] as const;
export type YoneticiRozeti = (typeof YONETICI_ROZETLERI)[number];

/**
 * Ortak karakter kuralı (test/vektorler/yonetici-karakter.json; Cep ve Swift aynı): Cc, Cf, Zl, Zp, Cs, Co,
 * U+0020 dışı tüm Zs ve sürümden bağımsız açık liste (Hangul dolgu, Moğol ayırıcı, varyasyon seçiciler, ek tutturucular).
 */
export const YASAK_KARAKTER =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}\u115F\u3164\uFFA0\u180E\uFFF9-\uFFFB]|\u1160|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}]|(?! )\p{Zs}/u;

/** Uzunluk Unicode skalar sayısıdır (UTF-16 birimi değil); dev girdi baştan elenir. */
function metinGecerliMi(metin: string, enCok: number): boolean {
  if (metin.length === 0 || metin.length > enCok * 2) return false;
  if ([...metin].length > enCok || YASAK_KARAKTER.test(metin)) return false;
  return metin.normalize('NFC') === metin;
}

/** Komut: boş değil, ≤4000 skalar, yasak karakter yok (tek satır), NFC. */
export function komutGecerliMi(komut: string): boolean {
  return metinGecerliMi(komut, YONETICI_KOMUT_EN_COK);
}

/** Çalışma dizini: mutlak ('/' ile başlar), ≤1024 skalar, yasak karakter yok, NFC. */
export function cwdGecerliMi(cwd: string): boolean {
  return cwd.startsWith('/') && metinGecerliMi(cwd, YONETICI_CWD_EN_COK);
}

const KomutSemasi = z.string().refine(komutGecerliMi, 'geçersiz komut');
const CwdSemasi = z.string().refine(cwdGecerliMi, 'geçersiz cwd');
const UcKimlikSemasi = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);
const ParmakIziSemasi = z.string().regex(/^[0-9a-f]{4}( [0-9a-f]{4}){7}$/);

export const YoneticiSonucSemasi = z.strictObject({
  durum: z.enum(YONETICI_SONUC_DURUMLARI),
  cikisKodu: z.int().min(-255).max(255).optional(),
  sonSatirlar: z.array(z.string().max(500)).max(20).optional(),
});

export const YoneticiIstegiSemasi = z.strictObject({
  istekId: Kimlik22Semasi,
  komut: KomutSemasi,
  cwd: CwdSemasi,
  isteyen: z.string().max(120),
  dogrulanmis: z.boolean(),
  sureSn: z.int().min(1).max(900),
  bitis: Tam,
  nonce: UcKimlikSemasi,
  makineId: UcKimlikSemasi,
  rozetler: z.array(z.enum(YONETICI_ROZETLERI)).max(8),
  sonuc: YoneticiSonucSemasi.optional(),
});

/** Kurulu anahtar durumu ve bekleyen istekler; modRev/rev diğer durum yükleri gibi. Özet alanı yok. */
export const YoneticiListeYukuSemasi = z.strictObject({
  tur: z.literal('yonetici.liste'),
  modRev: Tam,
  rev: Tam,
  kurulum: z.strictObject({
    durum: z.enum(['kurulu_degil', 'kurulu', 'iptal']),
    parmakIzi: ParmakIziSemasi.optional(),
  }),
  istekler: z.array(YoneticiIstegiSemasi).max(10),
});

/** Telefonun kararı; imza yalnız onayda ve zorunlu (64 bayt Ed25519). */
export const YoneticiKararYukuSemasi = z
  .strictObject({
    tur: z.literal('yonetici.karar'),
    islemId: Kimlik22Semasi,
    istekId: Kimlik22Semasi,
    karar: z.enum(['onayla', 'reddet']),
    imza: b64Bayt(64).optional(),
  })
  .refine((y) => (y.karar === 'onayla') === (y.imza !== undefined), 'imza yalnız onayda ve zorunlu');

/** Telefonun yönetici açık anahtarı (Ed25519 ham, 32 bayt); Mac'te kurulum için bekletilir. */
export const YoneticiAnahtarYukuSemasi = z.strictObject({
  tur: z.literal('yonetici.anahtar'),
  islemId: Kimlik22Semasi,
  acik: b64Bayt(ACIK_ANAHTAR_BAYT),
});

export type YoneticiSonucu = z.infer<typeof YoneticiSonucSemasi>;
export type YoneticiIstegi = z.infer<typeof YoneticiIstegiSemasi>;
export type YoneticiListeYuku = z.infer<typeof YoneticiListeYukuSemasi>;
export type YoneticiKararYuku = z.infer<typeof YoneticiKararYukuSemasi>;
export type YoneticiAnahtarYuku = z.infer<typeof YoneticiAnahtarYukuSemasi>;

export function hexe(baytlar: Uint8Array): string {
  return Array.from(baytlar, (b) => b.toString(16).padStart(2, '0')).join('');
}

export type YoneticiOnayGirdisi = {
  makineId: string;
  istekId: string;
  nonce: string;
  bitisMs: number;
  sureSn: number;
  cwd: string;
  komut: string;
};

/** İmzalanan metin (Swift kök yardımcısıyla birebir; sonda satır sonu yok). */
export async function yoneticiOnayMetni(g: YoneticiOnayGirdisi): Promise<string> {
  const cwdOzeti = hexe(await sha256(utf8(g.cwd)));
  const komutOzeti = hexe(await sha256(utf8(g.komut)));
  return [YONETICI_ONAY_ONEKI, g.makineId, g.istekId, g.nonce, String(g.bitisMs), String(g.sureSn), cwdOzeti, komutOzeti].join('\n');
}

/** Açık anahtar parmak izi: sha256'nın ilk 16 baytı, 4'lü hex gruplar boşlukla. */
export async function parmakIzi(acik: Uint8Array): Promise<string> {
  const hex = hexe((await sha256(new Uint8Array(acik))).slice(0, 16));
  return hex.match(/.{4}/g)!.join(' ');
}

// Risk rozetleri: saf, bağımlılıksız tek kaynak. Host kendi kalkan sınıflandırıcısıyla birleştirir; Cep aynı fonksiyonu
// komut metninden yerel çalıştırır (host rozeti kaldıramaz). Sezgiseldir: fazla uyarı, eksikten iyidir.

/** Basit komut: sözler (tırnaklar çözülmüş, yönlendirme hedefleri hariç), boru zinciri ve borudan beslenme. */
interface Parca {
  readonly sozler: readonly string[];
  readonly zincir: number;
  readonly borudan: boolean;
}

const SISTEM_DIZINLERI = ['/usr/bin/', '/bin/', '/usr/sbin/', '/sbin/', '/usr/libexec/'] as const;
const SARMALAYICI = new Set(['env', 'sudo', 'command', 'builtin', 'nohup', 'time', 'exec', 'nice', 'caffeinate']);
const DEGERLI_SECENEK = new Set(['-u', '--unset', '--user', '-g', '--group', '-n', '-C', '-S']);
const ANAHTAR_SOZ = new Set(['!', '{', '}', 'if', 'then', 'else', 'elif', 'fi', 'do', 'done', 'while', 'until']);
const ATAMA = /^[A-Za-z_][A-Za-z_0-9]*=/;
const TEHLIKELI_ATAMA = /^(?:PATH|DYLD_[A-Za-z_0-9]*|LD_[A-Za-z_0-9]*)=/;
const ATAMA_KOMUTU = new Set(['export', 'declare', 'typeset', 'readonly', 'local']);
const YORUMLAYICI = /^(?:sh|bash|zsh|dash|ksh|fish|python[0-9.]*|perl[0-9.]*|ruby|node|osascript|php|swift|eval)$/;
const SATIR_ICI_KOD = /^-[A-Za-z]*[ce][A-Za-z]*$|^--(?:eval|command|print)$/;
const INDIRICI = new Set(['curl', 'wget', 'fetch']);
const AG_KOMUTLARI = new Set([
  'curl', 'wget', 'fetch', 'scp', 'ssh', 'sftp', 'nc', 'ncat', 'netcat', 'socat', 'rsync', 'ftp', 'telnet', 'softwareupdate',
]);
const AG_ALT_KOMUTLARI: Readonly<Record<string, ReadonlySet<string>>> = {
  git: new Set(['clone', 'fetch', 'pull', 'push', 'ls-remote']),
  brew: new Set(['install', 'reinstall', 'upgrade', 'update', 'fetch', 'tap']),
  pip: new Set(['install', 'download']),
  pip3: new Set(['install', 'download']),
  npm: new Set(['install', 'i', 'add', 'ci']),
  pnpm: new Set(['install', 'i', 'add']),
  gem: new Set(['install']),
};
const URL_DESENI = /(?:https?|ftp|sftp|ssh|rsync|git|wss?):\/\//i;
const SILME_ARACLARI = new Set(['srm', 'shred', 'wipe']);
const DISK_SILME = /^(?:erase|zero|secureerase|deletevolume|deletecontainer|deletesnapshot)/i;
const GUVEN_KOMUTLARI = new Set(['security', 'launchctl', 'visudo']);
const GUVEN_YOLLARI =
  /\/etc\/sudoers|\/Library\/PrivilegedHelperTools|\/var\/db\/meanval-kok|\/Library\/Launch(?:Daemons|Agents)|\/Library\/Keychains/i;
const UZAK_BETIK_BORU =
  /\b(?:curl|wget|fetch)\b[^|]*\|\s*(?:(?:env|sudo|command)\s+)*(?:\/[\w/.-]*\/)?(?:sh|bash|zsh|dash|ksh|fish|python[0-9.]*|perl|ruby|node|osascript)\b/i;
const UZAK_BETIK_IKAME = /\b(?:sh|bash|zsh|dash|ksh|source|\.)\b[^;&|]*(?:<\(|`|\$\()\s*(?:curl|wget|fetch)\b/i;

function temelAd(yol: string): string {
  return yol.slice(yol.lastIndexOf('/') + 1);
}

/** POSIX yolunu `.` ve `..` çözerek sadeleştirir (dosya sistemine bakmaz). */
function yolSadelestir(yol: string): string {
  const yigin: string[] = [];
  for (const p of yol.split('/')) {
    if (p === '' || p === '.') continue;
    if (p === '..') yigin.pop();
    else yigin.push(p);
  }
  return `/${yigin.join('/')}`;
}

/** Kabuk metnini basit komutlara böler; yalnız rozet sezgisi içindir (tam kabuk ayrıştırıcısı değil). */
function parcala(komut: string): Parca[] {
  const parcalar: Parca[] = [];
  let sozler: string[] = [];
  let soz = '';
  let sozVar = false;
  let yonlendirme = false;
  let zincir = 0;
  let borudan = false;
  const sozBitir = (): void => {
    if (sozVar) {
      if (!yonlendirme) sozler.push(soz);
      yonlendirme = false;
    }
    soz = '';
    sozVar = false;
  };
  const parcaBitir = (boru: boolean): void => {
    sozBitir();
    yonlendirme = false;
    if (sozler.length > 0) parcalar.push({ sozler, zincir, borudan });
    sozler = [];
    if (!boru) zincir++;
    borudan = boru;
  };
  for (let i = 0; i < komut.length; i++) {
    const k = komut[i] ?? '';
    const sonraki = komut[i + 1] ?? '';
    if (k === "'") {
      const son = komut.indexOf("'", i + 1);
      const bitis = son === -1 ? komut.length : son;
      soz += komut.slice(i + 1, bitis);
      sozVar = true;
      i = bitis;
    } else if (k === '"') {
      let j = i + 1;
      for (; j < komut.length && komut[j] !== '"'; j++) {
        if (komut[j] === '\\' && j + 1 < komut.length) j++;
        soz += komut[j] ?? '';
      }
      sozVar = true;
      i = j;
    } else if (k === '\\') {
      soz += sonraki;
      sozVar = true;
      i++;
    } else if (k === ' ' || k === '\t') {
      sozBitir();
    } else if (k === '#' && !sozVar) {
      break;
    } else if (k === '|') {
      if (sonraki === '|') i++;
      else if (sonraki === '&') i++;
      parcaBitir(sonraki !== '|');
    } else if (k === '&' && sonraki === '>') {
      sozBitir();
      i++;
      if (komut[i + 1] === '>') i++;
      yonlendirme = true;
    } else if (k === '&' || k === ';' || k === '(' || k === ')' || k === '`') {
      if (k === '&' && sonraki === '&') i++;
      parcaBitir(false);
    } else if (k === '$' && sonraki === '(') {
      parcaBitir(false);
      i++;
    } else if (k === '<' && sonraki === '(') {
      parcaBitir(false);
      i++;
    } else if (k === '>' || k === '<') {
      if (/^[0-9]+$/.test(soz)) sozVar = false;
      sozBitir();
      while (/[<>&|]/.test(komut[i + 1] ?? '')) i++;
      yonlendirme = true;
    } else {
      soz += k;
      sozVar = true;
    }
  }
  parcaBitir(false);
  return parcalar;
}

/** Sarmalayıcı, anahtar söz ve atamalardan sonraki ilk yürütülebilirin konumu; atamalar ayrıca döner. */
function ilkIkili(sozler: readonly string[]): { konum: number; atamalar: string[] } {
  const atamalar: string[] = [];
  let sarmalayici = false;
  for (let i = 0; i < sozler.length; i++) {
    const s = sozler[i] ?? '';
    if (ANAHTAR_SOZ.has(s)) continue;
    if (ATAMA.test(s)) {
      atamalar.push(s);
      continue;
    }
    if (SARMALAYICI.has(temelAd(s))) {
      sarmalayici = true;
      continue;
    }
    if (sarmalayici && s.startsWith('-')) {
      if (DEGERLI_SECENEK.has(s)) i++;
      continue;
    }
    return { konum: i, atamalar };
  }
  return { konum: -1, atamalar };
}

function kullaniciYoluMu(yol: string): boolean {
  if (yol.startsWith('~') || /[$`]/.test(yol)) return true;
  if (!yol.includes('/')) return false;
  if (!yol.startsWith('/')) return true;
  const temiz = yolSadelestir(yol);
  return !SISTEM_DIZINLERI.some((onek) => temiz.startsWith(onek));
}

function silmeMi(ad: string, args: readonly string[]): boolean {
  if (SILME_ARACLARI.has(ad) || /^(?:mkfs|newfs)/.test(ad)) return true;
  if ((ad === 'rm' || ad === 'unlink') && args.some((a) => !a.startsWith('-'))) return true;
  if (ad === 'tmutil') return args[0] === 'delete';
  if (ad === 'diskutil') return args.some((a) => DISK_SILME.test(a));
  if (ad === 'dd') return args.some((a) => a.startsWith('of='));
  return ad === 'find' && args.includes('-delete');
}

function agMi(ad: string, args: readonly string[]): boolean {
  if (AG_KOMUTLARI.has(ad)) return true;
  const alt = AG_ALT_KOMUTLARI[ad];
  return alt !== undefined && args.some((a) => alt.has(a));
}

/** Komuttan yinelenmeyen risk rozetlerini protokol sırasıyla çıkarır. */
export function yoneticiRozetleri(komut: string): YoneticiRozeti[] {
  const bulunan = new Set<YoneticiRozeti>();
  if (UZAK_BETIK_BORU.test(komut) || UZAK_BETIK_IKAME.test(komut)) bulunan.add('uzak_betik');
  if (GUVEN_YOLLARI.test(komut)) bulunan.add('guven_capasi');
  if (URL_DESENI.test(komut)) bulunan.add('ag');
  const indiriciZincirleri = new Set<number>();
  for (const parca of parcala(komut)) {
    const { konum, atamalar } = ilkIkili(parca.sozler);
    if (atamalar.some((a) => TEHLIKELI_ATAMA.test(a))) bulunan.add('kullanici_yurutulebilir');
    const ham = parca.sozler[konum];
    if (ham === undefined) continue;
    const ad = temelAd(ham);
    const args = parca.sozler.slice(konum + 1);
    if (kullaniciYoluMu(ham)) bulunan.add('kullanici_yurutulebilir');
    if (ATAMA_KOMUTU.has(ad) && args.some((a) => TEHLIKELI_ATAMA.test(a))) bulunan.add('kullanici_yurutulebilir');
    if ((ad === 'source' || ad === '.') && args.length > 0) bulunan.add('kullanici_yurutulebilir');
    if (YORUMLAYICI.test(ad)) {
      const betik = args.some((a) => !a.startsWith('-') || SATIR_ICI_KOD.test(a));
      if (betik || ad === 'eval') bulunan.add('kullanici_yurutulebilir');
      else if (parca.borudan) bulunan.add(indiriciZincirleri.has(parca.zincir) ? 'uzak_betik' : 'kullanici_yurutulebilir');
    }
    if (INDIRICI.has(ad)) indiriciZincirleri.add(parca.zincir);
    if (silmeMi(ad, args)) bulunan.add('kalici_silme');
    if (GUVEN_KOMUTLARI.has(ad)) bulunan.add('guven_capasi');
    if (agMi(ad, args)) bulunan.add('ag');
  }
  return YONETICI_ROZETLERI.filter((r) => bulunan.has(r));
}
