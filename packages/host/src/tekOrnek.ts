// Tek örnek kilidi (plan §3.2 madde 2): soket yoklamadan ÖNCE süreç ömrüne bağlı dışlayıcı
// işletim sistemi kilidi (`host.kilit`, SQLite EXCLUSIVE). Kilit alındıktan sonra bayat soket
// temizliği ve bind. Kapanışta soket yalnız bind sonrası kaydedilen dev/ino eşleşirse silinir.
import { execFile } from 'node:child_process';
import { chmodSync, closeSync, constants, lstatSync, openSync, type Stats } from 'node:fs';
import { lstat, readFile, rm, unlink } from 'node:fs/promises';
import { connect } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { atomikYaz } from './ipc/token.js';

/** İkinci host bu çıkış koduyla biter; main bunu "host zaten çalışıyor" diye okur. */
export const CIKIS_BASKA_HOST = 75; // EX_TEMPFAIL

export class BaskaHostCanliHatasi extends Error {
  readonly cikisKodu = CIKIS_BASKA_HOST;
  readonly yol: string;
  constructor(yol: string) {
    super(`Başka bir host zaten çalışıyor: ${yol}`);
    this.yol = yol;
    this.name = 'BaskaHostCanliHatasi';
  }
}

export type SoketDurumu = 'canli' | 'bayat' | 'yok';

/**
 * Sokete bağlanmayı dener. Bağlanırsa (ya da bağlantı askıda kalırsa) `canli`;
 * ECONNREFUSED → `bayat`; ENOENT → `yok`. Diğer hatalar fırlatılır.
 */
export function soketYokla(yol: string, zamanAsimiMs = 1000): Promise<SoketDurumu> {
  return new Promise((coz, reddet) => {
    const soket = connect(yol);
    const bitir = (sonuc: SoketDurumu | Error): void => {
      clearTimeout(zamanlayici);
      soket.destroy();
      if (sonuc instanceof Error) reddet(sonuc);
      else coz(sonuc);
    };
    // Askıda kalan bağlantıyı canlı say: emin değilsek ikinci host açılmasın.
    const zamanlayici = setTimeout(() => bitir('canli'), zamanAsimiMs);
    soket.once('connect', () => bitir('canli'));
    soket.once('error', (hata: NodeJS.ErrnoException) => {
      if (hata.code === 'ECONNREFUSED') bitir('bayat');
      else if (hata.code === 'ENOENT') bitir('yok');
      else bitir(hata);
    });
  });
}

/**
 * `ps -o lstart= -p <pid>`; süreç yoksa null. Yerel ayardan bağımsız biçim için LC_ALL=C.
 * Host kilidi artık buna dayanmaz; başka modüller (telegram/kilit) için korunur.
 */
export function surecBaslangici(pid: number): Promise<string | null> {
  return new Promise((coz) => {
    try {
      execFile(
        '/bin/ps',
        ['-o', 'lstart=', '-p', String(pid)],
        { timeout: 5000, env: { LC_ALL: 'C', PATH: '/usr/bin:/bin' } },
        (hata, cikti) => {
          const metin = String(cikti).trim();
          coz(hata !== null || metin.length === 0 ? null : metin);
        },
      );
    } catch {
      // Eşzamanlı spawn hatası (EPERM/ENOENT, kısıtlı ortam): süreç bilinmiyor sayılır.
      coz(null);
    }
  });
}

/** SQLITE_BUSY / SQLITE_LOCKED: kilit başka bağlantıda (başka süreç ya da aynı süreçte başka örnek). */
function kilitMesgulMu(hata: unknown): boolean {
  if (typeof hata !== 'object' || hata === null || !('errcode' in hata)) return false;
  const kod = (hata as { errcode: unknown }).errcode;
  return typeof kod === 'number' && ((kod & 0xff) === 5 || (kod & 0xff) === 6);
}

/**
 * Kilit dosyasını hazırlar. Var olan dosya fs ile AÇILMAZ: aynı süreçte bir fd'yi kapatmak o
 * dosyadaki tüm fcntl kilitlerini bırakır. Senkron olduğundan oluşturma ile kapatma arasına
 * aynı süreçten başka kilit girişimi giremez.
 */
function kilitDosyasiHazirla(yol: string): Stats {
  try {
    closeSync(openSync(yol, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600));
  } catch (hata) {
    if ((hata as NodeJS.ErrnoException).code !== 'EEXIST') throw hata;
  }
  const bilgi = lstatSync(yol);
  if (bilgi.isSymbolicLink() || !bilgi.isFile()) throw new Error(`Kilit yolu düz dosya değil: ${yol}`);
  const uid = process.getuid?.();
  if (uid !== undefined && bilgi.uid !== uid) throw new Error(`Kilit dosyası başka kullanıcıya ait: ${yol}`);
  // Dizin 0700 ve bize ait; yol tabanlı chmod burada yer değiştirmeye açık değil.
  if ((bilgi.mode & 0o777) !== 0o600) chmodSync(yol, 0o600);
  return bilgi;
}

/** Kilit için toplam bekleme bütçesi: canlı sahip varsa bu süre sonunda BaskaHost. */
export const KILIT_BUTCESI_MS = 1500;

export interface SurecKilidi {
  /** Kilidi bırakır (dosya silinmez: silmek yeni sahiple eski bekleyeni ayırır). Tekrar çağrılabilir. */
  birak(): void;
}

/**
 * Süreç ömrüne bağlı dışlayıcı kilit: SQLite `locking_mode=EXCLUSIVE` + açık `BEGIN EXCLUSIVE`
 * işletim sisteminin fcntl kilidini tutar. Süreç ölünce (SIGKILL dahil) çekirdek kilidi bırakır;
 * bayat kilit tahmini, `ps`, rename/link kurtarması yoktur. Aynı süreçteki ikinci bağlantı da
 * SQLITE_BUSY alır. Dosya 0600, sahibi bu kullanıcı, sembolik bağ değil; hiç silinmez.
 */
export function surecKilidiAl(yol: string, beklemeMs = 50): SurecKilidi {
  const bilgi = kilitDosyasiHazirla(yol);
  // Kısa meşgul bekleme; eşzamanlı yükseltmede (SHARED → EXCLUSIVE) iki girişim birden düşebilir,
  // bunu `tekOrnekAl`'ın rastgele aralıklı yeniden denemesi çözer.
  const ham = new DatabaseSync(yol, { timeout: beklemeMs });
  try {
    ham.exec('PRAGMA locking_mode = EXCLUSIVE');
    ham.exec('BEGIN EXCLUSIVE');
    const sonra = lstatSync(yol);
    if (sonra.dev !== bilgi.dev || sonra.ino !== bilgi.ino) throw new Error(`Kilit dosyası değişti: ${yol}`);
  } catch (hata) {
    ham.close();
    if (kilitMesgulMu(hata)) throw new BaskaHostCanliHatasi(yol);
    throw hata;
  }
  let birakildi = false;
  return {
    birak() {
      if (birakildi) return;
      birakildi = true;
      try {
        ham.exec('ROLLBACK');
      } finally {
        ham.close();
      }
    },
  };
}

/** Yalnız gerçekten soket olan bayat dosyayı siler; normal dosyaya dokunmaz. */
async function bayatSoketSil(yol: string): Promise<void> {
  try {
    const bilgi = await lstat(yol);
    if (!bilgi.isSocket()) throw new Error(`Soket yolunda soket olmayan dosya var: ${yol}`);
    await unlink(yol);
  } catch (hata) {
    if ((hata as NodeJS.ErrnoException).code !== 'ENOENT') throw hata;
  }
}

/** Dosyayı yalnız içeriği beklenenle aynıysa siler. */
async function icerikliysaSil(yol: string, beklenen: string): Promise<void> {
  try {
    if ((await readFile(yol, 'utf8')) === beklenen) await rm(yol, { force: true });
  } catch {
    // dosya yoksa sorun değil
  }
}

export interface TekOrnekSecenekleri {
  kilitYolu: string;
  pidYolu: string;
  /** Kilit için toplam bekleme (varsayılan KILIT_BUTCESI_MS). */
  kilitButcesiMs?: number;
}

/** Eşzamanlı yükseltme yarışında ikisi birden düşerse rastgele aralıkla yeniden dener. */
async function kilitBekle(yol: string, butceMs: number): Promise<SurecKilidi> {
  const bitis = Date.now() + butceMs;
  for (;;) {
    try {
      return surecKilidiAl(yol);
    } catch (hata) {
      if (!(hata instanceof BaskaHostCanliHatasi) || Date.now() >= bitis) throw hata;
    }
    await new Promise<void>((coz) => setTimeout(coz, 10 + Math.floor(Math.random() * 40)));
  }
}

export interface TekOrnekKilidi {
  /**
   * Kilit altında: canlı soket varsa `BaskaHostCanliHatasi` (host.pid'e dokunulmadan), bayatsa
   * siler, host.pid'i yazar, `dinle` ile bind eder ve soketin dev/ino'sunu kaydeder.
   */
  soketAc(soketYolu: string, dinle: () => Promise<void>): Promise<void>;
  /** Soket (dev/ino eşleşirse) ve host.pid (içerik bizimse) temizlenir, kilit EN SON bırakılır. */
  birak(): Promise<void>;
}

export async function tekOrnekAl(sec: TekOrnekSecenekleri): Promise<TekOrnekKilidi> {
  const kilit = await kilitBekle(sec.kilitYolu, sec.kilitButcesiMs ?? KILIT_BUTCESI_MS);
  const pidMetni = `${process.pid}\n`;
  let soket: { yol: string; dev: number; ino: number } | null = null;
  let birakildi = false;
  const birak = async (): Promise<void> => {
    if (birakildi) return;
    birakildi = true;
    if (soket !== null) {
      try {
        const bilgi = await lstat(soket.yol);
        if (bilgi.dev === soket.dev && bilgi.ino === soket.ino) await unlink(soket.yol);
      } catch {
        // Sunucu kapanışı soketi zaten silmiş olabilir.
      }
    }
    try {
      await icerikliysaSil(sec.pidYolu, pidMetni);
    } finally {
      kilit.birak();
    }
  };
  return {
    async soketAc(soketYolu, dinle) {
      if (birakildi) throw new Error('Kilit bırakıldı');
      const durum = await soketYokla(soketYolu);
      // Canlı soket başka (ör. farklı kilit dosyalı eski sürüm) host'undur: pid'i de ezilmez.
      if (durum === 'canli') throw new BaskaHostCanliHatasi(soketYolu);
      if (durum === 'bayat') await bayatSoketSil(soketYolu);
      await atomikYaz(sec.pidYolu, pidMetni);
      await dinle();
      const bilgi = await lstat(soketYolu);
      soket = { yol: soketYolu, dev: bilgi.dev, ino: bilgi.ino };
    },
    birak,
  };
}
