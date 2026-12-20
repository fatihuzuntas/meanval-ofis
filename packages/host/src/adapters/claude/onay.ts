import { randomUUID } from 'node:crypto';
import { aracSorusuAyristir, type GorevSorusu, type KosuOlayiGovdesi, type KosuTanimi } from '@ofis/contracts';
import { kisiselAlanVarMi } from '../../olayYazici.js';
import { metin, nesne } from './alanlar.js';
import type { ClaudeCanUseTool, ClaudeKancaYaniti, ClaudeMcpKaynagi, ClaudePreToolUse } from './sdk.js';

type OnayKarari = Pick<Extract<KosuOlayiGovdesi, { type: 'waiting_permission' }>, 'tur' | 'ozet'> & {
  izinVerilemez?: true;
};

export interface ClaudeAracCagrisi {
  ad: string;
  girdi: Record<string, unknown>;
  mcpServer?: ClaudeMcpKaynagi;
  blockedPath?: string;
}

export interface ClaudeKalkan {
  askKurallari?(t: KosuTanimi): readonly string[];
  /** Kalkan bu sunucunun her yazma aracını kartla soruyor mu (`kalkan.cikar` muafiyeti yok)? */
  mcpDenetler?(t: KosuTanimi, sunucu: string): boolean;
  degerlendir(arac: ClaudeAracCagrisi, t: KosuTanimi): OnayKarari | undefined | Promise<OnayKarari | undefined>;
  onayAc?(t: KosuTanimi, reqId: string, karar: OnayKarari, arac: ClaudeAracCagrisi, coz: (izin: boolean) => void): void;
  onayKapat?(t: KosuTanimi, reqId: string): void;
  ret?(t: KosuTanimi, karar: OnayKarari, arac: ClaudeAracCagrisi): void;
}

const RED = 'Araç çağrısına izin verilmedi.';
/** Başsız koşuda soru kutusu yok: soru kullanıcının görev kartına seçenekli gider, cevabı aynı konuşmaya yeni mesaj olur. */
export const SORU_ARACI = 'AskUserQuestion';
export const SORU_ILETILDI = 'Soru seçenekleriyle kullanıcının görev kartına iletildi; cevabı bu konuşmaya yeni mesaj olarak gelecek. '
  + 'Başka soru sorma ve tahminle ilerleme: işi burada durdur; raporda soruyu ve seçenekleri numaralı kısa liste olarak da yaz.';
const KANCA_HATASI = 'Kalkan kararı alınamadı.';

function kancaYaniti(karar: 'ask' | 'deny', neden: string): ClaudeKancaYaniti {
  return { hookSpecificOutput: {
    hookEventName: 'PreToolUse', permissionDecision: karar, permissionDecisionReason: neden,
  } };
}

function mcpKaynagi(ham: unknown): ClaudeMcpKaynagi | undefined {
  const mcp = nesne(ham);
  const name = metin(mcp?.name);
  const source = metin(mcp?.source);
  return name && source ? { name, source } : undefined;
}

export class ClaudeOnay {
  private readonly bekleyenler = new Map<string, (izin?: boolean) => void>();
  readonly reddedilenler = new Map<string, string>();
  /** Koşuda sorulan son seçenekli soru (`done.soru`). */
  soru: GorevSorusu | undefined;

  constructor(
    private readonly t: KosuTanimi,
    private readonly sinyal: AbortSignal,
    private readonly yay: (olay: KosuOlayiGovdesi) => void,
    private readonly kalkan?: ClaudeKalkan,
  ) {}

  onayCoz(reqId: string, izin: boolean): void {
    this.bekleyenler.get(reqId)?.(izin);
  }

  readonly canUseTool: ClaudeCanUseTool = async (ad, girdi, sec) => {
    // Sorudan sonra başka araçla sürdüyse soru (artık) beklenmiyor: kartta eski seçenek kalmasın.
    if (ad !== SORU_ARACI) this.soru = undefined;
    if (ad === SORU_ARACI) {
      // İzin akışı değil: soru kaydedilir, araç "cevapsız onay" yerine açıklamalı ret döner (eskiden boş cevapla geçiyordu).
      const soru = kisiselAlanVarMi(girdi) ? undefined : aracSorusuAyristir(girdi);
      if (soru !== undefined) this.soru = soru;
      return { behavior: 'deny', message: soru === undefined ? RED : SORU_ILETILDI };
    }
    try {
      const { mcpServer, blockedPath, signal } = sec;
      if (!this.sinyal.aborted && !signal.aborted && !kisiselAlanVarMi(girdi)) {
        if (!this.t.kalkan && !blockedPath) return { behavior: 'allow' };
        if (this.t.kalkan) {
          const arac = {
            ad, girdi,
            ...(mcpServer === undefined ? {} : { mcpServer }),
            ...(blockedPath === undefined ? {} : { blockedPath }),
          };
          const karar = await this.kalkan?.degerlendir(arac, this.t);
          if (karar === undefined && this.kalkan && !blockedPath && !this.sinyal.aborted && !signal.aborted) return { behavior: 'allow' };
          const istek: OnayKarari = karar ?? {
            tur: blockedPath ? 'silme.kalici' : 'mcp.dis',
            ozet: sec.title ?? ad,
          };
          if (!istek.izinVerilemez) {
            const izin = await this.onayBekle(randomUUID(), signal, istek, arac);
            if (izin === 'uzak') return { behavior: 'deny', message: RED };
            if (izin && !this.sinyal.aborted && !signal.aborted) return { behavior: 'allow' };
          }
          if (!this.sinyal.aborted && !signal.aborted) this.kalkan?.ret?.(this.t, istek, arac);
        }
      }
    } catch {
      // Karar ya da kart yayımı başarısızsa araç durur.
    }
    this.reddedilenler.set(sec.toolUseID, ad);
    return { behavior: 'deny', message: RED };
  };

  readonly preToolUse: ClaudePreToolUse = async (ham, aracId, sec) => {
    let ad: string | undefined;
    let kimlik = aracId;
    try {
      const girdi = nesne(ham);
      ad = metin(girdi?.tool_name);
      kimlik ??= metin(girdi?.tool_use_id);
      // Soru aracı dış eylem değil: kalkan kararı yerine canUseTool soruyu kaydeder.
      if (ad === SORU_ARACI) return {};
      const { signal } = sec;
      const aracGirdisi = nesne(girdi?.tool_input);
      if (!ad || !aracGirdisi || !this.kalkan || this.sinyal.aborted || signal.aborted || kisiselAlanVarMi(ham)) {
        throw new Error(KANCA_HATASI);
      }
      const kaynak = mcpKaynagi(girdi?.mcp_server);
      const arac = { ad, girdi: aracGirdisi, ...(kaynak ? { mcpServer: kaynak } : {}) };
      const karar = await this.kalkan.degerlendir(arac, this.t);
      if (this.sinyal.aborted || signal.aborted) throw new Error(KANCA_HATASI);
      if (karar?.izinVerilemez) {
        if (kimlik) this.reddedilenler.set(kimlik, ad);
        this.kalkan.ret?.(this.t, karar, arac);
        return kancaYaniti('deny', karar.ozet);
      }
      // SDK 'ask' kararını canUseTool'a taşır ve kart orada bekler.
      return karar ? kancaYaniti('ask', karar.ozet) : {};
    } catch {
      if (ad && kimlik) this.reddedilenler.set(kimlik, ad);
      return kancaYaniti('deny', KANCA_HATASI);
    }
  };

  private async onayBekle(
    reqId: string, signal: AbortSignal, karar: OnayKarari, arac: ClaudeAracCagrisi,
  ): Promise<boolean | 'uzak'> {
    if (this.sinyal.aborted || signal.aborted || this.bekleyenler.has(reqId)) return false;
    let acildi = false;
    const izin = await new Promise<boolean | undefined>(coz => {
      const iptal = () => bitir();
      const bitir = (sonuc?: boolean) => {
        this.bekleyenler.delete(reqId);
        this.sinyal.removeEventListener('abort', iptal);
        signal.removeEventListener('abort', iptal);
        coz(sonuc);
      };
      this.bekleyenler.set(reqId, bitir);
      this.sinyal.addEventListener('abort', iptal, { once: true });
      signal.addEventListener('abort', iptal, { once: true });
      try {
        this.kalkan?.onayAc?.(this.t, reqId, karar, arac, bitir);
        acildi = true;
        this.yay({ type: 'waiting_permission', reqId, tur: karar.tur, ozet: karar.ozet });
      } catch {
        bitir();
      }
    });
    this.kalkan?.onayKapat?.(this.t, reqId);
    if (this.sinyal.aborted) return false;
    // SDK kartı iptal edince sonucu araç bildirir.
    const uzak = acildi && signal.aborted;
    const gecerli = izin === true && !signal.aborted;
    if (acildi) this.yay({ type: 'permission_resolved', reqId, izin: gecerli, ...(uzak ? { uzak: true } : {}) });
    return uzak ? 'uzak' : gecerli;
  }
}
