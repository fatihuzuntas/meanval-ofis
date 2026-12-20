// Ham çıktı kaydı: `kosular/<runId>/raw.jsonl` (plan §6.2). Redaksiyonlu, 0600, yalnız ekleme.
// Ham çıktı DB'ye girmez. Sınıf etiketi `is` dışında olan (kişisel) içerik hiç yazılmaz.
import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { redact, redactDerin } from '@ofis/contracts';
import { kisiselAlanVarMi } from '../../olayYazici.js';
import { ozelDizinHazirla } from '../../yollar.js';

export const HAM_KAYIT_DOSYASI = 'raw.jsonl';
const RUN_ID_DESENI = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export type HamKaynak = 'stdout' | 'stderr';

export class HamKayit {
  private sira: Promise<void> = Promise.resolve();
  private kapali = false;

  private constructor(readonly yol: string, private readonly dosya: FileHandle, private readonly simdi: () => number) {}

  /** `kosularDizini/<runId>/raw.jsonl` dosyasını açar (yoksa 0700 dizin + 0600 dosya). */
  static async ac(kosularDizini: string, runId: string, simdi: () => number = Date.now): Promise<HamKayit> {
    if (!RUN_ID_DESENI.test(runId)) throw new Error('Geçersiz runId (yol güvenliği)');
    const dizin = join(kosularDizini, runId);
    await ozelDizinHazirla(kosularDizini);
    await ozelDizinHazirla(dizin);
    const yol = join(dizin, HAM_KAYIT_DOSYASI);
    const dosya = await open(yol, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    try {
      const bilgi = await dosya.stat();
      const uid = process.getuid?.();
      if (!bilgi.isFile() || bilgi.nlink !== 1 || (uid !== undefined && bilgi.uid !== uid)) {
        throw new Error('Ham kayıt özel bir dosya değil');
      }
      await dosya.chmod(0o600);
      return new HamKayit(yol, dosya, simdi);
    } catch (hata) {
      await dosya.close();
      throw hata;
    }
  }

  /** Bir ham çıktı satırını redakte edip ekler. Yazım sırası çağrı sırasıdır. */
  yaz(satir: string, kaynak: HamKaynak = 'stdout'): Promise<void> {
    const kayit = JSON.stringify({ ts: this.simdi(), k: kaynak, v: hazirla(satir) });
    const is = this.sira.then(async () => {
      if (this.kapali) throw new Error('HamKayit kapalı');
      await this.dosya.appendFile(`${kayit}\n`);
    });
    // Zincir bir hatadan sonra da ilerlesin; hata çağırana döner.
    this.sira = is.catch(() => undefined);
    return is;
  }

  async kapat(): Promise<void> {
    await this.sira;
    if (this.kapali) return;
    this.kapali = true;
    await this.dosya.close();
  }
}

/** JSON satırı yapısıyla, değilse düz metin olarak redakte eder. */
function hazirla(satir: string): unknown {
  const ayrisan = jsonDene(satir);
  if (ayrisan.ok && typeof ayrisan.deger === 'object' && ayrisan.deger !== null) {
    if (kisiselAlanVarMi(ayrisan.deger)) return { kisiselIcerikAtlandi: true };
    const yapisal = redactDerin(ayrisan.deger);
    const metin = JSON.stringify(yapisal);
    const ikinci = redact(metin);
    if (ikinci === metin) return yapisal;
    // Metin düzeyinde ek bir sır yakalandıysa yapı bozulmuş olabilir: JSON ise yapı, değilse metin.
    const tekrar = jsonDene(ikinci);
    return tekrar.ok ? tekrar.deger : ikinci;
  }
  return redact(satir);
}

function jsonDene(metin: string): { ok: true; deger: unknown } | { ok: false } {
  try {
    return { ok: true, deger: JSON.parse(metin) as unknown };
  } catch {
    return { ok: false };
  }
}
