// Kök yardımcı köprüsü: `sudo -n /Library/PrivilegedHelperTools/meanval-kok` çağrısı, zod doğrulaması
// ve telefonun açık anahtar kopyasıyla erken Ed25519 imza denetimi (asıl otorite kök yardımcıdır).
import { execFile } from 'node:child_process';
import {
  ACIK_ANAHTAR_BAYT, b64e, cwdGecerliMi, ed25519Dogrula, komutGecerliMi, utf8, yoneticiOnayMetni,
} from '@ofis/mobil-protokol';
import { z } from 'zod';

export const SUDO_YOLU = '/usr/bin/sudo';
export const KOK_YARDIMCI_YOLU = '/Library/PrivilegedHelperTools/meanval-kok';
export const CALISTIR_EK_SURE_SN = 15;
export const DURUM_ZAMAN_ASIMI_MS = 10_000;
const CIKTI_TAMPON_SINIRI = 4 * 1024 * 1024;

export interface YardimciExecSecenekleri {
  stdin?: string;
  zamanAsimiMs: number;
  maxBuffer?: number;
}

export interface YardimciExecSonucu {
  stdout: string;
  stderr: string;
  cikisKodu: number | null;
  hata?: Error;
}

export type YardimciExecFile = (
  dosya: string,
  argumanlar: readonly string[],
  secenekler: YardimciExecSecenekleri,
) => Promise<YardimciExecSonucu>;

export const YardimciCalistirCiktisiSemasi = z.object({
  durum: z.enum(['tamam', 'hata', 'red']),
  kod: z.string().max(120).optional(),
  cikisKodu: z.int().min(-255).max(255).optional(),
  cikti: z.string().optional(),
  kesildi: z.boolean().optional(),
});

export const YardimciDurumSemasi = z.object({
  kurulu: z.boolean(),
  iptal: z.boolean().optional(),
  parmakIzi: z.string().max(120).optional(),
  makineId: z.string().min(16).max(64).optional(),
});

export type YardimciCalistirSonucu = z.infer<typeof YardimciCalistirCiktisiSemasi>;

export interface YardimciDurumu {
  kurulu: boolean;
  iptal: boolean;
  parmakIzi?: string;
  makineId?: string;
}

export interface YardimciIstegi {
  istekId: string;
  nonce: string;
  bitisMs: number;
  sureSn: number;
  cwd: string;
  komut: string;
  makineId?: string;
}

export interface KokYardimciSecenekleri {
  execFile?: YardimciExecFile;
  sudoYolu?: string;
  yardimciYolu?: string;
  /** Telefonun açık anahtar kopyası (32 bayt ham Ed25519); erken doğrulama için. */
  acikAnahtar?: Uint8Array | (() => Uint8Array | undefined);
  /** Biliniyorsa makine kimliği; yoksa `durum()`'dan okunur. */
  makineId?: string;
}

export interface CalistirSecenekleri {
  acikAnahtar?: Uint8Array;
  makineId?: string;
}

export function varsayilanExecFile(
  dosya: string,
  argumanlar: readonly string[],
  secenekler: YardimciExecSecenekleri,
): Promise<YardimciExecSonucu> {
  return new Promise((coz) => {
    const alt = execFile(
      dosya,
      [...argumanlar],
      {
        encoding: 'utf8',
        timeout: secenekler.zamanAsimiMs,
        killSignal: 'SIGKILL',
        maxBuffer: secenekler.maxBuffer ?? CIKTI_TAMPON_SINIRI,
        windowsHide: true,
      },
      (hata, stdout, stderr) => {
        if (hata === null) {
          coz({ stdout, stderr, cikisKodu: 0 });
          return;
        }
        const hamKod = (hata as { code?: unknown }).code;
        coz({
          stdout,
          stderr,
          cikisKodu: typeof hamKod === 'number' ? hamKod : null,
          hata,
        });
      },
    );
    if (alt.stdin !== null) {
      alt.stdin.on('error', () => undefined);
      if (secenekler.stdin !== undefined) alt.stdin.end(secenekler.stdin, 'utf8');
      else alt.stdin.end();
    }
  });
}

function jsonAyristir<T>(metin: string, sema: z.ZodType<T>): T | null {
  const kirpilmis = metin.trim();
  if (kirpilmis.length === 0) return null;
  try {
    const sonuc = sema.safeParse(JSON.parse(kirpilmis));
    return sonuc.success ? sonuc.data : null;
  } catch {
    return null;
  }
}

function zamanAsimiMi(hata: Error | undefined): boolean {
  if (hata === undefined) return false;
  const bilgi = hata as { code?: unknown; killed?: unknown };
  return bilgi.code === 'ETIMEDOUT' || bilgi.killed === true;
}

function kuruluDegilMi(sonuc: YardimciExecSonucu): boolean {
  const kod = (sonuc.hata as { code?: unknown } | undefined)?.code;
  if (kod === 'ENOENT' || kod === 'EACCES') return true;
  return /password is required|no tty present|command not found|no such file|not allowed to execute/i.test(sonuc.stderr);
}

export class KokYardimci {
  readonly #execFile: YardimciExecFile;
  readonly #sudoYolu: string;
  readonly #yardimciYolu: string;
  #acikAnahtar: Uint8Array | (() => Uint8Array | undefined) | undefined;
  #makineId: string | undefined;

  constructor(sec: KokYardimciSecenekleri = {}) {
    this.#execFile = sec.execFile ?? varsayilanExecFile;
    this.#sudoYolu = sec.sudoYolu ?? SUDO_YOLU;
    this.#yardimciYolu = sec.yardimciYolu ?? KOK_YARDIMCI_YOLU;
    this.#acikAnahtar = sec.acikAnahtar;
    this.#makineId = sec.makineId;
  }

  acikAnahtarAyarla(anahtar: Uint8Array | undefined): void {
    this.#acikAnahtar = anahtar;
  }

  get onbellekMakineId(): string | undefined {
    return this.#makineId;
  }

  async durum(): Promise<YardimciDurumu> {
    let sonuc: YardimciExecSonucu;
    try {
      sonuc = await this.#execFile(this.#sudoYolu, ['-n', this.#yardimciYolu, 'durum'], {
        zamanAsimiMs: DURUM_ZAMAN_ASIMI_MS,
      });
    } catch {
      return { kurulu: false, iptal: false };
    }
    const ayrik = jsonAyristir(sonuc.stdout, YardimciDurumSemasi);
    if (ayrik === null) return { kurulu: false, iptal: false };
    if (ayrik.makineId !== undefined) this.#makineId = ayrik.makineId;
    return {
      kurulu: ayrik.kurulu,
      iptal: ayrik.iptal ?? false,
      ...(ayrik.parmakIzi === undefined ? {} : { parmakIzi: ayrik.parmakIzi }),
      ...(ayrik.makineId === undefined ? {} : { makineId: ayrik.makineId }),
    };
  }

  async calistir(istek: YardimciIstegi, imza: string, sec: CalistirSecenekleri = {}): Promise<YardimciCalistirSonucu> {
    if (!komutGecerliMi(istek.komut) || !cwdGecerliMi(istek.cwd)) {
      return { durum: 'red', kod: 'gecersiz_istek' };
    }
    const acik = sec.acikAnahtar ?? (typeof this.#acikAnahtar === 'function' ? this.#acikAnahtar() : this.#acikAnahtar);
    if (acik !== undefined) {
      const erken = await this.#erkenDogrula(istek, imza, acik, sec.makineId);
      if (erken !== null) return erken;
    }
    const stdin = JSON.stringify({
      istekId: istek.istekId,
      nonce: istek.nonce,
      bitisMs: istek.bitisMs,
      sureSn: istek.sureSn,
      cwd: istek.cwd,
      komut: istek.komut,
      imza,
    });
    const zamanAsimiMs = (istek.sureSn + CALISTIR_EK_SURE_SN) * 1000;
    let sonuc: YardimciExecSonucu;
    try {
      sonuc = await this.#execFile(this.#sudoYolu, ['-n', this.#yardimciYolu, 'calistir'], { stdin, zamanAsimiMs });
    } catch {
      return { durum: 'hata', kod: 'yardimci_hatasi' };
    }
    const ayrik = jsonAyristir(sonuc.stdout, YardimciCalistirCiktisiSemasi);
    if (ayrik !== null) return ayrik;
    if (zamanAsimiMi(sonuc.hata)) return { durum: 'hata', kod: 'zaman_asimi' };
    if (kuruluDegilMi(sonuc)) return { durum: 'red', kod: 'yardimci_kurulu_degil' };
    return { durum: 'hata', kod: 'yardimci_hatasi' };
  }

  async #erkenDogrula(
    istek: YardimciIstegi,
    imza: string,
    acik: Uint8Array,
    verilenMakineId: string | undefined,
  ): Promise<YardimciCalistirSonucu | null> {
    if (acik.length !== ACIK_ANAHTAR_BAYT) return { durum: 'red', kod: 'imza_gecersiz' };
    const bilinen = verilenMakineId ?? this.#makineId;
    if (istek.makineId !== undefined && bilinen !== undefined && istek.makineId !== bilinen) {
      return { durum: 'red', kod: 'imza_gecersiz' };
    }
    const makineId = verilenMakineId ?? istek.makineId ?? this.#makineId ?? (await this.durum()).makineId;
    if (makineId === undefined) return { durum: 'red', kod: 'makine_kimligi_yok' };
    const metin = await yoneticiOnayMetni({
      makineId,
      istekId: istek.istekId,
      nonce: istek.nonce,
      bitisMs: istek.bitisMs,
      sureSn: istek.sureSn,
      cwd: istek.cwd,
      komut: istek.komut,
    });
    const gecerli = await ed25519Dogrula(b64e(acik), imza, utf8(metin));
    return gecerli ? null : { durum: 'red', kod: 'imza_gecersiz' };
  }
}
