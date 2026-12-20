// Oturum içi kimlik değişimi (/clear, /resume): SessionStart'ın yeni kimliği bellekte (yuva) hemen tutulur, böylece
// aynı transkript ikinci PTY'de açılmaz. DB'ye yazım ertelenir: kimlik hesabın dizininde ve hedef klasörde
// doğrulanınca (Stop'ta ya da çıkışta) yazılır. Kanca token'ıyla gönderilen sahte kimlik DB'ye hiç ulaşmaz.
import type { TerminalDepo } from './depo.js';
import type { TerminalGecmisi } from './gecmis.js';
import type { CanliTerminal } from './acilis.js';
import type { TerminalYuvalari } from './yuva.js';

/** Stop olaylarında olumsuz doğrulama sonrası en çok bu kadar yeniden denenir. */
export const DOGRULAMA_DENEME_SINIRI = 3;

export interface OturumKimligiBagimliliklari {
  yuvalar: Pick<TerminalYuvalari, 'canliSessionMi' | 'oturumDegisti'>;
  depo: Pick<TerminalDepo, 'sessionGuncelle'>;
  /** Yoksa DB'ye hiç yazılmaz (fail-closed). */
  gecmis: Partial<Pick<TerminalGecmisi, 'oturumDogrula'>>;
  log?: (satir: string) => void;
}

export class TerminalOturumKimligi {
  readonly #b: OturumKimligiBagimliliklari;

  constructor(b: OturumKimligiBagimliliklari) {
    this.#b = b;
  }

  /** SessionStart: başka canlı terminalin kimliği değilse yuva hemen güncellenir, DB yazımı beklemeye alınır. */
  oturumBasladi(c: CanliTerminal, sessionId: string): void {
    if (sessionId === c.kancaSessionId) return;
    if (this.#b.yuvalar.canliSessionMi(sessionId)) return;
    this.#b.yuvalar.oturumDegisti(c.termId, sessionId);
    c.kancaSessionId = sessionId;
    c.bekleyenSessionId = sessionId === c.sessionId ? undefined : sessionId;
    c.dogrulamaDenemesi = 0;
  }

  /** Stop: bekleyen kimlik varsa ve doğrulama sürmüyorsa (deneme sınırı içinde) doğrulanır. */
  durdu(c: CanliTerminal): void {
    if (c.bekleyenSessionId === undefined || c.dogrulamaDenemesi >= DOGRULAMA_DENEME_SINIRI) return;
    // Süren doğrulama eski kimliğe ait olabilir: bitince bir kez daha denenir.
    if (c.dogrulama !== undefined) {
      c.dogrulamaTekrar = true;
      return;
    }
    void this.#baslat(c);
  }

  /** Çıkış: süren doğrulama beklenir, kimlik hâlâ bekliyorsa son kez doğrulanır. Hata yutulur. */
  async kapanista(c: CanliTerminal): Promise<void> {
    if (c.dogrulama !== undefined) await c.dogrulama;
    if (c.bekleyenSessionId !== undefined) await this.#baslat(c);
  }

  #baslat(c: CanliTerminal): Promise<void> {
    const p: Promise<void> = this.#dogrula(c).finally(() => {
      if (c.dogrulama !== p) return;
      c.dogrulama = undefined;
      if (c.dogrulamaTekrar && !c.bitti) {
        c.dogrulamaTekrar = false;
        this.durdu(c);
      }
    });
    c.dogrulama = p;
    return p;
  }

  async #dogrula(c: CanliTerminal): Promise<void> {
    const kimlik = c.bekleyenSessionId;
    const { gecmis } = this.#b;
    if (kimlik === undefined || gecmis.oturumDogrula === undefined) return;
    c.dogrulamaDenemesi += 1;
    // Eşzamanlı fırlatma da olumsuz sayılır (Stop yolunda işlenmemiş ret kalmaz).
    const gecerli = await Promise.resolve()
      .then(() => gecmis.oturumDogrula?.(kimlik, c.hedef, c.hesapId) ?? false)
      .catch(() => false);
    // Uçuşta yeni SessionStart geldiyse eski sonuç atılır.
    if (!gecerli || c.bekleyenSessionId !== kimlik) return;
    c.bekleyenSessionId = undefined;
    try {
      // Kimlik başka ofis satırına aitse satır değişmez; yuva yine bu terminalde kalır.
      if (this.#b.depo.sessionGuncelle(c.termId, kimlik)) c.sessionId = kimlik;
    } catch {
      this.#b.log?.('terminal oturum kimliği yazılamadı');
    }
  }
}
