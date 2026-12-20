// Bekleme nedeni (öneri 6): kuyrukta ya da limitte bekleyen koşunun nedeni zamanlayıcının SON kararından okunur
// (`pompala` → kuyrukKarari, `limitDenetle` → limit/kota kapısı). Okuma yan etkisizdir: kota yoklaması, hesap
// değişimi ya da pompalama başlatmaz. Kayıt modunda hesap, olaylar ve `calisan.liste` ile aynı takma ad deposundan
// (`KayitModu.sozlukDisiAd('hesap', …)` → `hesap-N`) gelir; iş dışı engel görevin kimliği çıkmaz.
import type { BeklemeTuru, GorevBeklemesi, OfisYaml } from '@ofis/contracts';
import type { GorevDeposu } from './depo.js';
import { claudeEsikleri, type HesapKotasi } from './kota.js';
import type { BeklemeKarari, KuyrukKarari } from './kuyruk.js';

/** Limitte bekleyen koşu: hesap limiti ya da otomatik devamı tutan Claude kota kapısı (§9.3). */
export type LimitBeklemeTuru = 'limitli' | 'ofisDur' | 'gunlukTavan';

/** Kota kapısı kapalıyken hangi eşik: haftalık ofisDur üstündeyse o, değilse günlük tavan. */
export function kotaKapisiTuru(haftalik: number | null, veri: OfisYaml | null): 'ofisDur' | 'gunlukTavan' {
  return haftalik !== null && haftalik >= claudeEsikleri(veri).ofisDur ? 'ofisDur' : 'gunlukTavan';
}

/** Zamanlayıcının son kararları; her pompalama/limit denetimi kendi kısmını baştan yazar. */
export class BeklemeDefteri {
  #kuyruk = new Map<string, BeklemeKarari>();
  #limit: ReadonlyMap<string, LimitBeklemeTuru> = new Map();

  kuyrukKaydet(karar: KuyrukKarari): void {
    this.#kuyruk = new Map(karar.bekleyenler.map((b) => [b.runId, b]));
  }

  limitKaydet(kararlar: ReadonlyMap<string, LimitBeklemeTuru>): void {
    this.#limit = kararlar;
  }

  kuyruktaki(runId: string): BeklemeKarari | undefined {
    return this.#kuyruk.get(runId);
  }

  limitteki(runId: string): LimitBeklemeTuru | undefined {
    return this.#limit.get(runId);
  }
}

export interface BeklemeKaynagi {
  readonly depo: GorevDeposu;
  readonly kota: HesapKotasi;
  readonly bekleme: BeklemeDefteri;
  kuyrukSirasi(runId: string): number | null;
}

/** Kayıt modunda hesap kimliğinin takma adı (host'un kayıt modu deposu); null: kayıt modu kapalı. */
export type HesapTakmaAdi = (hesapId: string) => string;

/** Eski kayıttaki kesirli limit bitişi kartı şemadan düşürmesin (`Zaman` tam sayı). */
function tamZaman(t: number | null): number | null {
  return t === null ? null : Math.ceil(t);
}

function engelGorevi(k: BeklemeKaynagi, engelRunId: string | null, kayitModu: boolean): string | null {
  if (engelRunId === null) return null;
  if (kayitModu && k.depo.kosuHassasiyeti(engelRunId) !== 'is') return null;
  return k.depo.kosuGorevi(engelRunId)?.gorevId ?? null;
}

/**
 * Koşunun bekleme görünümü; koşu kuyrukta/limitte değilse null. Tür zamanlayıcı kararıdır; karar yoksa
 * (motor henüz pompalamadı) tür null döner, ekran kendi kuralını uydurmaz.
 */
export function beklemeOku(k: BeklemeKaynagi, runId: string, takma: HesapTakmaAdi | null): GorevBeklemesi | null {
  const kayitModu = takma !== null;
  const kosu = k.depo.kosu(runId);
  if (kosu === undefined || (kosu.status !== 'kuyrukta' && kosu.status !== 'limit_bekliyor')) return null;
  let tur: BeklemeTuru | null = null;
  let engelRunId: string | null = null;
  let sinir: number | null = null;
  if (kosu.status === 'kuyrukta') {
    const karar = k.bekleme.kuyruktaki(runId);
    if (karar !== undefined) ({ tur, engelRunId, sinir } = karar);
  } else {
    tur = k.bekleme.limitteki(runId) ?? null;
  }
  return {
    runId, tur, sira: kosu.status === 'kuyrukta' ? k.kuyrukSirasi(runId) : null,
    saglayici: kosu.provider.slice(0, 20),
    hesap: takma === null ? kosu.account_id.slice(0, 80) : takma(kosu.account_id), hesapGizli: kayitModu,
    limitBitis: tur === 'limitli' ? tamZaman(k.kota.limitBitisi(kosu.account_id)) : null,
    engelGorevId: engelGorevi(k, engelRunId, kayitModu), sinir,
  };
}
