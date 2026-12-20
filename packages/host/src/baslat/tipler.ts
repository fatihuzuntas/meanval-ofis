// Servis kompozisyonu ortak tipleri (plan §3.2): test dikişleri ve ters sıralı durdurma yığını.
import type { ClaudeQuery } from '../adapters/claude/sdk.js';
import type { DnsCozucu } from '../ag/kesifDns.js';
import type { KesifTasiyici } from '../ag/kesifKapisi.js';
import type { WhoisTasiyici } from '../ag/whoisKapisi.js';
import type { WsFabrikasi } from '../ag/wsSarmal.js';
import type { RuntimeBinleri } from '../adapters/ortak/saglayiciTipi.js';
import type { SirYazici } from '../baglanti/sirYazici.js';
import type { GhCalistirici } from '../github/ghIstemci.js';
import type { GoogleSirDeposu } from '../google/sirDeposu.js';
import type { AnahtarSaglayici } from '../kisisel/anahtar.js';
import type { EventKitCalistirici } from '../kisisel/takvim/eventkit.js';
import type { HamKaynakOlcumu } from '../kaynak/olcum.js';
import type { ShowcaseAnahtarSaglayici } from '../showcase/anahtar.js';

/**
 * Üretimde boş bırakılır; testler sahte ağ/CLI/SDK/Keychain verir. Hiçbiri sağlayıcı OAuth
 * token'ı taşımaz: sırlar yalnız ofis Keychain öğelerinden (ofis.* / ofis.dev.*) okunur.
 */
export interface ServisDikisleri {
  /** Tek ağ çıkışının taşıyıcısı (FetchSarmal `fetchFn`). */
  fetchFn?: typeof globalThis.fetch;
  /** Ad çözümü (FetchSarmal `cozumleFn`). */
  cozumleFn?: (hostAdi: string) => Promise<readonly string[]>;
  /** Claude Agent SDK `query` yerine (verilmezse SDK yalnız gerektiğinde yüklenir). */
  claudeQuery?: ClaudeQuery;
  /** runtime.json yerine mutlak ikili yolları. */
  runtime?: RuntimeBinleri | null;
  /** gh çalıştırıcısı (envanter). */
  ghCalistirici?: GhCalistirici;
  /** Showcase okuma/yazma token'ları (Keychain yerine). */
  showcaseAnahtarlari?: ShowcaseAnahtarSaglayici;
  /** Genel ofis sırrı okuyucu (Telegram bot/sohbet; Keychain yerine). */
  sirOku?: (ad: string) => string | null | Promise<string | null>;
  /** Bağlantılar ekranı sır yazıcısı (Keychain yerine). */
  sirYazici?: SirYazici;
  /** Kişisel kasa anahtarı (Keychain yerine). */
  kasaAnahtari?: AnahtarSaglayici;
  /** Google sır deposu (Keychain yerine; MK1). */
  googleSirlar?: GoogleSirDeposu;
  /** EventKit yardımcısı (ofis-mac yerine; MK1). */
  eventKit?: EventKitCalistirici;
  /** Saat (zamanlayıcılar, finans, outbox). */
  saat?: () => number;
  /** Boşta kapanma (plan §3.2 madde 5): süre ve denetim aralığı. */
  bosta?: { sureMs?: number; aralikMs?: number };
  /** Yaşam döngüsü ilk taramasının gecikmesi (varsayılan 5 dk; açılışta yerel git bile çalışmaz). */
  yasamIlkTaramaMs?: number;
  /** Kapanışta süren finans/envanter işinin beklenme süresi; dolunca iptal (varsayılan 25 sn). */
  kapanisBeklemeMs?: number;
  /** Açılış/kapanış satırları (varsayılan stderr). */
  log?: (satir: string) => void;
  /** Telegram askı anahtarı (varsayılan `TELEGRAM_ACIK`); testler açık yolu böyle dener. */
  telegramAcik?: boolean;
  /** İlaç askı anahtarı (varsayılan `ILAC_ACIK`); testler ilaç yolunu böyle açar. */
  ilacAcik?: boolean;
  /** Meanval Cep köprüsü: röle WS taşıyıcısı (testte bellek içi sahte röle). */
  mobil?: { wsFabrikasi?: WsFabrikasi };
  /** Keşif: sahte RDAP/whois taşıyıcısı, ad çözümü, DNS, ilk tarama gecikmesi (varsayılan 2 dk), aralık beklemesi. */
  kesif?: {
    tasiyici?: KesifTasiyici;
    whoisTasiyici?: WhoisTasiyici;
    cozumle?: (ad: string) => Promise<readonly string[]>;
    dns?: DnsCozucu;
    ilkTaramaMs?: number;
    bekle?: (ms: number) => Promise<void>;
  };
  /** TCMB kur bülteni: sahte taşıyıcı ve ad çözümü; `kapali` ağı tümden kapatır (yalnız önbellek). */
  kur?: {
    tasiyici?: KesifTasiyici;
    cozumle?: (ad: string) => Promise<readonly string[]>;
    kapali?: boolean;
  };
  /** Kaynak izleyici: testte sahte ölçüm ve aralık. */
  kaynak?: {
    olc?: () => Promise<HamKaynakOlcumu>;
    aralikMs?: number;
  };
}

/** Durdurma işlerini kayıt sırasının tersiyle, birbirini kesmeden çalıştırır. */
export class DurdurmaYigini {
  readonly #isler: { ad: string; is: () => void | Promise<void> }[] = [];
  #suren: string | null = null;

  constructor(private readonly log: (satir: string) => void) {}

  /** Kapanışta şu an beklenen servisin adı (üst süre dolunca loglanır). */
  get suren(): string | null {
    return this.#suren;
  }

  ekle(ad: string, is: () => void | Promise<void>): void {
    this.#isler.push({ ad, is });
  }

  async hepsiniDurdur(): Promise<void> {
    while (this.#isler.length > 0) {
      const sonraki = this.#isler.pop();
      if (sonraki === undefined) break;
      this.#suren = sonraki.ad;
      try {
        await sonraki.is();
      } catch {
        this.log(`servis durdurulamadı: ${sonraki.ad}`);
      }
    }
    this.#suren = null;
  }
}

export function varsayilanLog(satir: string): void {
  console.error(`[host] ${satir}`);
}
