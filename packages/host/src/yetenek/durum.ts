// Probe kaydından görünür durum türetme. KURAL: probe kaydı yoksa "hazır" yoktur (kabul 17).
import type { KanitDuzeyi, YetenekDurumu, YetenekHucresi, YetenekKaynagi, YetenekSaglayici } from '@ofis/contracts';
import type { ProbeKaydi } from './depo.js';

export const ESKI_SURE_MS = 48 * 60 * 60 * 1000;

export interface GuncelProfil {
  /** null: MCP profili bilinmiyor (yalnız sürüm denetlenir). */
  profileHash: string | null;
  surum: string | null;
}

export interface DurumBaglami {
  simdi: number;
  /** MCP probe'ları için anlık profil kimliği (yapılandırma değişince eski probe bayatlar). */
  guncelProfil: Partial<Record<YetenekSaglayici, GuncelProfil>>;
  kapali: ReadonlySet<YetenekSaglayici>;
  eskiMs?: number;
}

export interface ProbeDegerlendirmesi {
  durum: YetenekDurumu;
  kanit: KanitDuzeyi | null;
  gozlemZamani: number | null;
  /** Bayat probe: gerekçe metni için. */
  bayat: boolean;
  /** Bayatlığın nedeni: gözlemin bayat yoklamayı geçip geçemeyeceği buna bağlı (kanitBirlestir). */
  bayatNeden?: BayatNeden;
  kaynak?: YetenekKaynagi | null;
  /** Değerlendirmeyi belirleyen probe kaydı (kapı bu kimliği koşu profiline yazar). */
  probeId?: string | null;
}

export type BayatNeden = 'durum' | 'profil' | 'surum' | 'zaman';

const YOK: ProbeDegerlendirmesi = { durum: 'bilinmiyor', kanit: null, gozlemZamani: null, bayat: false, kaynak: null };
const KAYNAKLAR: readonly YetenekKaynagi[] = ['cli', 'kosu', 'elle', 'belge', 'zaman_asimi'];

/** Koşu gözlemi kaydı (gozlem.ts): profil `kosu:<sağlayıcı>`. Koşuya özgü `kosu:<özet>` kayıtları sayılmaz. */
export const gozlemProfili = (s: YetenekSaglayici): string => `kosu:${s}`;
export const gozlemMi = (p: ProbeKaydi): boolean => p.profileHash === gozlemProfili(p.provider);

/** Sürüm karşılaştırması çekirdek sürümle (`1.2.3`): farklı ayrıştırıcıların ek biçimi bayatlatmaz. */
function surumCekirdegi(v: string): string {
  return /\d+\.\d+(?:\.\d+)?/.exec(v)?.[0] ?? v;
}

/** Probe sonucundaki kaynak; eski kayıtlarda yoksa CLI/yapılandırma yoklaması sayılır. */
export function probeKaynagi(p: ProbeKaydi): YetenekKaynagi {
  const k = p.result['kaynak'];
  return KAYNAKLAR.find((x) => x === k) ?? 'cli';
}

/** Tek probe kaydını görünür duruma çevirir. */
export function probeDegerlendir(p: ProbeKaydi | undefined, b: DurumBaglami): ProbeDegerlendirmesi {
  if (p === undefined) return YOK;
  const taban = { kanit: p.evidenceLevel, gozlemZamani: p.observedAt, kaynak: probeKaynagi(p), probeId: p.id };
  if (b.kapali.has(p.provider)) return { ...taban, durum: 'kapali', bayat: false };
  const guncel = b.guncelProfil[p.provider];
  const profilDegisti = p.profileHash.startsWith('mcp:') && guncel !== undefined && guncel.profileHash !== null &&
    guncel.profileHash !== p.profileHash;
  const surumDegisti = guncel !== undefined && p.providerVersion !== null && guncel.surum !== null &&
    surumCekirdegi(guncel.surum) !== surumCekirdegi(p.providerVersion);
  // Gerçek iş sonucuyla denenmiş kanıt yalnız profil/sürüm değişince bayatlar; belge kanıtı zamanla da.
  const zamanAsildi = p.evidenceLevel !== 'denendi' && b.simdi - p.observedAt > (b.eskiMs ?? ESKI_SURE_MS);
  const bayatNeden: BayatNeden | null = p.status === 'stale' ? 'durum' : profilDegisti ? 'profil'
    : surumDegisti ? 'surum' : zamanAsildi ? 'zaman' : null;
  if (bayatNeden !== null) return { ...taban, durum: 'bilinmiyor', bayat: true, bayatNeden };
  switch (p.status) {
    // 'tahmin' düzeyi hiçbir koşulda hazır yapmaz (plan §23.1).
    case 'available': return { ...taban, durum: p.evidenceLevel === 'tahmin' ? 'bilinmiyor' : 'hazir', bayat: false };
    case 'missing':
    case 'blocked': return { ...taban, durum: 'baglanti_gerekli', bayat: false };
    default: return { ...taban, durum: 'bilinmiyor', bayat: false };
  }
}

/**
 * Yoklama + koşu gözlemi tek değer (ekran ve kapı aynısını kullanır). Gözlem yalnız yükseltir: yoklama
 * "hazır" ise kanıtı `denendi` olur; yoklama yok, belirsiz ya da yalnız zamanla eskimişse gözlem geçer.
 * Sürüm/durum bayatlığında gözlem yalnız yoklamadan yeniyse geçer; MCP profili değiştiyse (sunucu kaldırılmış
 * olabilir, gözlem profil taşımaz) geçmez. "Bağlantı gerekli" ve "kapalı" gizlenmez; sürümü eskiyen gözlem yükseltmez.
 */
export function kanitBirlestir(
  yoklama: ProbeKaydi | undefined, gozlem: ProbeKaydi | undefined, b: DurumBaglami,
): ProbeDegerlendirmesi {
  const y = probeDegerlendir(yoklama, b);
  if (gozlem === undefined) return y;
  const g = probeDegerlendir(gozlem, b);
  if (yoklama === undefined) return g;
  if (g.durum !== 'hazir') return y;
  if (y.durum === 'hazir') return { ...y, kanit: 'denendi', kaynak: 'kosu' };
  if (y.durum !== 'bilinmiyor' || y.bayatNeden === 'profil') return y;
  if (!y.bayat || y.bayatNeden === 'zaman' || gozlem.observedAt >= yoklama.observedAt) return g;
  return y;
}

/** Birden çok probe (anyOf): biri hazırsa hazır; hepsi bağlantı gerekliyse bağlantı gerekli; yoksa bilinmiyor. */
export function birlestir(liste: readonly ProbeDegerlendirmesi[]): ProbeDegerlendirmesi {
  const hazir = liste.find((x) => x.durum === 'hazir');
  if (hazir) return hazir;
  const kapali = liste.find((x) => x.durum === 'kapali');
  if (kapali) return kapali;
  if (liste.length > 0 && liste.every((x) => x.durum === 'baglanti_gerekli')) return liste[0] ?? YOK;
  return liste.find((x) => x.durum === 'bilinmiyor' && x.gozlemZamani !== null) ?? YOK;
}

const GEREKCE: Record<YetenekDurumu, string> = {
  hazir: 'Yoklama kaydı var: araç bu profilde görünüyor.',
  baglanti_gerekli: 'Yoklamada bağlantı bulunamadı ya da profil engelliyor; kurulum gerekli.',
  bilinmiyor: 'Test edilmedi: bu profil için kanıt yok ya da kayıt eskidi.',
  kapali: 'Sağlayıcı ya da hesap kapalı.',
  desteklenmiyor: 'Bu sağlayıcıda yerleşik destek yok.',
};
const BAYAT_GEREKCE = 'Profil ya da sürüm değişti; eski yoklama geçersiz, yeniden yokla.';
const ESKI_GEREKCE = 'Test edilmedi: son yoklama 48 saatten eski; yeniden yokla.';
const KOSU_GEREKCE = 'Ofis koşusunda bu araç başarıyla kullanıldı.';
const BELIRSIZ_GEREKCE = 'Test edilmedi: araç görüldü ama çalıştığı kanıtlanmadı.';

const ZAMAN_ASIMI_GEREKCE = 'Test edilmedi: yoklama süre sınırını aştı; yeniden yokla.';

export function gerekceMetni(d: ProbeDegerlendirmesi): string {
  if (d.durum === 'bilinmiyor' && d.kaynak === 'zaman_asimi' && !d.bayat) return ZAMAN_ASIMI_GEREKCE;
  if (d.bayat) return d.bayatNeden === 'zaman' ? ESKI_GEREKCE : BAYAT_GEREKCE;
  if (d.durum === 'hazir' && d.kanit === 'denendi' && d.kaynak === 'kosu') return KOSU_GEREKCE;
  if (d.durum === 'bilinmiyor' && d.gozlemZamani !== null) return BELIRSIZ_GEREKCE;
  return GEREKCE[d.durum];
}

export function hucreOlustur(
  saglayici: YetenekSaglayici,
  d: ProbeDegerlendirmesi,
  tohumKanit: KanitDuzeyi | null,
): YetenekHucresi {
  return {
    saglayici, durum: d.durum, kanit: d.kanit, tohumKanit, gozlemZamani: d.gozlemZamani, kaynak: d.kaynak ?? null,
    gerekce: gerekceMetni(d),
  };
}

export function desteksizHucre(saglayici: YetenekSaglayici): YetenekHucresi {
  return {
    saglayici, durum: 'desteklenmiyor', kanit: null, tohumKanit: null, gozlemZamani: null, kaynak: null,
    gerekce: GEREKCE.desteklenmiyor,
  };
}
