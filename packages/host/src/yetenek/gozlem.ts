// Gerçek koşu gözlemi: başarıyla biten `tool_use` olayının araç adı → yetenek için `denendi` kanıtı.
// Yalnız Ofis'in kendi koşularındaki olaylar okunur; süreç başlatılmaz, prompt gönderilmez.
// Sağlayıcı/yetenek/gün/sürüm başına en çok bir kayıt yazılır (DB'deki son gözlem de sayılır).
// Kayıt bilinen sağlayıcı sürümünü taşır: CLI sürümü değişince gözlem kanıtı da bayatlar (durum.ts).
import { YETENEK_SAGLAYICILARI, type KayitliOlay, type YetenekSaglayici } from '@ofis/contracts';
import type { IcDinleyiciKaynagi } from '../olayYazici.js';
import { COOLIFY_MCP_ADI } from '../ortamlar/coolify/mcpSunucu.js';
import { gomuluCoolifyMi } from './coolifyKanit.js';
import type { ProbeKaydi, YetenekDeposu } from './depo.js';
import { gozlemProfili } from './durum.js';
import { MCP_KATALOGU, YETENEK_KATALOGU } from './katalog.js';
import { VARSAYILAN_HESAP_REFI } from './probe.js';

const GUN_MS = 24 * 60 * 60 * 1000;

/** Sağlayıcıya özgü yerleşik araç adı → katalog satırı. */
const ARACLAR: Readonly<Record<YetenekSaglayici, readonly (readonly [RegExp, string])[]>> = {
  agy: [
    [/^generate_image$/, 'resim_uret'],
    [/^search_web$/, 'web_arama'],
    [/^read_url_content$/, 'url_oku'],
    [/^browser_|_browser_url$|^browser_subagent$/, 'tarayici'],
  ],
  claude: [
    [/^WebSearch$/, 'web_arama'],
    [/^WebFetch$/, 'url_oku'],
    [/^mcp__claude-in-chrome__/, 'tarayici'],
    [/^mcp__computer-use__/, 'masaustu'],
  ],
  codex: [
    [/^web_search$/, 'web_arama'],
    [/^(?:image_gen|image_generation|generate_image)$/, 'resim_uret'],
  ],
};

const satirVar = (id: string, s: YetenekSaglayici): boolean =>
  YETENEK_KATALOGU.some((k) => k.id === id && k.gereksinim[s]?.tur === 'ozellik');

/**
 * MCP aracı (`mcp__<sunucu>__<araç>` ya da agy `mcp_...`) → MCP katalog kimliği. Claude Coolify yalnız gömülü
 * `coolify-ofis` sunucusundan sayılır (global Coolify MCP'leri koşuda engelli).
 */
function mcpYetenegi(s: YetenekSaglayici, ad: string): string | null {
  const es = /^mcp__?(.+)$/.exec(ad);
  if (es?.[1] === undefined) return null;
  const sunucu = es[1].split('__')[0] ?? es[1];
  const eslesir = (id: string, desen: RegExp): boolean => (gomuluCoolifyMi(s, id) ? sunucu === COOLIFY_MCP_ADI : desen.test(sunucu));
  return MCP_KATALOGU.find((m) => m.saglayicilar.includes(s) && eslesir(m.id, m.desen))?.id ?? null;
}

/** Araç adından yetenek kimliği; eşlenmeyen araç için null (kanıt yazılmaz). */
export function aractanYetenek(s: YetenekSaglayici, ad: string): string | null {
  for (const [desen, id] of ARACLAR[s]) if (desen.test(ad) && satirVar(id, s)) return id;
  return mcpYetenegi(s, ad);
}

const saglayiciMi = (p: string): p is YetenekSaglayici => (YETENEK_SAGLAYICILARI as readonly string[]).includes(p);
const gun = (t: number): number => Math.floor(t / GUN_MS);

export interface KosuGozlemSecenekleri {
  depo: YetenekDeposu;
  saat?: () => number;
  hesapRefi?: string;
  /** Sağlayıcının bilinen güncel sürümü (servis ile aynı kaynak). */
  surumler?: () => Partial<Record<YetenekSaglayici, string | null>>;
}

export class KosuGozlemcisi {
  readonly #depo: YetenekDeposu;
  readonly #saat: () => number;
  readonly #hesap: string;
  readonly #surumler: () => Partial<Record<YetenekSaglayici, string | null>>;
  /** `sağlayıcı|yetenek|gün|sürüm` — aynı gün DB'ye tekrar bakılmaz. */
  readonly #yazilan = new Set<string>();

  constructor(o: KosuGozlemSecenekleri) {
    this.#depo = o.depo;
    this.#saat = o.saat ?? Date.now;
    this.#hesap = o.hesapRefi ?? VARSAYILAN_HESAP_REFI;
    this.#surumler = o.surumler ?? (() => ({}));
  }

  /** Tek olayı işler; yeni `denendi` kaydı yazıldıysa onu döner. */
  isle(olay: KayitliOlay): ProbeKaydi | null {
    if (olay.type !== 'tool_use' || olay.phase !== 'end' || olay.ok !== true || !saglayiciMi(olay.provider)) return null;
    const s = olay.provider;
    const id = aractanYetenek(s, olay.ad);
    if (id === null) return null;
    const simdi = this.#saat();
    const surum = this.#surumler()[s] ?? null;
    const anahtar = `${s}|${id}|${gun(simdi)}|${surum ?? ''}`;
    if (this.#yazilan.has(anahtar)) return null;
    this.#yazilan.add(anahtar);
    const onceki = this.#depo.sonKanit(id, s, this.#hesap).gozlem;
    if (onceki !== undefined && gun(onceki.observedAt) === gun(simdi) && onceki.providerVersion === surum) return null;
    return this.#depo.ekle({
      capabilityId: id, provider: s, accountRef: this.#hesap, model: null, transport: 'cli', providerVersion: surum,
      profileHash: gozlemProfili(s), status: 'available', evidenceLevel: 'denendi', evidenceRef: `kosu/${s}/${id}`,
      observedAt: simdi, result: { kaynak: 'kosu', arac: olay.ad },
    });
  }

  /** Canlı olayları iç dinleyiciyle izler (IPC abonesi sayılmaz, geçmiş oynatılmaz); çıkış işlevi döner. */
  baslat(kaynak: IcDinleyiciKaynagi): () => void {
    return kaynak.dinle((olay) => {
      try {
        this.isle(olay);
      } catch {
        // Gözlem yan iştir: DB hatası koşu akışını bozmaz.
      }
    });
  }
}
