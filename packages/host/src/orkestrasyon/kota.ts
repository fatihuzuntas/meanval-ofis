// Hesap durumu ve kota göstergesi (plan §9.1-§9.3, `account_state`). Kaynaklar: Claude koşu içi
// `rate_limit` olayı ve token harcamayan `get_usage` yoklaması, Codex app-server, agy `-p /usage` yoklaması.
// Yalnız `rejected` hesabı limitli yapar; `allowed_warning` yalnız göstergeyi günceller.
// Limitte hesap ya da sağlayıcı DEĞİŞTİRİLMEZ; kuyruk `limitBitis`e kadar bekler (§9.2).
import type {
  HesapDurumu, HesapGorunumu, HesapSagligi, KosuOlayi, KotaPenceresi, KrediDurumu, ModelSecenegi, OfisYaml,
} from '@ofis/contracts';
import { KrediDurumuSemasi, MODEL_LISTESI_AZAMI, ModelSecenegiSemasi } from '@ofis/contracts';
import type { Db } from '../db.js';

type KotaOlayi = Extract<KosuOlayi, { type: 'rate_limit' }>;
/** Kredi durumu windows_json içinde bu ayrılmış anahtarda saklanır (göç yok); pencere adı `$` ile başlayamaz. */
export const KREDI_ANAHTARI = '$kredi';
/** Son yoklamanın model listesi (Claude `supportedModels()`) aynı yolla `$modeller` anahtarında saklanır. */
export const MODEL_ANAHTARI = '$modeller';
const ModelListesiSemasi = ModelSecenegiSemasi.array().max(MODEL_LISTESI_AZAMI);
type Pencere = Omit<KotaPenceresi, 'ad'> & { ts: number };

interface DurumSatiri {
  account_id: string;
  health: string;
  windows_json: string | null;
  limited_until: number | null;
  observed_at: number;
  source: string | null;
}

/** Sıfırlanma zamanı bilinmeyen limitte bekleme (sonraki yoklama/olay günceller). */
export const VARSAYILAN_LIMIT_BEKLEME_MS = 60 * 60_000;
export const VARSAYILAN_TASARRUF_ESIGI = 0.75;
export const VARSAYILAN_OFIS_DUR = 0.9;
const HAFTALIK = /seven|week|7_?d|7 gün|haft/i;
/** Model/aile bazlı 7g pencereleri: hesap geneli haftalık eşiğe girmez (yalnız o modeli sınırlar). */
const MODEL_PENCERESI = /^seven_day_(model:|opus$|sonnet$)/;
const SAGLIKLAR: ReadonlySet<string> = new Set(['hazir', 'limitli', 'oturumYok', 'kurulumYok', 'bilinmiyor']);

/** Claude `resetsAt` saniye gelebilir; ms'e çevrilir. Kesirli değer yukarı yuvarlanır (şema `Zaman` tam sayı). */
export function msYap(t: number | undefined | null): number | null {
  if (t === undefined || t === null || !Number.isFinite(t)) return null;
  return Math.ceil(t < 1e12 ? t * 1000 : t);
}

export type HesapDegisti = (hesapId: string, saglik: HesapSagligi, limitBitis: number | null) => void;

export class HesapKotasi {
  constructor(
    private readonly db: Db,
    private readonly saat: () => number,
    private readonly degisti: HesapDegisti = () => undefined,
  ) {}

  #oku(hesapId: string): DurumSatiri | undefined {
    return this.db.get<DurumSatiri>('SELECT * FROM account_state WHERE account_id = ?', hesapId);
  }

  #ham(s: DurumSatiri | undefined): Record<string, unknown> {
    if (s?.windows_json == null) return {};
    try {
      const ham: unknown = JSON.parse(s.windows_json);
      return typeof ham === 'object' && ham !== null && !Array.isArray(ham) ? (ham as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  #pencereler(s: DurumSatiri | undefined): Record<string, Pencere> {
    return Object.fromEntries(Object.entries(this.#ham(s)).filter(([ad]) => !ad.startsWith('$'))) as Record<string, Pencere>;
  }

  #kredi(s: DurumSatiri | undefined): KrediDurumu | null {
    const k = KrediDurumuSemasi.safeParse(this.#ham(s)[KREDI_ANAHTARI]);
    return k.success ? k.data : null;
  }

  #modeller(s: DurumSatiri | undefined): ModelSecenegi[] | null {
    const m = ModelListesiSemasi.safeParse(this.#ham(s)[MODEL_ANAHTARI]);
    return m.success ? m.data : null;
  }

  /** Saklanan ayrılmış anahtarlar (kredi, modeller); verilmeyen önceki değerini korur. */
  #ekler(s: DurumSatiri | undefined, kredi?: KrediDurumu, modeller?: ModelSecenegi[]): Record<string, unknown> {
    const k = kredi ?? this.#kredi(s);
    const m = modeller ?? this.#modeller(s);
    return { ...(k === null ? {} : { [KREDI_ANAHTARI]: k }), ...(m === null ? {} : { [MODEL_ANAHTARI]: m }) };
  }

  /** Süren limitin bitişi (yoksa ya da dolmuşsa null): ikinci red ya da yoklama limiti kısaltmasın diye. */
  #surenLimit(s: DurumSatiri | undefined): number | null {
    return s?.health === 'limitli' && s.limited_until !== null && s.limited_until > this.saat() ? s.limited_until : null;
  }

  /** Yoklamada geçmiş ya da şimdiye eşit sıfırlanma bilinmiyor sayılır (adaptör kaydı bunu hâlâ limitli sayar). */
  #gelecek(ms: number | null): number | null {
    return ms !== null && ms > this.saat() ? ms : null;
  }

  /** `kredi`/`modeller` verilmezse öncekiler korunur. */
  #yaz(
    hesapId: string, saglik: HesapSagligi, pencereler: Record<string, Pencere>, limit: number | null, kaynak: string,
    kredi?: KrediDurumu, modeller?: ModelSecenegi[],
  ): void {
    const onceki = this.#oku(hesapId);
    this.db.run(
      `INSERT INTO account_state(account_id, health, windows_json, limited_until, observed_at, source)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET health = excluded.health,
       windows_json = excluded.windows_json, limited_until = excluded.limited_until,
       observed_at = excluded.observed_at, source = excluded.source`,
      hesapId, saglik, JSON.stringify({ ...pencereler, ...this.#ekler(onceki, kredi, modeller) }), limit, this.saat(), kaynak,
    );
    if (onceki?.health !== saglik || onceki.limited_until !== limit) this.degisti(hesapId, saglik, limit);
  }

  /** Koşu içi kota olayı (Claude): pencereyi günceller; yalnız `rejected` limitli yapar. */
  kosuGozlemi(o: KotaOlayi): void {
    const s = this.#oku(o.accountId);
    const pencereler = this.#pencereler(s);
    const sifirlanma = msYap(o.resetsAt);
    pencereler[o.window] = { kullanim: o.utilization ?? null, sifirlanma, durum: o.status, ts: this.saat() };
    if (o.status === 'rejected') {
      const bitis = Math.max(sifirlanma ?? this.saat() + VARSAYILAN_LIMIT_BEKLEME_MS, this.#surenLimit(s) ?? 0);
      this.#yaz(o.accountId, 'limitli', pencereler, bitis, 'kosu');
      return;
    }
    // Uyarı/izin: önceki limit hâlâ sürüyorsa korunur (başka pencere reddetmiş olabilir).
    const limitSuruyor = s?.health === 'limitli' && (s.limited_until ?? 0) > this.saat()
      && Object.values(pencereler).some((p) => p.durum === 'rejected' && (p.sifirlanma ?? 0) > this.saat());
    this.#yaz(o.accountId, limitSuruyor ? 'limitli' : 'hazir', pencereler, limitSuruyor ? s.limited_until : null, 'kosu');
  }

  /** Koşu `limitli` sonuçla bitti: hesabı sıfırlanmaya (bilinmiyorsa varsayılan beklemeye) kadar kilitler. */
  limitIsaretle(hesapId: string, bitis: number | null): void {
    const s = this.#oku(hesapId);
    const limit = bitis ?? s?.limited_until ?? this.saat() + VARSAYILAN_LIMIT_BEKLEME_MS;
    this.#yaz(hesapId, 'limitli', this.#pencereler(s), Math.max(limit, this.#surenLimit(s) ?? 0, this.saat()), 'kosu');
  }

  /**
   * Token harcamayan yoklama sonucu (Codex app-server yüzdesi, Claude/agy oturum/sürüm).
   * Süren limiti yalnız kotayı bilen yoklamanın (Codex) "hazır" sonucu kaldırır. `limitKoru`: kotayı bilmeyen
   * sağlayıcıda (Claude/agy) limitli dışındaki her sonuç; başarısız yoklama (`bilinmiyor`) hiçbir sağlayıcıda.
   */
  yoklamaYaz(hesapId: string, d: HesapDurumu, limitKoru = false): void {
    const s = this.#oku(hesapId);
    if (d.durum !== 'limitli' && !this.uygunMu(hesapId) && (limitKoru || d.durum !== 'hazir')) {
      // Limit korunur; yalnız model listesi tazelenir (sağlık, kaynak ve gözlem zamanı değişmez).
      if (s !== undefined && d.modeller !== undefined) {
        this.db.run('UPDATE account_state SET windows_json = ? WHERE account_id = ?',
          JSON.stringify({ ...this.#pencereler(s), ...this.#ekler(s, undefined, d.modeller) }), hesapId);
      }
      return;
    }
    let pencereler = this.#pencereler(s);
    if (d.pencereler !== undefined && d.pencereler.length > 0) {
      // Pencere bazlı yoklama (Claude get_usage, Codex, agy /usage) tam anlık görüntüdür: yanıtta olmayan pencere (eski özet,
      // kaldırılan sabit/model penceresi) atılır. Yalnız süren `rejected` korunur; get_usage durum taşımaz.
      const simdi = this.saat();
      const eski = pencereler;
      pencereler = {};
      for (const [ad, p] of Object.entries(eski)) {
        if (p.durum === 'rejected' && (p.sifirlanma ?? 0) > simdi) pencereler[ad] = p;
      }
      for (const p of d.pencereler) {
        const onceki = pencereler[p.ad];
        pencereler[p.ad] = {
          kullanim: p.kullanim, sifirlanma: msYap(p.sifirlanma) ?? onceki?.sifirlanma ?? null,
          durum: onceki?.durum ?? null, ts: simdi, ...(p.grup === undefined ? {} : { grup: p.grup }),
        };
      }
    } else if (d.kotaYuzdesi !== undefined) {
      pencereler['enDolu'] = {
        kullanim: d.kotaYuzdesi / 100, sifirlanma: msYap(d.resetsAt), durum: d.durum === 'limitli' ? 'rejected' : null,
        ts: this.saat(),
      };
    }
    // Kotayı bilen yoklamanın (Codex) `resetsAt`'i yetkilidir. Claude/agy yoklaması koşu içi son reddi taşır:
    // süren daha geç limiti kısaltmaz. `resetsAt` vermeyen yoklama süren limiti uzatmaz.
    let limit: number | null = null;
    if (d.durum === 'limitli') {
      const bitis = this.#gelecek(msYap(d.resetsAt));
      const suren = this.#surenLimit(s);
      limit = (limitKoru && suren !== null ? Math.max(bitis ?? 0, suren) : bitis ?? suren)
        ?? this.saat() + VARSAYILAN_LIMIT_BEKLEME_MS;
    }
    this.#yaz(hesapId, d.durum, pencereler, limit, 'yokla', d.kredi, d.modeller);
  }

  /** Kuyruk için: limit sürüyorsa false (süresi dolan limit kendiliğinden kalkar). */
  uygunMu(hesapId: string): boolean {
    const s = this.#oku(hesapId);
    return !(s?.health === 'limitli' && (s.limited_until === null || s.limited_until > this.saat()));
  }

  /** Son yoklamada saklanan model listesi; hiç yoklanmadıysa ya da eski kayıtta null. */
  modeller(hesapId: string): ModelSecenegi[] | null {
    return this.#modeller(this.#oku(hesapId));
  }

  limitBitisi(hesapId: string): number | null {
    return this.#oku(hesapId)?.limited_until ?? null;
  }

  /** Güncel hesap geneli haftalık kullanım (0..1): model/grup pencereleri ve sıfırlanması geçmiş pencere sayılmaz. */
  haftalik(hesapId: string): number | null {
    const simdi = this.saat();
    const degerler = Object.entries(this.#pencereler(this.#oku(hesapId)))
      .filter(([ad, p]) => HAFTALIK.test(ad) && !MODEL_PENCERESI.test(ad) && p.grup == null && p.kullanim !== null
        && (p.sifirlanma === null || p.sifirlanma > simdi))
      .map(([, p]) => p.kullanim ?? 0);
    return degerler.length === 0 ? null : Math.max(...degerler);
  }

  gorunum(hesapId: string, saglayici: HesapGorunumu['saglayici'], veri: OfisYaml | null): HesapGorunumu {
    const s = this.#oku(hesapId);
    const simdi = this.saat();
    const haftalik = this.haftalik(hesapId);
    const esik = claudeEsikleri(veri);
    const claude = saglayici === 'claude' && haftalik !== null;
    const limitli = s?.health === 'limitli' && (s.limited_until === null || s.limited_until > simdi);
    const pencereler = Object.entries(this.#pencereler(s));
    const modeller = this.#modeller(s);
    const saglik: HesapSagligi = limitli ? 'limitli'
      : s === undefined || !SAGLIKLAR.has(s.health) || s.health === 'limitli' ? 'bilinmiyor' : (s.health as HesapSagligi);
    return {
      hesapId, saglayici, saglik,
      pencereler: pencereler.map(([ad, p]) => ({
        ad, kullanim: p.kullanim, sifirlanma: p.sifirlanma, durum: p.durum, ...(p.grup == null ? {} : { grup: p.grup }),
      })),
      haftalik,
      limitBitis: limitli ? (s.limited_until ?? null) : null,
      gozlemTs: s?.observed_at ?? null,
      kaynak: s?.source === 'kosu' || s?.source === 'yokla' ? s.source : 'yok',
      ofisDurUstunde: claude && haftalik >= esik.ofisDur,
      tasarrufUstunde: claude && haftalik >= esik.tasarrufEsigi,
      not: saglayici === 'agy' ? (pencereler.length === 0 ? 'agy kota yüzdesi bilinmiyor' : null)
        : haftalik === null ? 'Haftalık kullanım bilinmiyor' : null,
      kredi: this.#kredi(s),
      ...(modeller === null ? {} : { modeller }),
    };
  }
}

export function claudeEsikleri(veri: OfisYaml | null): { tasarrufEsigi: number; ofisDur: number } {
  return {
    tasarrufEsigi: veri?.kota?.claude?.tasarrufEsigi ?? VARSAYILAN_TASARRUF_ESIGI,
    ofisDur: veri?.kota?.claude?.ofisDur ?? VARSAYILAN_OFIS_DUR,
  };
}
