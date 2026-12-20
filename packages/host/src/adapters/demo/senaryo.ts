// Demo senaryosu: `{tMs, olay}` satırları (plan §6.6). Aynı biçim fixture JSONL dosyalarında da kullanılır.
import { KosuOlayiSemasi, type KosuOlayiGovdesi } from '@ofis/contracts';

export interface DemoSatiri {
  /** Koşu başlangıcından itibaren ms (x1 hızda). */
  tMs: number;
  olay: KosuOlayiGovdesi;
}

export class SenaryoHatasi extends Error {
  constructor(mesaj: string) {
    super(mesaj);
    this.name = 'SenaryoHatasi';
  }
}

function nesneMi(d: unknown): d is Record<string, unknown> {
  return typeof d === 'object' && d !== null && !Array.isArray(d);
}

/** Tek satır ya da dizi olarak gelen girdiyi doğrular; tMs azalamaz, olay şemaya uymalı. */
export function senaryoDogrula(girdi: readonly unknown[]): DemoSatiri[] {
  let onceki = 0;
  return girdi.map((satir, i) => {
    if (!nesneMi(satir) || typeof satir['tMs'] !== 'number' || !Number.isFinite(satir['tMs']) || satir['tMs'] < 0) {
      throw new SenaryoHatasi(`${i + 1}. satır: tMs geçerli bir sayı olmalı`);
    }
    if (satir['tMs'] < onceki) throw new SenaryoHatasi(`${i + 1}. satır: tMs azalamaz`);
    onceki = satir['tMs'];
    const olay = satir['olay'];
    // Kimlik alanları çalışma anında eklenir; doğrulama için yer tutucularla tamamla.
    const deneme = KosuOlayiSemasi.safeParse({
      ...(nesneMi(olay) ? olay : {}), provider: 'demo', accountId: 'x', runId: 'x', seq: 0, ts: 0,
    });
    if (!nesneMi(olay) || !deneme.success) throw new SenaryoHatasi(`${i + 1}. satır: olay şemaya uymuyor`);
    return { tMs: satir['tMs'], olay: olay as KosuOlayiGovdesi };
  });
}

/** JSONL metnini (satır başına bir `{tMs, olay}`) ayrıştırır. */
export function senaryoYukle(jsonl: string): DemoSatiri[] {
  const satirlar = jsonl.split(/\r?\n/).filter(s => s.trim() !== '');
  const ham = satirlar.map((s, i) => {
    try {
      return JSON.parse(s) as unknown;
    } catch {
      throw new SenaryoHatasi(`${i + 1}. satır geçerli JSON değil`);
    }
  });
  return senaryoDogrula(ham);
}

/** Onay beklemeyen, kısa varsayılan senaryo (0 token, süreç yok). */
export const VARSAYILAN_SENARYO: readonly DemoSatiri[] = senaryoDogrula([
  { tMs: 0, olay: { type: 'started' } },
  { tMs: 200, olay: { type: 'text', text: 'Demo çalışan göreve başladı.' } },
  { tMs: 600, olay: { type: 'tool_use', phase: 'start', kind: 'read', ad: 'Read', ozet: 'README.md', araId: 'd1' } },
  { tMs: 900, olay: { type: 'tool_use', phase: 'end', kind: 'read', ad: 'Read', ozet: 'README.md', ok: true, araId: 'd1' } },
  { tMs: 1200, olay: { type: 'usage', in: 120, out: 48, cache: 0, costUsd: 0 } },
  { tMs: 1500, olay: { type: 'done', rapor: 'Demo rapor: iş tamamlandı.' } },
]);
