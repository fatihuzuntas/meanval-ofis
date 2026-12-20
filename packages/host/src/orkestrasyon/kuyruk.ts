// Kuyruk ve sınırlar (plan §11.3): çalışan başına FIFO + eşzamanlılık 1, sağlayıcı başına 1
// (Claude kota tasarruf eşiği altındayken 2), genel 3, depo başına tek yazan koşu.
// `onay_bekliyor` koşular çalışan ve depo kilidini tutar, sağlayıcı yuvasını bırakır.
// Tarayıcılı koşu hesap başına tektir (Chrome cihaz seçimi hesap düzeyinde kalıcı; spike s1 §12.8).
// Limitli hesabın kuyruğu bekler; iş başka hesaba/sağlayıcıya TAŞINMAZ (§9.2).

export interface KuyrukOgesi {
  runId: string;
  calisanId: string;
  saglayici: string;
  hesapId: string;
  cwd: string;
  /** `tam` erişim: depoya yazabilir. */
  yazar: boolean;
  /** Chrome açık koşu: aynı hesapta ikinci tarayıcılı koşu beklemeli. */
  tarayici?: boolean;
  onayBekliyor?: boolean;
}

export interface Sinirlar {
  genel: number;
  saglayici: Readonly<Record<string, number>>;
}

export const VARSAYILAN_GENEL = 3;
export const VARSAYILAN_SAGLAYICI = 1;
export const CLAUDE_TASARRUF_ALTI = 2;

export interface SinirGirdisi {
  sinirlar?: { genel?: number | undefined; claude?: number | undefined; codex?: number | undefined; agy?: number | undefined } | undefined;
  /** Claude haftalık kullanımı tasarruf eşiğinin altında mı (bilinmiyorsa false: temkinli). */
  claudeTasarrufAltinda: boolean;
}

/** Yapılandırma + kota durumundan etkin sınırlar. Tasarruf üstünde Claude en çok 1. */
export function sinirlariCoz(g: SinirGirdisi): Sinirlar {
  const s = g.sinirlar ?? {};
  const claudeVarsayilan = g.claudeTasarrufAltinda ? CLAUDE_TASARRUF_ALTI : VARSAYILAN_SAGLAYICI;
  const claude = g.claudeTasarrufAltinda ? (s.claude ?? claudeVarsayilan) : Math.min(s.claude ?? 1, 1);
  return {
    genel: s.genel ?? VARSAYILAN_GENEL,
    saglayici: { claude, codex: s.codex ?? VARSAYILAN_SAGLAYICI, agy: s.agy ?? VARSAYILAN_SAGLAYICI, demo: VARSAYILAN_SAGLAYICI },
  };
}

/**
 * Bekleyen öğenin şimdi neden başlamadığı: zamanlayıcının ilk takıldığı kural (öneri 6). Görev kartı bunu
 * gösterir; ekran kuralı yeniden hesaplamaz.
 */
export type BeklemeTuru =
  'genelDolu' | 'calisanSirasi' | 'limitli' | 'saglayiciDolu' | 'depoEylemde' | 'depoYaziliyor' | 'tarayiciMesgul' | 'kaynakKritik';

export interface BeklemeKarari {
  runId: string;
  tur: BeklemeTuru;
  /** Engelleyen koşu: aynı çalışanın öndeki işi ya da aynı depoya yazan koşu; yoksa null. */
  engelRunId: string | null;
  /** Dolu kapasitenin sınırı (genel/sağlayıcı); diğerlerinde null. */
  sinir: number | null;
  saglayici: string;
  hesapId: string;
}

export interface KuyrukKarari {
  secilen: KuyrukOgesi[];
  bekleyenler: BeklemeKarari[];
}

/**
 * Saf seçim: bekleyenler (FIFO sırasında) içinden şimdi başlatılabilecekler ve diğerlerinin bekleme nedeni.
 * Bir çalışanın öndeki işi bekliyorsa arkasındaki de bekler (çalışan başına FIFO). Sonuç bekleyen sırasını korur.
 */
export function kuyrukKarari(
  bekleyen: readonly KuyrukOgesi[],
  aktif: readonly KuyrukOgesi[],
  sinirlar: Sinirlar,
  hesapUygun: (hesapId: string) => boolean,
  depoMesgul: (cwd: string) => boolean = () => false,
  kaynakEngeli = false,
): KuyrukKarari {
  // Bellek ya da disk kritikken yeni SDK koşusu başlatılmaz; öğeler kuyrukta bekler, hesap değişmez.
  if (kaynakEngeli) {
    return {
      secilen: [],
      bekleyenler: bekleyen.map((o) => ({
        runId: o.runId, tur: 'kaynakKritik', engelRunId: null, sinir: null, saglayici: o.saglayici, hesapId: o.hesapId,
      })),
    };
  }
  const calisanSahibi = new Map<string, string>();
  for (const a of aktif) if (!calisanSahibi.has(a.calisanId)) calisanSahibi.set(a.calisanId, a.runId);
  const saglayiciSayisi = new Map<string, number>();
  const yuvalar = aktif.filter(a => !a.onayBekliyor);
  for (const a of yuvalar) saglayiciSayisi.set(a.saglayici, (saglayiciSayisi.get(a.saglayici) ?? 0) + 1);
  const depoYazani = new Map<string, string>();
  for (const a of aktif) if (a.yazar && !depoYazani.has(a.cwd)) depoYazani.set(a.cwd, a.runId);
  const tarayiciHesabi = new Map<string, string>();
  for (const a of aktif) if (a.tarayici === true && !tarayiciHesabi.has(a.hesapId)) tarayiciHesabi.set(a.hesapId, a.runId);
  let toplam = yuvalar.length;
  const secilen: KuyrukOgesi[] = [];
  const bekleyenler: BeklemeKarari[] = [];

  for (const o of bekleyen) {
    const bekle = (tur: BeklemeTuru, engelRunId: string | null = null, sinir: number | null = null) => {
      bekleyenler.push({ runId: o.runId, tur, engelRunId, sinir, saglayici: o.saglayici, hesapId: o.hesapId });
    };
    // Genel sınır dolunca kalan hiçbir öğe başlamaz (toplam yalnız artar).
    if (toplam >= sinirlar.genel) { bekle('genelDolu', null, sinirlar.genel); continue; }
    const sahip = calisanSahibi.get(o.calisanId);
    if (sahip !== undefined) { bekle('calisanSirasi', sahip); continue; }
    // Bu öğe başlamasa da çalışanın sırası tutulur.
    calisanSahibi.set(o.calisanId, o.runId);
    if (!hesapUygun(o.hesapId)) { bekle('limitli'); continue; }
    const sayi = saglayiciSayisi.get(o.saglayici) ?? 0;
    const ust = sinirlar.saglayici[o.saglayici] ?? VARSAYILAN_SAGLAYICI;
    if (sayi >= ust) { bekle('saglayiciDolu', null, ust); continue; }
    if (depoMesgul(o.cwd)) { bekle('depoEylemde'); continue; }
    const yazan = o.yazar ? depoYazani.get(o.cwd) : undefined;
    if (yazan !== undefined) { bekle('depoYaziliyor', yazan); continue; }
    const tarayiciSahibi = o.tarayici === true ? tarayiciHesabi.get(o.hesapId) : undefined;
    if (tarayiciSahibi !== undefined) { bekle('tarayiciMesgul', tarayiciSahibi); continue; }
    secilen.push(o);
    if (o.tarayici === true) tarayiciHesabi.set(o.hesapId, o.runId);
    saglayiciSayisi.set(o.saglayici, sayi + 1);
    if (o.yazar) depoYazani.set(o.cwd, o.runId);
    toplam += 1;
  }
  return { secilen, bekleyenler };
}

/** Yalnız seçilenler (kuyrukKarari ile aynı kural). */
export function secilecekler(
  bekleyen: readonly KuyrukOgesi[],
  aktif: readonly KuyrukOgesi[],
  sinirlar: Sinirlar,
  hesapUygun: (hesapId: string) => boolean,
  depoMesgul: (cwd: string) => boolean = () => false,
  kaynakEngeli = false,
): KuyrukOgesi[] {
  return kuyrukKarari(bekleyen, aktif, sinirlar, hesapUygun, depoMesgul, kaynakEngeli).secilen;
}

/** Bellekteki FIFO; kalıcı kaynak DB'dir (açılışta `kuyrukta` koşulardan yeniden kurulur). */
export class Kuyruk {
  readonly #ogeler: KuyrukOgesi[] = [];

  ekle(o: KuyrukOgesi): void {
    if (!this.#ogeler.some((x) => x.runId === o.runId)) this.#ogeler.push(o);
  }

  cikar(runId: string): boolean {
    const i = this.#ogeler.findIndex((x) => x.runId === runId);
    if (i < 0) return false;
    this.#ogeler.splice(i, 1);
    return true;
  }

  get ogeler(): readonly KuyrukOgesi[] {
    return this.#ogeler;
  }
}
