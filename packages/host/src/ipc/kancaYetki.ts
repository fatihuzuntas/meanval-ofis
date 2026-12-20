// Kanca token'ının metot bazlı yetkisi: terminal kancası yalnız kendi iki metodunu çağırır,
// git/koşu kancası terminal metotlarını çağıramaz (git kancasının mevcut davranışı değişmez).
import type { Metod } from '@ofis/contracts';

/** Gömülü terminal kanca token'larının koşu kimliği öneki (`terminal:<termId>`). */
export const TERMINAL_KANCA_ONEKI = 'terminal:';

const TERMINAL_KANCA_METOTLARI: ReadonlySet<Metod> = new Set<Metod>(['kanca.terminalOlay', 'kanca.kalkanSor']);

/** `kanca` rolündeki token bu metodu çağırabilir mi. */
export function kancaMetoduYetkili(runId: string | null, metod: Metod): boolean {
  const terminal = runId !== null && runId.startsWith(TERMINAL_KANCA_ONEKI);
  return terminal === TERMINAL_KANCA_METOTLARI.has(metod);
}
