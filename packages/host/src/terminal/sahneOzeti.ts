// Canlı terminal başına son sahne özeti (yalnız bellek): sahne yeniden kurulunca (demo/oynatım bitişi, sahne
// kapat/aç) başlangıç karesi BOSTA yerine bundan kurulur. Kurallar sahne-model terminalSahnesi ile tutarlıdır;
// özetin kimliği kancanın son SessionStart'ıdır (DB'deki eski kimlikle sahne kurulmaz). İçerik yok, olaylar
// kancaRpc'nin özel süzgecinden geçmiş hâlleriyle kopyalanır.
import type { TerminalKancaOlayi, TerminalSahneOzeti } from '@ofis/contracts';

/** Aynı anda tutulan alt ajan sınırı (özet ≤ 4 olay: ana + bekleme + 2 alt ajan). */
export const OZET_ALT_AJAN_SINIRI = 2;

interface OzetKaydi {
  sessionId: string;
  anaOlay?: TerminalKancaOlayi;
  bekleme?: TerminalKancaOlayi;
  altAjanlar: Map<string, TerminalKancaOlayi>;
}

const kopya = (olay: TerminalKancaOlayi): TerminalKancaOlayi => ({ ...olay });

export class TerminalSahneOzetleri {
  readonly #kayitlar = new Map<string, OzetKaydi>();

  olay(termId: string, olay: TerminalKancaOlayi): void {
    if (olay.olay === 'SessionStart') {
      this.#kayitlar.set(termId, { sessionId: olay.sessionId, altAjanlar: new Map() });
      return;
    }
    let k = this.#kayitlar.get(termId);
    if (olay.olay === 'SessionEnd') {
      // /resume'da eski oturumun geç gelen SessionEnd'i yeni oturumun özetini silmez.
      if (k?.sessionId === olay.sessionId) this.#kayitlar.delete(termId);
      return;
    }
    // Başka oturumun gecikmiş olayı yok sayılır (sahne modeliyle aynı).
    if (k !== undefined && k.sessionId !== olay.sessionId) return;
    if (k === undefined) {
      // Kaydı olmayan oturumda bitiş olayları özet kurmaz.
      if (olay.olay === 'PostToolUse' || olay.olay === 'PostToolUseFailure' || olay.olay === 'Stop') return;
      k = { sessionId: olay.sessionId, altAjanlar: new Map() };
      this.#kayitlar.set(termId, k);
    }
    switch (olay.olay) {
      case 'UserPromptSubmit':
        k.anaOlay = kopya(olay);
        delete k.bekleme;
        break;
      case 'PreToolUse':
        k.anaOlay = kopya(olay);
        break;
      case 'PermissionRequest':
      case 'Notification':
        k.bekleme = kopya(olay);
        break;
      case 'PostToolUse':
      case 'PostToolUseFailure':
      case 'Stop':
        delete k.anaOlay;
        delete k.bekleme;
        break;
      case 'SubagentStart':
        if (olay.ajanId !== undefined && olay.ajanId.length > 0 && !k.altAjanlar.has(olay.ajanId)
          && k.altAjanlar.size < OZET_ALT_AJAN_SINIRI) {
          k.altAjanlar.set(olay.ajanId, kopya(olay));
        }
        break;
      case 'SubagentStop':
        if (olay.ajanId !== undefined) k.altAjanlar.delete(olay.ajanId);
        break;
    }
  }

  ozet(termId: string): TerminalSahneOzeti | undefined {
    const k = this.#kayitlar.get(termId);
    if (k === undefined) return undefined;
    const olaylar = [k.anaOlay, k.bekleme, ...k.altAjanlar.values()]
      .filter((o): o is TerminalKancaOlayi => o !== undefined)
      .map((o) => ({ ...o, sessionId: k.sessionId }));
    return { sessionId: k.sessionId, olaylar };
  }

  sil(termId: string): void {
    this.#kayitlar.delete(termId);
  }
}
