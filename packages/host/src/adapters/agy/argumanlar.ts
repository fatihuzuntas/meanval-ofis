// agy komut satırı argüman kurucu (plan §6.5, spike S3 §1/§5/§8).
// -p konumsaldır (hemen ardından "" gelir); prompt stdin'den stream-json ile gider.
import type { Erisim, KosuTanimi } from '@ofis/contracts';

const OTURUM_ID_DESENI = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MODEL_DESENI = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export interface AgyArgumanSecenekleri {
  /** Kalkan açıkken oturumluk --settings dosya yolu. */
  ayarDosyasi?: string;
  /** Resume oturum kimliği (`--conversation`). */
  conversationId?: string;
}

export function oturumIdDogrula(sessionId: string): string {
  if (!OTURUM_ID_DESENI.test(sessionId)) {
    throw new Error('Geçersiz agy oturum kimliği');
  }
  return sessionId;
}

function modelDogrula(model: string): string {
  if (!MODEL_DESENI.test(model)) {
    throw new Error('Geçersiz agy model kimliği');
  }
  return model;
}

function yolDogrula(yol: string, etiket: string): string {
  if (yol.length === 0 || /[\r\n\0]/.test(yol)) {
    throw new Error(`Geçersiz ${etiket} yolu`);
  }
  return yol;
}

export function zamanAsimiSaniyesi(zamanAsimiDk: number): number {
  return Math.max(1, Math.ceil(zamanAsimiDk * 60));
}

export function agyErisimiDogrula(erisim: Erisim): void {
  if (erisim === 'aracsiz') throw new Error('agy araçsız erişimi desteklemiyor');
}

/**
 * `agy -p ""` argüman dizisini kurar.
 * S3 §1: `-p` konumsaldır; hemen ardından bayrak gelirse çıkış 2 hatası verir.
 * `--input-format stream-json` yalnız `--output-format stream-json` ile çalışır.
 */
export function agyArgumanlari(t: KosuTanimi, sec: AgyArgumanSecenekleri = {}): string[] {
  agyErisimiDogrula(t.erisim);
  const args: string[] = [
    '-p',
    '',
    '--output-format',
    'stream-json',
    '--input-format',
    'stream-json',
    '--model',
    modelDogrula(t.model),
  ];
  if (t.effort !== undefined) args.push('--effort', t.effort);

  // Proje kökü + ek dizinler (tekrarsız); S3 §7: --add-dir içindeki AGENTS.md de okunur.
  const dizinler = new Set<string>([yolDogrula(t.cwd, 'cwd')]);
  for (const ek of t.ekDizinler) dizinler.add(yolDogrula(ek, 'ekDizin'));
  for (const d of dizinler) args.push('--add-dir', d);

  // Sınırı, git onaylarında duraklayan host sayacı uygular.
  args.push('--print-timeout', '0s');

  if (t.erisim === 'salt-okunur') {
    // S3 §5: güvenlik sınırı değildir; yalnızca yazma/komut eğilimini azaltır.
    args.push('--mode', 'plan');
  }

  if (sec.ayarDosyasi !== undefined) {
    args.push('--settings', yolDogrula(sec.ayarDosyasi, 'settings'));
  }

  const oturumId = sec.conversationId ?? t.resumeSessionId;
  if (oturumId !== undefined) {
    args.push('--conversation', oturumIdDogrula(oturumId));
  }

  return args;
}
