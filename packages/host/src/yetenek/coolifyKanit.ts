// Claude için Coolify kanıtı (karar 3, 7): koşuya yalnız gömülü `coolify-ofis` MCP'si girer, kullanıcının global
// Coolify MCP'leri engellenir. Bu yüzden kanıt = gömülü paket komutu çözülüyor VE en az bir panel (proje biliniyorsa
// projeye bağlı panel). Global envanter tanımı ve eski envanter kaydı "hazır" yapmaz. Sırsız: yalnız bayraklar.
import type { OfisYaml, YetenekSaglayici } from '@ofis/contracts';
import { projeCoolifyPaneli } from '../ortamlar/coolify/mcpSunucu.js';
import type { ProbeKaydi } from './depo.js';
import { kanitBirlestir, type DurumBaglami, type ProbeDegerlendirmesi } from './durum.js';

export interface CoolifyKaniti {
  /** Gömülü MCP paketi (`coolifyMcpKomutu() !== null`). */
  paket: boolean;
  /** Genelde: `ortamlar.coolify[]` boş değil; proje kapsamında: projeye bağlı panel var. */
  panel: boolean;
}

export const kanitHazir = (k: CoolifyKaniti): boolean => k.paket && k.panel;

/** Bu (sağlayıcı, MCP yeteneği) gömülü kanıtla mı değerlendirilir. */
export const gomuluCoolifyMi = (s: YetenekSaglayici, mcpId: string): boolean => s === 'claude' && mcpId === 'coolify';

/**
 * `projeId` verilmemiş (ekran): genel kanıt. `null` (projesiz koşu): panel yok, çünkü panel yalnız projeyle
 * sabitlenir. Verilmişse projenin bağlı paneli aranır.
 */
export function claudeCoolifyKaniti(veri: OfisYaml | null, paket: boolean, projeId?: string | null): CoolifyKaniti {
  const panel = projeId === undefined
    ? (veri?.ortamlar?.coolify?.length ?? 0) > 0
    : projeId !== null && projeCoolifyPaneli(veri, projeId) !== undefined;
  return { paket, panel };
}

/**
 * Claude koşusu `coolify-ofis` alacak mı (adaptör `#kosuMcp` ve çözücüyle aynı kural)? Engel varsa gerekçe döner;
 * yoksa kapı "hazır" der ama koşu MCP'siz başlar. `anahtarVar` sırsız varlık denetimidir.
 */
export async function claudeCoolifyKosuEngeli(
  p: { erisim: string; claude?: { kapaliMcp?: readonly string[] | undefined; coolifyPanel?: string | undefined } | undefined },
  anahtarVar?: (panelId: string) => Promise<boolean>,
): Promise<string | undefined> {
  if (p.erisim !== 'tam') return 'Coolify MCP yalnız tam erişimli koşuya verilir';
  if (p.claude?.kapaliMcp?.some(ad => /^coolify/i.test(ad)) === true) return 'Çalışanın kapaliMcp listesi Coolify MCP\'yi kapatıyor';
  const panel = p.claude?.coolifyPanel;
  if (panel === undefined) return 'Projeye Coolify paneli bağlı değil';
  if (anahtarVar !== undefined && !(await anahtarVar(panel).catch(() => false))) {
    return `Coolify panel anahtarı eksik (${panel}); Bağlantılar'dan ekleyin`;
  }
  return undefined;
}

/** Kayıt gömülü kanıttan mı üretilmiş ve sonucu bugünkü kanıtla aynı mı (eski envanter kaydı sayılmaz). */
function gecerliKayit(k: ProbeKaydi, canli: CoolifyKaniti): boolean {
  return k.result['gomulu'] === true && (k.status === 'available') === kanitHazir(canli);
}

/**
 * Claude Coolify hücresi: geçersiz yoklama kaydı bayat sayılır (yeniden yokla), canlı kanıt yoksa kayıt ya da gözlem
 * ne derse desin "bağlantı gerekli". Hiç kanıt yoksa "test edilmedi" kalır; kapalı sağlayıcı gizlenmez.
 */
export function claudeCoolifyBirlestir(
  yoklama: ProbeKaydi | undefined, gozlem: ProbeKaydi | undefined, b: DurumBaglami, canli: CoolifyKaniti,
): ProbeDegerlendirmesi {
  const y = yoklama === undefined || gecerliKayit(yoklama, canli) ? yoklama : { ...yoklama, status: 'stale' as const };
  const d = kanitBirlestir(y, gozlem, b);
  if (kanitHazir(canli) || d.durum === 'kapali' || (yoklama === undefined && gozlem === undefined)) return d;
  return {
    durum: 'baglanti_gerekli', kanit: d.kanit, gozlemZamani: d.gozlemZamani, bayat: false,
    kaynak: d.kaynak ?? null, probeId: d.probeId ?? null,
  };
}
