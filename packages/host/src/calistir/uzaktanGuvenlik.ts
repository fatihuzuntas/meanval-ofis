// Telefondan (`/çalıştır`, plan §21.4) onaysız başlatılabilecek komutların beyaz listesi.
// Kara liste yerine ayrıştırma: komut yalnız `&&` ile bağlı, kabuk metakarakteri içermeyen
// parçalardan oluşur; her parça bilinen yerel geliştirme biçimine uymalıdır. Paket betiği
// çağrısında betik gövdesi ve pre/post kancaları aynı kuralla özyinelemeli denetlenir.
// Uymayan her şey (bilinmeyen ikili, yol ile betik, uzak araç, db/migrate) kapalı-güvenli reddedilir.
import { createHash } from 'node:crypto';

export type Betikler = Readonly<Record<string, string>>;

export type GuvenlikSonucu = { guvenli: true } | { guvenli: false; neden: string };

const EN_DERIN = 4;
/** `&&` dışındaki her kabuk işleci, alıntı, değişken, yönlendirme ve glob reddedilir. */
const META = /[;|&<>`$\\'"(){}\n\r*?~!#[\]]/;
const ARG = /^[A-Za-z0-9_.:/@%+,=-]+$/;
const ENV = /^([A-Z_][A-Z0-9_]*)=([A-Za-z0-9_.:/@%+,-]*)$/;
/** Yalnız bu ortam değişkenleri satır başında atanabilir (NODE_OPTIONS, DYLD_*, PATH vb. yok). */
const IZINLI_ENV = new Set(['PORT', 'HOST', 'HOSTNAME', 'BROWSER', 'FORCE_COLOR', 'NEXT_TELEMETRY_DISABLED']);
const PAKET_YONETICILERI = new Set(['npm', 'pnpm', 'yarn', 'bun']);
/** `run` yazmadan çağrılabilen betik adları (pm yerleşik komutlarıyla — deploy, publish — çakışmaz). */
const DOGRUDAN_BETIK = /^(?:dev|start|serve|preview|storybook|develop|watch)(?::[A-Za-z0-9_-]+)?$/;

/** Geliştirme sunucusu ikilileri → izinli alt komutlar (`''`: alt komutsuz, yalnız bayrak). */
const SUNUCULAR: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['vite', new Set(['', 'dev', 'serve', 'preview', 'build'])],
  ['next', new Set(['dev', 'start', 'build'])],
  ['astro', new Set(['dev', 'preview', 'build'])],
  ['nuxt', new Set(['dev'])], ['nuxi', new Set(['dev'])],
  ['remix', new Set(['dev'])], ['react-router', new Set(['dev'])],
  ['react-scripts', new Set(['start'])], ['ng', new Set(['serve'])], ['nest', new Set(['start'])],
  ['storybook', new Set(['dev'])], ['start-storybook', new Set([''])], ['expo', new Set(['start'])],
  ['gatsby', new Set(['develop'])], ['webpack', new Set(['serve'])], ['webpack-dev-server', new Set([''])],
  ['vue-cli-service', new Set(['serve'])], ['svelte-kit', new Set(['dev'])], ['tsc', new Set([''])],
  ['prisma', new Set(['generate'])],
]);
/** Yerel sunucu dosyası çalıştıran araçlar: yalnız sunucu benzeri dosya adıyla. */
const DOSYA_CALISTIRICI = new Set(['node', 'tsx', 'nodemon', 'ts-node']);
const SUNUCU_DOSYASI = /^(?:[A-Za-z0-9_-]+\/)*(?:server|sunucu|index|app|main|dev)\.(?:c|m)?[jt]sx?$/;
/** Telefondan açılan sunucu tarayıcı başlatmasın: `BROWSER` değeri betik/ikili seçebilir (vite `.js` → node). */
const ENV_SABIT: ReadonlyMap<string, string> = new Map([['BROWSER', 'none']]);
const COMPOSE_UP_BAYRAK = new Set(['-d', '--detach', '--build', '--remove-orphans', '--wait', '--no-build']);

const ret = (neden: string): GuvenlikSonucu => ({ guvenli: false, neden });
const TAMAM: GuvenlikSonucu = { guvenli: true };

/**
 * Araç ya da paket yöneticisinin kendi ayarı olarak yorumlanabilen, başka paket/dizin, kabuk, ikili
 * ya da yüklenecek modül seçen uzun bayraklar (Fable F2); `--ad=değer` biçimi de yakalanır.
 */
const YASAK_BAYRAK = new Set([
  '--exec', '--eval', '--print', '--command', '--config', '--require', '--import', '--loader',
  '--experimental-loader', '--prefix', '--workspace', '--workspaces', '--cwd', '--dir', '--filter',
  '--script-shell', '--node-options', '--userconfig', '--globalconfig',
]);
/**
 * Kısa bayraklar beyaz listeyle (Fable2 bulgu 2): `-x` (nodemon --exec), `-c` (--config) gibi anlamı araca
 * göre değişen her harf varsayılan red. `-p` port/proje, `-H` next hostname.
 */
const IZINLI_KISA = new Set(['p', 'H']);
/** Araca özgü ek kısa bayraklar: `tsc -b` (build modu). */
const ARAC_KISA: ReadonlyMap<string, ReadonlySet<string>> = new Map([['tsc', new Set(['b'])]]);
const UZUN_BAYRAK = /^--[A-Za-z0-9][A-Za-z0-9-]+$/;

/** Repo dışına çıkan değer: mutlak yol ya da `..` bileşeni. */
function yolDisariCikar(deger: string): boolean {
  return deger.startsWith('/') || deger.split('/').includes('..');
}

/** Bayrak izinli mi: tek tireli küme harf harf, `--x` (tek harf) `-x` sayılır, uzun ad yasak listeye sorulur. */
function bayrakIzinli(a: string, ek: ReadonlySet<string> | undefined): boolean {
  if (a === '--') return true;
  const ad = a.split('=')[0] ?? a;
  if (UZUN_BAYRAK.test(ad)) return !YASAK_BAYRAK.has(ad);
  const harfler = /^--?([A-Za-z0-9]+)$/.exec(ad)?.[1];
  if (harfler === undefined || (ad.startsWith('--') && harfler.length !== 1)) return false;
  return [...harfler].every((h) => IZINLI_KISA.has(h) || ek?.has(h) === true);
}

/** Betikten sonraki argümanlar: bayrak, bayrak değeri ya da `--`; çıplak alt komut yok. */
function argumanlarGuvenli(args: readonly string[], ek?: ReadonlySet<string>): boolean {
  let oncekiBayrak = false;
  for (const a of args) {
    if (!ARG.test(a)) return false;
    if (a.startsWith('-')) {
      if (!bayrakIzinli(a, ek)) return false;
      const esit = a.indexOf('=');
      if (esit >= 0 && yolDisariCikar(a.slice(esit + 1))) return false;
      oncekiBayrak = a !== '--';
      continue;
    }
    if (!oncekiBayrak || yolDisariCikar(a)) return false;
    oncekiBayrak = false;
  }
  return true;
}

/** Paket yöneticisi çağrısında betik adının konumu (`--silent`/`-s` ve `run`/`run-script` atlanır). */
function betikKonumu(t: readonly string[]): { i: number; runlu: boolean } {
  let i = 1;
  while (t[i] === '--silent' || t[i] === '-s') i++;
  const runlu = t[i] === 'run' || (t[0] === 'npm' && t[i] === 'run-script');
  return { i: runlu ? i + 1 : i, runlu };
}

function betikCagrisi(t: readonly string[], betikler: Betikler | null, derinlik: number): GuvenlikSonucu {
  const pm = t[0] ?? '';
  const { i, runlu } = betikKonumu(t);
  const ad = t[i];
  if (ad === undefined || ad.startsWith('-')) return ret('betik adı yok');
  if (!runlu && !(pm === 'npm' ? ad === 'start' : DOGRUDAN_BETIK.test(ad))) return ret(`${pm} ${ad}: run olmadan izinli değil`);
  if (betikler === null || !Object.hasOwn(betikler, ad)) return ret(`${ad}: package.json betiği yok`);
  const kalan = t.slice(i + 1);
  // npm betik adından sonraki bayrakları kendi ayarı sayar (--prefix, -w, --script-shell): yalnız `--` sonrası betiğe gider.
  if (pm === 'npm' && kalan.length > 0 && kalan[0] !== '--') return ret(`${ad}: npm'de argüman yalnız -- ile verilir`);
  if (!argumanlarGuvenli(kalan)) return ret(`${ad}: argümanlar izinli değil`);
  // Argümanlar ana betik gövdesinin sonuna eklenir (npm `--`'yı yutar): gövde eklenmiş hâliyle denetlenir.
  const ekArg = (pm === 'npm' ? kalan.slice(1) : kalan).join(' ');
  for (const kanca of [`pre${ad}`, ad, `post${ad}`]) {
    const govde = betikler[kanca];
    if (govde === undefined) continue;
    const s = komutDenetle(kanca === ad && ekArg !== '' ? `${govde} ${ekArg}` : govde, betikler, derinlik + 1);
    if (!s.guvenli) return ret(`${kanca}: ${s.neden}`);
  }
  return TAMAM;
}

function composeCagrisi(t: readonly string[]): GuvenlikSonucu {
  let i = t[0] === 'docker' ? 2 : 1;
  while (i < t.length && t[i] !== 'up') {
    const b = t[i];
    const deger = t[i + 1];
    if ((b === '-f' || b === '--file' || b === '-p' || b === '--project-name') && deger !== undefined && !deger.startsWith('-') &&
        !yolDisariCikar(deger)) i += 2;
    else return ret(`compose: ${b ?? ''} izinli değil`);
  }
  if (t[i] !== 'up') return ret('compose: yalnız up');
  return t.slice(i + 1).every((b) => COMPOSE_UP_BAYRAK.has(b)) ? TAMAM : ret('compose up: bayrak izinli değil');
}

function parcaDenetle(parca: string, betikler: Betikler | null, derinlik: number): GuvenlikSonucu {
  const tum = parca.trim().split(/\s+/).filter((x) => x !== '');
  let i = 0;
  for (; i < tum.length; i++) {
    const e = ENV.exec(tum[i] ?? '');
    if (e === null) break;
    const ad = e[1] ?? '';
    const deger = e[2] ?? '';
    if (!IZINLI_ENV.has(ad)) return ret(`${ad} ortam değişkeni izinli değil`);
    const sabit = ENV_SABIT.get(ad);
    if ((sabit !== undefined && deger !== sabit) || yolDisariCikar(deger)) return ret(`${ad}: değer izinli değil`);
  }
  const t = tum.slice(i);
  const ikili = t[0];
  if (ikili === undefined) return ret('boş komut');
  if (PAKET_YONETICILERI.has(ikili)) return betikCagrisi(t, betikler, derinlik);
  if ((ikili === 'docker' && t[1] === 'compose') || ikili === 'docker-compose') return composeCagrisi(t);
  const altlar = SUNUCULAR.get(ikili);
  if (altlar !== undefined) {
    const alt = t[1] !== undefined && !t[1].startsWith('-') ? t[1] : '';
    const kalan = alt === '' ? t.slice(1) : t.slice(2);
    if (!altlar.has(alt)) return ret(`${ikili} ${alt}: izinli değil`);
    return argumanlarGuvenli(kalan, ARAC_KISA.get(ikili)) ? TAMAM : ret(`${ikili}: argümanlar izinli değil`);
  }
  if (DOSYA_CALISTIRICI.has(ikili)) {
    let j = 1;
    if (ikili === 'tsx' && t[j] === 'watch') j++;
    while (t[j] === '--watch') j++;
    const dosya = t[j];
    if (dosya === undefined || !SUNUCU_DOSYASI.test(dosya) || dosya.split('/').includes('..')) return ret(`${ikili}: dosya izinli değil`);
    // Dosyadan sonraki argüman araca gidebilir (nodemon `-x`/`--exec`): hiçbiri kabul edilmez (Fable2 bulgu 1).
    return t.length === j + 1 ? TAMAM : ret(`${ikili}: dosyadan sonra argüman izinli değil`);
  }
  return ret(`${ikili}: beyaz listede değil`);
}

/**
 * Komut telefondan onaysız başlatılabilir mi. `betikler`: profilin çalışma dizinindeki package.json
 * betikleri (yoksa null: betik çağrısı doğrulanamaz → reddedilir). `{PORT}` yer tutucusu sayıya çevrilir.
 */
export function komutDenetle(komut: string, betikler: Betikler | null, derinlik = 0): GuvenlikSonucu {
  if (derinlik > EN_DERIN) return ret('betik zinciri çok derin');
  const duz = komut.replaceAll('{PORT}', '4100');
  if (META.test(duz.replaceAll('&&', ' '))) return ret('kabuk işleci ya da alıntı');
  for (const parca of duz.split('&&')) {
    const s = parcaDenetle(parca, betikler, derinlik);
    if (!s.guvenli) return s;
  }
  return TAMAM;
}

export type BetikGovdesi = { ad: string; govde: string };
/** `eksik`: sınır (betik sayısı, gövde uzunluğu, derinlik, ad uzunluğu) aşıldı; kart onaylanamaz. */
export type IlgiliBetikler = { betikler: BetikGovdesi[]; eksik: boolean };
const EN_COK_BETIK = 10;
const GOVDE_SINIRI = 2000;

/** Boşluk dolgusu kuyruğu gizlemesin: ardışık boşluk teke iner, satır sonu içeren dizi tek satır sonu olur. */
function bosluguDaralt(govde: string): string {
  return govde.replace(/\s+/g, (m) => (/[\n\r\u2028\u2029]/.test(m) ? '\n' : ' '));
}

/**
 * Komutun çağırdığı paket betikleri ve pre/post kancaları (Fable F4): masaüstü kartı beyaz listenin
 * yerine geçtiği için kullanıcı onayladığı gövdeleri görür. Denetimden bağımsızdır, reddedilen gövdede durmaz.
 * Sınır aşılırsa sessizce kesilmez, `eksik` döner (Fable2 bulgu 4).
 */
export function ilgiliBetikler(komut: string, betikler: Betikler | null): IlgiliBetikler {
  const sonuc: BetikGovdesi[] = [];
  let eksik = false;
  if (betikler === null) return { betikler: sonuc, eksik };
  const gez = (k: string, derinlik: number): void => {
    for (const parca of k.split(/&&|\|\||[;|&\n]/)) {
      const tum = parca.trim().split(/\s+/).filter((x) => x !== '');
      const ilk = tum.findIndex((x) => !ENV.test(x));
      const t = ilk < 0 ? [] : tum.slice(ilk);
      if (!PAKET_YONETICILERI.has(t[0] ?? '')) continue;
      const ad = t[betikKonumu(t).i];
      if (ad === undefined || ad.startsWith('-')) continue;
      for (const kanca of [`pre${ad}`, ad, `post${ad}`]) {
        if (!Object.hasOwn(betikler, kanca) || sonuc.some((b) => b.ad === kanca)) continue;
        if (derinlik > EN_DERIN || kanca.length > 200 || sonuc.length >= EN_COK_BETIK) {
          eksik = true;
          continue;
        }
        const ham = betikler[kanca] ?? '';
        const govde = bosluguDaralt(ham);
        if (govde.length > GOVDE_SINIRI) eksik = true;
        sonuc.push({ ad: kanca, govde: govde.length <= GOVDE_SINIRI ? govde : `${govde.slice(0, GOVDE_SINIRI - 1)}…` });
        gez(ham, derinlik + 1);
      }
    }
  };
  gez(komut, 0);
  return { betikler: sonuc, eksik };
}

/** Kart için güvenlik nedeni: beyaz listeye uymayan ilk parça, en çok 300 karakter; uyuyorsa null. */
export function guvenlikNedeni(komut: string, betikler: Betikler | null): string | null {
  const s = komutDenetle(komut, betikler);
  if (s.guvenli) return null;
  return s.neden.length <= 300 ? s.neden : `${s.neden.slice(0, 299)}…`;
}

/** `/çalıştır` için kısa kapı: yalnız beyaz listeye tam uyan komut true. */
export function uzaktanGuvenliMi(komut: string, betikler: Betikler | null): boolean {
  return komutDenetle(komut, betikler).guvenli;
}

/**
 * Uzaktan denetlenen sabit başlatma planı (bulgu 2): kök, cwd, komut ve package.json betik özeti.
 * Kuyrukta yeniden hesaplanan plan bununla aynı değilse başlatma yürümez, masaüstü kartı açılır.
 */
export interface BaslatmaPlani {
  kok: string;
  cwd: string;
  komut: string;
  /** Betiklerin (ad → gövde) sıralı sha256 özeti; package.json yoksa null. */
  betikOzeti: string | null;
}

export function betikOzeti(betikler: Betikler | null): string | null {
  if (betikler === null) return null;
  const sirali = Object.keys(betikler).sort().map((k) => [k, betikler[k] ?? '']);
  return createHash('sha256').update(JSON.stringify(sirali)).digest('hex');
}

export function baslatmaPlani(kok: string, profil: { komut: string; cwd?: string | undefined }, betikler: Betikler | null): BaslatmaPlani {
  return { kok, cwd: profil.cwd ?? '.', komut: profil.komut, betikOzeti: betikOzeti(betikler) };
}

export function planlarAyni(a: BaslatmaPlani, b: BaslatmaPlani): boolean {
  return a.kok === b.kok && a.cwd === b.cwd && a.komut === b.komut && a.betikOzeti === b.betikOzeti;
}
