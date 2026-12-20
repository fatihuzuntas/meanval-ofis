// Hesap kartındaki kota paneli için saf mantık: etiket, ton, gruplama, göreli sıfırlanma, kredi metinleri.
import type { HesapGorunumu, KotaPenceresi, KrediDurumu, SimdiKotasi } from '@ofis/contracts';
import { saklanmisKotaGorunumu } from '../../ortak/kota.js';
import type { HesapSaglayicisi } from '../../ortak/SaglayiciLogosu.js';
import type { Ton } from '../../tasarim/ton.js';

const DK = 60_000;
const SA = 60 * DK;
const GUN = 24 * SA;

export const UYARI_ESIGI = 0.6;
export const HATA_ESIGI = 0.85;

export interface PencereSatiri {
  ad: string;
  etiket: string;
  grup: string | null;
  /** 0..100 tam yüzde; null = bilinmiyor. */
  yuzde: number | null;
  sifirlanma: number | null;
  durum: KotaPenceresi['durum'];
  ton: Ton;
  /** allowed_warning: uyarı simgesi. */
  uyariSimgesi: boolean;
  /** Ana pencere (5 saat / haftalık / süre adlı); grup ve bilinmeyen adlar ana değil. */
  ana: boolean;
  /** Sıralama anahtarı: küçük önce. */
  sira: number;
}

/** Yeşil <%60, amber %60–85, kırmızı >%85 ya da rejected; bilinmeyen null. */
export function kotaTonu(kullanim: number | null, durum: KotaPenceresi['durum']): Ton {
  if (durum === 'rejected') return 'hata';
  if (kullanim === null) return 'bilinmiyor';
  if (kullanim > HATA_ESIGI) return 'hata';
  if (kullanim >= UYARI_ESIGI || durum === 'allowed_warning') return 'uyari';
  return 'iyi';
}

function sureEtiketi(dk: number): string {
  if (dk % 1440 === 0) return `${dk / 1440} gün`;
  if (dk % 60 === 0) return `${dk / 60} saat`;
  return `${dk} dk`;
}

const MODEL = /^seven_day_model:(.+)$/;
const AILE = /^seven_day_(opus|sonnet)$/;
const SURE = /^pencere_(\d+)dk$/;

function buyuk(s: string): string {
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
}

/** Pencere kimliğinden temel ad, örtük grup, ana mı ve sıra. */
function adCoz(ad: string): { taban: string; grup: string | null; ana: boolean; sira: number } {
  const model = MODEL.exec(ad);
  if (model?.[1] !== undefined) return { taban: 'Haftalık', grup: model[1], ana: false, sira: 20 };
  const aile = AILE.exec(ad);
  if (aile?.[1] !== undefined) return { taban: 'Haftalık', grup: buyuk(aile[1]), ana: false, sira: 20 };
  if (ad === 'five_hour') return { taban: '5 saat', grup: null, ana: true, sira: 0 };
  if (ad === 'seven_day') return { taban: 'Haftalık', grup: null, ana: true, sira: 1 };
  const sure = SURE.exec(ad);
  if (sure?.[1] !== undefined) {
    const dk = Number(sure[1]);
    const taban = dk === 300 ? '5 saat' : dk === 10_080 ? 'Haftalık' : sureEtiketi(dk);
    return { taban, grup: null, ana: true, sira: 2 + Math.min(dk, 1_000_000) / 1_000_000 };
  }
  return { taban: ad, grup: null, ana: false, sira: 30 };
}

/** Panel etiketi: `5 saat`, `Haftalık`, `Haftalık · <grup>`. */
export function pencereAdi(ad: string, grup?: string | null): string {
  const c = adCoz(ad);
  const g = grup ?? c.grup;
  return g === null ? c.taban : `${c.taban} · ${g}`;
}

export function pencereSatiri(p: KotaPenceresi): PencereSatiri {
  const c = adCoz(p.ad);
  const grup = p.grup ?? c.grup;
  const ton = kotaTonu(p.kullanim, p.durum);
  return {
    ad: p.ad, etiket: pencereAdi(p.ad, p.grup), grup, yuzde: p.kullanim === null ? null : Math.round(p.kullanim * 100),
    sifirlanma: p.sifirlanma, durum: p.durum, ton, uyariSimgesi: p.durum === 'allowed_warning',
    ana: c.ana && grup === null, sira: grup === null ? c.sira : c.sira + 20,
  };
}

export interface PencereGrubu { grup: string; satirlar: PencereSatiri[] }
export interface KotaDuzeni {
  /** Grup dışı ana pencereler (5 saat, haftalık). */
  ana: PencereSatiri[];
  /** Grup dışı ama ana olmayan (bilinmeyen adlı) pencereler. */
  diger: PencereSatiri[];
  gruplar: PencereGrubu[];
  /** Kompakt görünümde gösterilecekler; yoksa her grubun en dolusu. */
  kompakt: PencereSatiri[];
  toplam: number;
}

function enDolu(s: readonly PencereSatiri[]): PencereSatiri | undefined {
  return [...s].sort((a, b) => (b.yuzde ?? -1) - (a.yuzde ?? -1))[0];
}

export function kotaDuzeni(pencereler: readonly KotaPenceresi[]): KotaDuzeni {
  const satirlar = pencereler.map(pencereSatiri).sort((a, b) => a.sira - b.sira);
  const ana = satirlar.filter((s) => s.ana);
  const diger = satirlar.filter((s) => !s.ana && s.grup === null);
  const gruplar: PencereGrubu[] = [];
  for (const s of satirlar) {
    if (s.grup === null) continue;
    const var_ = gruplar.find((g) => g.grup === s.grup);
    if (var_ === undefined) gruplar.push({ grup: s.grup, satirlar: [s] });
    else var_.satirlar.push(s);
  }
  const kompakt = ana.length > 0 ? ana
    : [...diger.slice(0, 2), ...gruplar.map((g) => enDolu(g.satirlar)).filter((s): s is PencereSatiri => s !== undefined)];
  return { ana, diger, gruplar, kompakt, toplam: satirlar.length };
}

/** "2 sa 14 dk sonra sıfırlanır"; geçmişse açık bir uyarı metni. */
export function sifirlanmaMetni(ms: number | null, simdi: number): string {
  if (ms === null) return 'Sıfırlanma bilinmiyor';
  const fark = ms - simdi;
  if (fark <= 0) return 'Sıfırlanma zamanı geçti';
  if (fark < DK) return '1 dk içinde sıfırlanır';
  const gun = Math.floor(fark / GUN);
  const sa = Math.floor((fark % GUN) / SA);
  const dk = Math.floor((fark % SA) / DK);
  const parcalar = gun > 0 ? [`${gun} gün`, sa > 0 ? `${sa} sa` : ''] : sa > 0 ? [`${sa} sa`, dk > 0 ? `${dk} dk` : ''] : [`${dk} dk`];
  return `${parcalar.filter((x) => x !== '').join(' ')} sonra sıfırlanır`;
}

export const DURUM_METNI: Readonly<Record<NonNullable<KotaPenceresi['durum']>, string>> = {
  allowed: 'Serbest',
  allowed_warning: 'Uyarı: limite yaklaşıyor',
  rejected: 'Limit doldu',
};

export function durumMetni(d: KotaPenceresi['durum']): string {
  return d === null ? 'Bilinmiyor' : DURUM_METNI[d];
}

/** Erişilebilir tek cümlelik satır özeti (düğme adı). */
export function satirOzeti(s: PencereSatiri, simdi: number): string {
  const yuzde = s.yuzde === null ? 'kullanım bilinmiyor' : `%${s.yuzde}`;
  return `${s.etiket}: ${yuzde}, ${sifirlanmaMetni(s.sifirlanma, simdi)}`;
}

// --- Kredi ---

const KAPALI_NEDENLERI: Readonly<Record<string, string>> = { out_of_credits: 'Kredi bitti' };

export function kapaliNedeniMetni(kod: string): string {
  return KAPALI_NEDENLERI[kod] ?? `Ek kullanım kapalı (${kod})`;
}

export interface KrediGorunumu {
  etiket: string;
  ton: Ton;
  /** Tooltip satırları: [başlık, değer]. */
  satirlar: [string, string][];
  /** Rozet olarak ayrıca gösterilecek uyarılar. */
  uyarilar: string[];
}

const sayi = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });

/** Kredi bilgisi hiç anlamlı alan taşımıyorsa null. */
export function krediGorunumu(k: KrediDurumu | null | undefined): KrediGorunumu | null {
  if (k === null || k === undefined) return null;
  const satirlar: [string, string][] = [];
  const uyarilar: string[] = [];
  let etiket = 'Kredi';
  if (k.sinirsiz) { etiket = 'Sınırsız kredi'; satirlar.push(['Kredi', 'Sınırsız']); }
  else if (k.bakiye !== null) { etiket = `Kredi ${sayi.format(k.bakiye)}`; satirlar.push(['Bakiye', sayi.format(k.bakiye)]); }
  else if (k.kullanim !== null) etiket = `Ek kullanım %${Math.round(k.kullanim * 100)}`;
  else if (k.etkin === true) etiket = 'Kredi açık';
  else if (k.etkin === false) etiket = 'Kredi kapalı';
  if (k.kullanim !== null) satirlar.push(['Ek kullanım', `%${Math.round(k.kullanim * 100)}`]);
  if (k.etkin !== null) satirlar.push(['Limit dolunca', k.etkin ? 'Krediyle sürer' : 'Durur']);
  if (k.kapaliNedeni != null) { uyarilar.push(kapaliNedeniMetni(k.kapaliNedeni)); satirlar.push(['Neden', kapaliNedeniMetni(k.kapaliNedeni)]); }
  if (k.harcamaSiniriDolu === true) { uyarilar.push('Harcama sınırı doldu'); satirlar.push(['Harcama sınırı', 'Doldu']); }
  const ucretsiz = k.ucretsizSifirlama;
  if (ucretsiz !== undefined && ucretsiz > 0) satirlar.push(['Ücretsiz sıfırlama', `${ucretsiz} hak`]);
  if (satirlar.length === 0 && k.etkin === null && !k.sinirsiz) return null;
  const hata = k.kapaliNedeni != null || k.harcamaSiniriDolu === true || (k.kullanim !== null && k.kullanim > HATA_ESIGI);
  const ton: Ton = hata ? 'hata' : k.etkin === false ? 'durgun' : k.kullanim !== null && k.kullanim >= UYARI_ESIGI ? 'uyari' : 'iyi';
  return { etiket, ton, satirlar, uyarilar };
}

export function ucretsizSifirlamaMetni(k: KrediDurumu | null | undefined): string | null {
  const n = k?.ucretsizSifirlama;
  return n !== undefined && n > 0 ? `${n} ücretsiz sıfırlama hakkı` : null;
}

// --- Etkin görünüm ve sağlayıcı özeti ---

/** Yoklama saklanan gözlemden yeniyse onu (grup ve kredi dahil), yoksa saklanan gözlemi kullanır. */
export function etkinGorunum(gozlem: SimdiKotasi, yoklama: HesapGorunumu | undefined): { son: HesapGorunumu; yoklamadan: boolean } {
  const kayit = saklanmisKotaGorunumu(gozlem);
  const yoklamadan = yoklama !== undefined && (yoklama.gozlemTs ?? 0) >= (kayit.gozlemTs ?? 0);
  return { son: yoklamadan ? yoklama : kayit, yoklamadan };
}

export interface SaglayiciOzeti { yuzde: number; ton: Ton }

/** Sağlayıcı başına hesaplarındaki en yüksek pencere kullanımı; hiç bilgi yoksa anahtar yoktur. */
export function saglayiciOzetleri(
  gorunumler: readonly { saglayici: HesapSaglayicisi; pencereler: readonly KotaPenceresi[] }[],
): Partial<Record<HesapSaglayicisi, SaglayiciOzeti>> {
  const sonuc: Partial<Record<HesapSaglayicisi, SaglayiciOzeti>> = {};
  for (const g of gorunumler) {
    for (const p of g.pencereler) {
      if (p.kullanim === null && p.durum !== 'rejected') continue;
      const yuzde = p.durum === 'rejected' ? Math.max(100, Math.round((p.kullanim ?? 1) * 100)) : Math.round((p.kullanim ?? 0) * 100);
      const onceki = sonuc[g.saglayici];
      if (onceki === undefined || yuzde > onceki.yuzde) sonuc[g.saglayici] = { yuzde, ton: kotaTonu(yuzde / 100, p.durum) };
    }
  }
  return sonuc;
}

// --- Otomatik yoklama ---

export const ESKI_YOKLAMA_MS = 15 * 60_000;

/** Son gözlemi yok ya da 15 dk'dan eski hesaplar; bu oturumda zaten denenenler atlanır. */
export function yoklanacaklar(
  hesaplar: readonly { hesapId: string; saglayici: HesapSaglayicisi; observedAt: number | null }[],
  simdi: number,
  denenen: ReadonlySet<string>,
): Record<HesapSaglayicisi, string[]> {
  const sonuc: Record<HesapSaglayicisi, string[]> = { claude: [], codex: [], agy: [] };
  for (const h of hesaplar) {
    if (denenen.has(h.hesapId)) continue;
    if (h.observedAt === null || simdi - h.observedAt > ESKI_YOKLAMA_MS) sonuc[h.saglayici].push(h.hesapId);
  }
  return sonuc;
}
