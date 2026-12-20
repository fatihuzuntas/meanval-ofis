// Host girişi (plan §3.1, §3.2): kilit + canlı soket ön denetimi → onaylı yapılandırma → db + migration
// → kalıcı kayıt modu (+ sözlük) → metotlar → token (bellek → sunucu) → kilit altında canlı soket
// denetimi → token diske → bind → hazır. Canlı (farklı kilit dosyalı eski sürüm dahil) host'un
// token'ı ve pid'i ezilmez; soket göründüğü anda diskteki token geçerlidir.
// Kullanım: node --disable-warning=ExperimentalWarning main.js [--veri-dizini <yol>] [--gelistirme]
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { servisleriKur, type Kompozisyon, type OfisServisleri, type ServisDikisleri, type YapilandirmaKaynagi } from './baslat/index.js';
import { KayitModu, type TakmaAdlar } from './cikis/kayitModu.js';
import { dbModDeposu } from './cikis/modDeposu.js';
import { sozlukKaynagi } from './cikis/sozluk.js';
import { ConfigYazici } from './config/yazici.js';
import { ConfigYukleyici } from './config/yukleyici.js';
import { dbAc, type Db } from './db.js';
import type { IntakeOturumlari } from './intake/oturum.js';
import { IpcSunucusu } from './ipc/sunucu.js';
import { KAPANIS_UST_SURE_MS, takilmadanCik } from './kapanisBekcisi.js';
import { tokenOlustur, tokenSil, tokenYaz } from './ipc/token.js';
import { migrationUygula } from './migrations/index.js';
import { OlayYazici } from './olayYazici.js';
import { BaskaHostCanliHatasi, soketYokla, tekOrnekAl, type TekOrnekKilidi } from './tekOrnek.js';
import { ozelDizinHazirla, yollariBelirle, type OfisYollari, type YolSecenekleri } from './yollar.js';

export type { ServisDikisleri, YapilandirmaKaynagi } from './baslat/index.js';

/** tsc çıktısında `.js` ağacını sıralı topla; `paket/` (esbuild çıktısı) ve `node_modules` girmez. */
function jsDosyalari(kok: string, alt = ''): string[] {
  const sonuc: string[] = [];
  const girdiler = readdirSync(join(kok, alt), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const g of girdiler) {
    const goreli = alt === '' ? g.name : `${alt}/${g.name}`;
    if (g.isDirectory()) {
      if (alt === '' && g.name === 'paket') continue;
      if (g.name !== 'node_modules') sonuc.push(...jsDosyalari(kok, goreli));
    } else if (g.isFile() && g.name.endsWith('.js')) sonuc.push(goreli);
  }
  return sonuc;
}

/** Paket kökündeki `package.json` bağımlılıklarından `@ofis/*` adları, sıralı; okunamazsa boş. */
function workspaceBagimliliklari(paketKok: string): string[] {
  try {
    const ham: unknown = JSON.parse(readFileSync(join(paketKok, 'package.json'), 'utf8'));
    const bag = typeof ham === 'object' && ham !== null ? (ham as Record<string, unknown>)['dependencies'] : undefined;
    if (typeof bag !== 'object' || bag === null) return [];
    return Object.keys(bag).filter(ad => ad.startsWith('@ofis/')).sort();
  } catch {
    return [];
  }
}

/**
 * Derleme sürümü (`icerik-<16 hex>`). Masaüstü başlatacağı girişin sürümünü el sıkışmadaki `hostVersion` ile
 * karşılaştırır (kusur 30); güncellemeden sonra eski detached host böyle fark edilir. Paketli tek dosya
 * (`host.mjs`) ve kaynak (`.ts`, testler) için dosya özeti. Geliştirmede (`dist/main.js`, tsc dosya başına
 * çıktı) giriş dizinindeki tüm `.js` ağacının özeti (F8): `main.ts` dışındaki dosyalarda yapılan düzeltmeler de sürümü
 * değiştirir; host'un yüklediği `@ofis/*` bağımlılıklarının `dist` `.js` ağacı da `<ad>/<yol>` önekiyle eklenir.
 * Biçim `apps/desktop/src/main/hostBaslatici.ts` `hostGirisSurumu` ile aynıdır. Okunamazsa null.
 */
export function dosyaSurumu(yol: string): string | null {
  try {
    const ozet = createHash('sha256');
    if (!yol.endsWith('.js')) ozet.update(readFileSync(yol));
    else {
      if (!statSync(yol).isFile()) return null;
      const kok = dirname(yol);
      for (const goreli of jsDosyalari(kok)) ozet.update(`${goreli}\0`).update(readFileSync(join(kok, goreli))).update('\0');
      const paketKok = dirname(kok);
      for (const ad of workspaceBagimliliklari(paketKok)) {
        const bagDist = join(paketKok, 'node_modules', ad, 'dist');
        if (!statSync(bagDist, { throwIfNoEntry: false })?.isDirectory()) continue;
        for (const goreli of jsDosyalari(bagDist)) {
          ozet.update(`${ad}/${goreli}\0`).update(readFileSync(join(bagDist, goreli))).update('\0');
        }
      }
    }
    return `icerik-${ozet.digest('hex').slice(0, 16)}`;
  } catch {
    return null;
  }
}

export const HOST_SURUMU = dosyaSurumu(fileURLToPath(import.meta.url)) ?? '0.0.0';
export const CIKIS_KULLANIM = 64; // EX_USAGE
export const CIKIS_NODE_SURUMU = 69; // EX_UNAVAILABLE

/** `--veri-dizini <yol>` ya da `--veri-dizini=<yol>`; yoksa undefined, değeri bozuksa null. */
export function veriDiziniArgumani(argv: readonly string[]): string | null | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--veri-dizini') {
      const deger = argv[i + 1];
      return deger !== undefined && deger.length > 0 && !deger.startsWith('--') ? deger : null;
    }
    if (arg?.startsWith('--veri-dizini=')) {
      const deger = arg.slice('--veri-dizini='.length);
      return deger.length > 0 ? deger : null;
    }
  }
  return undefined;
}

export interface CalisanHost {
  readonly yollar: OfisYollari;
  readonly yazici: OlayYazici;
  readonly sunucu: IpcSunucusu;
  /** Kompozisyondaki servisler (orkestrasyon ve testler için). */
  readonly servisler: OfisServisleri;
  /** Düzenli kapanış: kabul durur → flush → db → token → soket/pid/kilit. Tekrar çağrılabilir. */
  kapat(): Promise<void>;
  /** Kapanış sürerken beklenen aşama (ör. `servisler: envanter`); kapanış yoksa null. */
  kapanisAsamasi(): string | null;
}

/** `--gelistirme` bayrağı (geliştirme ad alanı: YAML, Keychain, Telegram varsayılanı). */
export function gelistirmeArgumani(argv: readonly string[]): boolean {
  return argv.includes('--gelistirme');
}

export interface HostSecenekleri extends YolSecenekleri {
  hostVersion?: string;
  /**
   * Onaylı yapılandırma; kilit alındıktan sonra, ofis.db'den ÖNCE çağrılır. Verilirse kayıt modu
   * sözlüğü ve `macBildirimdeAd` buradan okunur. Yükleme hatası host'u durdurmaz (sözlük yok →
   * fail-closed). Üretimde `cliCalistir` ConfigYukleyici verir.
   */
  yapilandirma?: (yollar: OfisYollari, yazici: ConfigYazici) => Promise<YapilandirmaKaynagi>;
  /**
   * Kayıt modu sözlüğü (yapılandırmadan önce gelir). İkisi de yoksa sözlük "yüklenmedi" sayılır:
   * mod açıkken ad içerebilen çıkış fail-closed olur.
   */
  takmaAdlar?: () => TakmaAdlar;
  /** İş Kabul oturumları (araçsız sağlayıcı bağlı); yoksa intake.* `saglayici_yok` döner. */
  intake?: IntakeOturumlari;
  /** Tek örnek kilidi için toplam bekleme (varsayılan `KILIT_BUTCESI_MS`). */
  kilitButcesiMs?: number;
  /** Servis kompozisyonu dikişleri (sahte ağ/CLI/SDK/Keychain); üretimde boş. */
  servis?: ServisDikisleri;
  /** Boşta kapanma (plan §3.2 madde 5) tamamlanınca çağrılır; üretimde süreç çıkar. */
  bostaKapandi?: () => void;
}

export async function hostBaslat(sec: HostSecenekleri = {}): Promise<CalisanHost> {
  const yollar = yollariBelirle(sec);
  const hostVersion = sec.hostVersion ?? HOST_SURUMU;
  await ozelDizinHazirla(yollar.veri);

  // 1. Kilit: soket ve token'a dokunmadan önce. İkinci host burada 75 ile reddedilir.
  const kilit: TekOrnekKilidi = await tekOrnekAl({
    kilitYolu: yollar.hostLock,
    pidYolu: yollar.hostPid,
    ...(sec.kilitButcesiMs === undefined ? {} : { kilitButcesiMs: sec.kilitButcesiMs }),
  });
  // Farklı kilit dosyası kullanan eski sürüm host'u canlıysa hiçbir dosyaya dokunmadan çık.
  // (Başka yoklama hatası burada yutulur; soketAc aynı denetimi yapıp hatayı fırlatır.)
  if ((await soketYokla(yollar.hostSock).catch(() => 'yok' as const)) === 'canli') {
    await kilit.birak();
    throw new BaskaHostCanliHatasi(yollar.hostSock);
  }

  let sunucu: IpcSunucusu | null = null;
  let db: Db | null = null;
  let yazici: OlayYazici | null = null;
  let komp: Kompozisyon | null = null;
  let yazilanToken: string | null = null;
  let kapaniyor: Promise<void> | null = null;
  let asama: string | null = null;
  const kapanisAsamasi = (): string | null =>
    asama === 'servisler' ? `servisler: ${komp?.kapanisAsamasi() ?? '-'}` : asama;

  const kapat = (): Promise<void> => {
    kapaniyor ??= (async () => {
      try {
        asama = 'soket';
        await sunucu?.kapat();
        // Servisler ters sırada: arka plan durur, son olaylar yazıcıdan önce düşer.
        asama = 'servisler';
        await komp?.durdur();
        yazici?.kapat();
      } finally {
        asama = 'db/token/kilit';
        db?.kapat();
        if (yazilanToken !== null) await tokenSil(yollar.veri, yazilanToken);
        await kilit.birak();
        asama = null;
      }
    })();
    return kapaniyor;
  };

  try {
    // 2. Onaylı yapılandırma: ofis.db oluşmadan önce (ilk kurulum izi yanlış okunmasın).
    const configYazici = new ConfigYazici();
    const yapilandirma = await yapilandirmaYukle(sec, yollar, configYazici);
    // 3. DB: dosya türü/sahip/izin denetimi dbAc içinde, sonra migration.
    db = dbAc(yollar.ofisDb);
    migrationUygula(db);
    // Kayıt modu kaldırıldı: host hep kapalı açılır; kalıcı kayıttan yalnız revizyon ileri alınır.
    const sozluk = sec.takmaAdlar ?? (yapilandirma === null ? undefined : sozlukKaynagi(() => yapilandirma.etkinYapilandirma()));
    const mod = new KayitModu({ depo: dbModDeposu(db), ...(sozluk === undefined ? {} : { takmaAdlar: sozluk }) });
    const s = new IpcSunucusu({ soketYolu: yollar.hostSock, hostVersion, kayitModu: mod });
    sunucu = s;
    const y = new OlayYazici(db);
    yazici = y;
    // Servis kompozisyonu (baslat/): kur + RPC kaydı; arka plan bind sonrası başlar.
    const k = await servisleriKur({
      yollar, db, sunucu: s, yazici: y, kayitModu: mod, hostVersion, kaynak: yapilandirma, configYazici,
      dikis: sec.servis ?? {},
      ...(sec.intake === undefined ? {} : { intakeM0: sec.intake }),
      bostaKapat: () => {
        void kapat().finally(() => sec.bostaKapandi?.());
      },
    });
    komp = k;
    // 4. Token bellekte üretilir ve sunucuya verilir; kabul bundan önce başlamaz.
    const token = tokenOlustur();
    s.tokenAyarla(token);
    // 5. Kilit altında canlı soket denetimi (canlıysa BaskaHost; token ve pid'e dokunulmaz), bayat temizlik;
    // ardından token diske ve bind: soket göründüğü anda diskteki token geçerlidir.
    await kilit.soketAc(yollar.hostSock, async () => {
      await tokenYaz(yollar.veri, token);
      yazilanToken = token;
      await s.dinle();
    });
    await k.baslat();
    return { yollar, yazici: y, sunucu: s, servisler: k.servisler, kapat, kapanisAsamasi };
  } catch (hata) {
    await kapat().catch(() => undefined);
    throw hata;
  }
}

/** Yapılandırma yükleyicisini çağırır; hata host'u durdurmaz (sözlük yok → fail-closed). */
async function yapilandirmaYukle(
  sec: HostSecenekleri, yollar: OfisYollari, yazici: ConfigYazici,
): Promise<YapilandirmaKaynagi | null> {
  if (sec.yapilandirma === undefined) return null;
  try {
    return await sec.yapilandirma(yollar, yazici);
  } catch (hata) {
    console.error('Yapılandırma yüklenemedi; kayıt modu sözlüğü yok (fail-closed):', hata);
    return null;
  }
}

/** Üretim yapılandırması: ofis.yaml + Keychain'li onaylı taban (plan §5.4). */
async function uretimYapilandirmasi(yollar: OfisYollari, yazici: ConfigYazici): Promise<YapilandirmaKaynagi> {
  const yukleyici = new ConfigYukleyici(yollar.ofisYaml, { veriDizini: yollar.veri, gelistirme: yollar.gelistirme, yazici });
  await yukleyici.yukle();
  return yukleyici;
}

/** Komut satırı girişinin süreç dikişleri (testte sahte süreç). */
export interface CliOrtami {
  argv: readonly string[];
  nodeSurumu: string;
  /** Sinyal dinleyicisi (`process.once`). */
  sinyal: (ad: 'SIGTERM' | 'SIGINT', fn: () => void) => void;
  cik: (kod: number) => void;
  baslat: (sec: HostSecenekleri) => Promise<CalisanHost>;
  hata: (metin: string, ayrinti?: unknown) => void;
  /** Sinyalle kapanışın üst süresi (varsayılan `KAPANIS_UST_SURE_MS`). */
  kapanisUstSureMs?: number;
}

function surecOrtami(): CliOrtami {
  return {
    argv: process.argv.slice(2),
    nodeSurumu: process.versions.node,
    sinyal: (ad, fn) => void process.once(ad, fn),
    // Havuzda takılı istek varsa process.exit join'de asılı kalır; bekçi gerekirse SIGKILL'e düşer.
    cik: (kod) => void takilmadanCik(kod),
    baslat: hostBaslat,
    hata: (metin, ayrinti) => (ayrinti === undefined ? console.error(metin) : console.error(metin, ayrinti)),
  };
}

/**
 * Sinyal dinleyicileri host açılmadan ÖNCE kurulur (kusur 44): açılış sırasında gelen SIGTERM/SIGINT
 * varsayılan ölümle temizliksiz çıkış yapmaz; açılış bitince düzenli kapanış (flush, token, soket, kilit) yapılır.
 */
export async function cliCalistir(o: CliOrtami = surecOrtami()): Promise<void> {
  const ana = Number(o.nodeSurumu.split('.')[0]);
  if (ana !== 24) {
    o.hata(`Host Node 24 ister; bulunan ${o.nodeSurumu}`);
    o.cik(CIKIS_NODE_SURUMU);
    return;
  }
  const veriDizini = veriDiziniArgumani(o.argv);
  if (veriDizini === null) {
    o.hata('Kullanım: host [--veri-dizini <yol>] [--gelistirme]');
    o.cik(CIKIS_KULLANIM);
    return;
  }
  let host: CalisanHost | null = null;
  let istenen: string | null = null;
  let cikildi = false;
  const birKezCik = (kod: number): void => {
    if (cikildi) return;
    cikildi = true;
    o.cik(kod);
  };
  const kapatVeCik = (h: CalisanHost): void => {
    // Aktif koşu varsa kesinti kaydı (interrupted) beklenir, üst süre yok (motor.durdur tasarımı).
    const ms = o.kapanisUstSureMs ?? KAPANIS_UST_SURE_MS;
    const ustSure = h.servisler.orkestra.aktifSayisi > 0 ? undefined : setTimeout(() => {
      o.hata(`Kapanış ${ms} ms içinde bitmedi; bekleyen: ${h.kapanisAsamasi() ?? 'bilinmiyor'}`);
      birKezCik(1);
    }, ms);
    h.kapat().then(
      () => {
        clearTimeout(ustSure);
        birKezCik(0);
      },
      (hata: unknown) => {
        clearTimeout(ustSure);
        o.hata('Kapanış hatası:', hata);
        birKezCik(1);
      },
    );
  };
  const durdur = (sinyal: string): void => {
    if (istenen !== null) return;
    istenen = sinyal;
    o.hata(`${sinyal} alındı; host kapanıyor`);
    // Açılış sürüyorsa kapanış açılış bitince yapılır.
    if (host !== null) kapatVeCik(host);
  };
  o.sinyal('SIGTERM', () => durdur('SIGTERM'));
  o.sinyal('SIGINT', () => durdur('SIGINT'));
  try {
    host = await o.baslat({
      gelistirme: gelistirmeArgumani(o.argv),
      yapilandirma: uretimYapilandirmasi,
      bostaKapandi: () => {
        o.hata('Boşta kapanma koşulu sağlandı; host kapandı');
        o.cik(0);
      },
      ...(veriDizini === undefined ? {} : { veri: veriDizini }),
    });
  } catch (hata) {
    if (hata instanceof BaskaHostCanliHatasi) {
      o.hata(hata.message);
      o.cik(hata.cikisKodu);
      return;
    }
    o.hata('Host başlatılamadı:', hata);
    o.cik(1);
    return;
  }
  if (istenen !== null) {
    kapatVeCik(host);
    return;
  }
  o.hata(`Host hazır: ${host.yollar.hostSock}`);
}

function dogrudanCalistirildiMi(): boolean {
  const betik = process.argv[1];
  if (betik === undefined) return false;
  try {
    return realpathSync(betik) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (dogrudanCalistirildiMi()) void cliCalistir();
