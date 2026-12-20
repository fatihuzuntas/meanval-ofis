// Adaptör kaydı (plan §6.1): claude (Agent SDK), codex/agy (runtime.json mutlak yolları), demo.
// Kurulum hiçbir süreç başlatmaz ve SDK'yı yüklemez; SDK ilk Claude koşusunda tembel yüklenir.
import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { KosuTanimi, OfisYaml, SaglayiciId } from '@ofis/contracts';
import { AgyAdaptor } from '../adapters/agy/agyAdaptor.js';
import { ClaudeAdaptor } from '../adapters/claude/claudeAdaptor.js';
import { claudeCalisanAyari } from '../adapters/claude/profil.js';
import { claudeTarayiciAyari } from '../adapters/claude/tarayici.js';
import type { ClaudeQuery, ClaudeSorgu, ClaudeStdioMcp, FinansMcpCozucu } from '../adapters/claude/sdk.js';
import { CodexAdaptor } from '../adapters/codex/codexAdaptor.js';
import { DemoAdaptor } from '../adapters/demo/demoAdaptor.js';
import type { RuntimeBinleri } from '../adapters/ortak/saglayiciTipi.js';
import type { Adaptor } from '../adapters/ortak/sozlesme.js';
import { SAGLAYICILAR } from '../saglayicilar.js';

export { claudeCalisanAyari };
import type { AdaptorKancalari } from './m3.js';

/** Host'un sağlayıcı kaydı; orkestrasyon ve intake buradan alır. */
export interface AdaptorKaydi {
  al(id: SaglayiciId): Adaptor | null;
  idler(): SaglayiciId[];
}

/** runtime.json `binler` bölümü; yoksa/bozuksa null (codex/agy kayıtsız kalır). */
export async function runtimeOku(dosya: string): Promise<RuntimeBinleri | null> {
  try {
    const ham: unknown = JSON.parse(await readFile(dosya, 'utf8'));
    if (typeof ham !== 'object' || ham === null || !('binler' in ham)) return null;
    const binler = (ham as { binler: unknown }).binler;
    if (typeof binler !== 'object' || binler === null) return null;
    const temiz: Record<string, string | null> = {};
    for (const [ad, yol] of Object.entries(binler)) temiz[ad] = typeof yol === 'string' ? yol : null;
    return { binler: temiz };
  } catch {
    return null;
  }
}

/** Hesabın yapılandırma dizini (`home: varsayilan` → undefined, `~` açılır, göreli yol reddedilir). */
export function hesapDiziniCoz(veri: OfisYaml | null, hesapId: string): string | undefined {
  const home = veri?.hesaplar?.find((h) => h.id === hesapId)?.home;
  if (home === undefined || home === 'varsayilan') return undefined;
  const acik = home === '~' ? homedir() : home.startsWith('~/') ? join(homedir(), home.slice(2)) : home;
  return isAbsolute(acik) ? acik : undefined;
}

/**
 * Koşu başlarken hesap dizini (D6 adaptorler.ts:109): kuyrukta sabitlenen hesap YAML'dan kalkmışsa ya
 * da dizini artık yoksa koşu açık hatayla durur; asla sessizce varsayılan hesaba düşmez.
 */
export function kosuHesapDizini(veri: OfisYaml | null, hesapId: string): string | undefined {
  const hesap = veri?.hesaplar?.find((h) => h.id === hesapId);
  if (hesap === undefined) {
    // Yapılandırmada hiç hesap listesi yoksa tek (varsayılan) hesap vardır.
    if ((veri?.hesaplar?.length ?? 0) === 0) return undefined;
    throw new Error(`Hesap yapılandırmada yok: ${hesapId}`);
  }
  if (hesap.home === 'varsayilan') return undefined;
  const dizin = hesapDiziniCoz(veri, hesapId);
  if (dizin === undefined) throw new Error(`Hesap dizini mutlak değil: ${hesapId}`);
  if (statSync(dizin, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new Error(`Hesap dizini kullanılamıyor: ${hesapId}`);
  }
  return dizin;
}

/** SDK'yı ilk çağrıda yükleyen `query`; boş ofiste modül hiç yüklenmez. */
export function tembelSdkQuery(): ClaudeQuery {
  let yukleme: Promise<ClaudeQuery> | null = null;
  const yukle = (): Promise<ClaudeQuery> => (yukleme ??= import('@anthropic-ai/claude-agent-sdk').then((m) => {
    const q: ClaudeQuery = m.query;
    return q;
  }));
  return (girdi) => {
    let ic: ClaudeSorgu | null = null;
    let kapandi = false;
    const hazir = yukle().then((q) => (kapandi ? null : (ic = q(girdi))));
    let iterator: AsyncIterator<unknown> | null = null;
    // Control istekleri iç sorguya iletilir; yoksa yoklama CLI'yi hiç başlatmaz.
    const ilet = async <T>(sec: (s: ClaudeSorgu) => (() => Promise<T>) | undefined): Promise<T> => {
      const s = await hazir;
      const f = s === null ? undefined : sec(s);
      if (f === undefined) throw new Error('Claude sorgusu kapandı ya da bu isteği desteklemiyor.');
      return f();
    };
    return {
      initializationResult: () => ilet((s) => s.initializationResult?.bind(s)),
      supportedModels: () => ilet((s) => s.supportedModels?.bind(s)),
      interrupt: () => ilet((s) => s.interrupt?.bind(s)),
      getContextUsage: () => ilet((s) => s.getContextUsage?.bind(s)),
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: (sec) => ilet((s) => {
        const f = s.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
        return f === undefined ? undefined : () => f.call(s, sec);
      }),
      [Symbol.asyncIterator]: () => ({
        async next(): Promise<IteratorResult<unknown>> {
          const s = await hazir;
          if (s === null) return { done: true, value: undefined };
          iterator ??= s[Symbol.asyncIterator]();
          return iterator.next();
        },
        async return(): Promise<IteratorResult<unknown>> {
          await iterator?.return?.();
          return { done: true, value: undefined };
        },
      }),
      close() {
        kapandi = true;
        ic?.close();
      },
    };
  };
}

export interface AdaptorKurulumu {
  etkin: () => OfisYaml | null;
  runtime: RuntimeBinleri | null;
  kosularDizini: string;
  claudeQuery?: ClaudeQuery;
  /** M3: koşu kanca ortamı ve kalkan (baslat/m3.ts); verilmezse adaptörler kalkansız/kancasız kurulur. */
  kancalar?: AdaptorKancalari;
  /** M13 Codex tek-MCP (Blender) koşu profili (baslat/blenderProfili.ts). */
  codexMcpProfili?: (t: KosuTanimi) => readonly string[] | null;
  /** Proje bazlı Coolify MCP (ortamlar/coolify/mcpSunucu.ts) ve eski global ad engeli (eskiMcp.ts). */
  claudeMcp?: {
    sunucular?: (panelId: string, projeId: string) => Promise<Record<string, ClaudeStdioMcp> | null>;
    eskiAdlar?: (configDizini: string | undefined) => Promise<readonly string[]>;
  };
  /** Finans çalışanı (`mcpProfili: finans`) için koşu başına süreç içi SDK MCP (`ofis-finans`). */
  finansMcp?: FinansMcpCozucu;
}

function binVar(runtime: RuntimeBinleri | null, id: 'codex' | 'agy'): string | null {
  if (runtime === null) return null;
  try {
    return SAGLAYICILAR[id].bin(runtime);
  } catch {
    return null;
  }
}

export function adaptorKaydiKur(k: AdaptorKurulumu): AdaptorKaydi {
  const tablo = new Map<SaglayiciId, Adaptor>();
  const kc = k.kancalar;
  tablo.set('demo', new DemoAdaptor());
  tablo.set('claude', new ClaudeAdaptor({
    query: k.claudeQuery ?? tembelSdkQuery(),
    akisGirdisi: true,
    hesapDizini: (hesapId) => kosuHesapDizini(k.etkin(), hesapId),
    calisanAyari: (id) => claudeCalisanAyari(k.etkin(), id),
    tarayiciGuncel: (t) => claudeTarayiciAyari(k.etkin(), t.calisanId),
    ...(kc === undefined ? {} : {
      kosuOrtami: kc.kosuOrtami, kalkan: kc.claudeKalkan,
      tarayiciSonucu: kc.tarayiciSonucu, tarayiciGoruntu: kc.tarayiciGoruntu,
      uzaktanAcik: kc.uzaktanAcik, uzaktanOturum: kc.uzaktanOturum,
    }),
    ...(k.claudeMcp?.sunucular === undefined ? {} : { mcpSunuculari: k.claudeMcp.sunucular }),
    ...(k.claudeMcp?.eskiAdlar === undefined ? {} : { eskiMcpAdlari: k.claudeMcp.eskiAdlar }),
    ...(k.finansMcp === undefined ? {} : { finansMcp: k.finansMcp }),
  }));
  const codex = binVar(k.runtime, 'codex');
  if (codex !== null) {
    tablo.set('codex', new CodexAdaptor({
      bin: codex, kosularDizini: k.kosularDizini, hesapHome: (hesapId) => kosuHesapDizini(k.etkin(), hesapId),
      ...(kc === undefined ? {} : { kosuOrtami: kc.kosuOrtami }),
      ...(k.codexMcpProfili === undefined ? {} : { mcpProfili: k.codexMcpProfili }),
    }));
  }
  if (k.runtime !== null && binVar(k.runtime, 'agy') !== null) {
    tablo.set('agy', new AgyAdaptor({
      runtime: k.runtime, kosularDizini: k.kosularDizini,
      ...(kc === undefined ? {} : { kosuOrtami: kc.kosuOrtami, askKurallari: kc.agyAskKurallari, komutReddi: kc.agyKomutReddi }),
    }));
  }
  return {
    al: (id) => tablo.get(id) ?? null,
    idler: () => [...tablo.keys()],
  };
}
