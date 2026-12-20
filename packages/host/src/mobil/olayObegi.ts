// Görev olaylarının telefon öbeği (isler.ts'ten çıkarıldı): önemli olaylar 300 ms öbeklenip tek `is.olay` gider.
// Telefon işi (IsKoprusu) ve masaüstü görevi (MasaIsleri) aynı öbekleyiciyi kullanır; kayıt modunda içerik yok.
import type { KayitliOlay } from '@ofis/contracts';
import type { MacYuk } from '@ofis/mobil-protokol';
import type { KayitModu } from '../cikis/kayitModu.js';
import type { Db } from '../db.js';
import { temizMetin } from '../telegram/yetkili.js';
import type { Zamanlayici } from './baglanti.js';

export const OLAY_OBEK_MS = 300;
const KOSU_ONEMLI = new Set(['started', 'tool_use', 'waiting_permission', 'permission_resolved', 'done', 'error', 'rate_limit']);

export function alan(o: KayitliOlay, ad: string): string | undefined {
  const d = (o as Readonly<Record<string, unknown>>)[ad];
  return typeof d === 'string' && d !== '' ? d : undefined;
}

/** Önemsiz koşu olayı (metin akışı vb.): telefona satır olmaz. */
export function onemsizKosuOlayi(o: KayitliOlay): boolean {
  return 'runId' in o && !o.type.includes('.') && !KOSU_ONEMLI.has(o.type);
}

/** Olayın telefon satırı; kayıt modunda içerik yok. Önemsiz koşu olayı null. */
export function olayOzeti(o: KayitliOlay, kayitAcik: boolean): string | null {
  if (onemsizKosuOlayi(o)) return null;
  if (kayitAcik) return '';
  if (o.type === 'tool_use') return temizMetin(alan(o, 'ad') ?? 'araç', 300);
  if (o.type === 'permission_resolved' && o.uzak === true) return "claude.ai'de cevaplandı";
  const calisan = alan(o, 'calisanId');
  return calisan === undefined ? '' : temizMetin(calisan, 300);
}

/** Olayın görevi: `gorevId` alanı, yoksa koşudan (önbellekli). */
export function gorevCozucu(db: Db): (o: KayitliOlay) => string | undefined {
  const kosuGorevi = new Map<string, string | null>();
  return (o) => {
    const gorevId = alan(o, 'gorevId');
    if (gorevId !== undefined) return gorevId;
    const runId = alan(o, 'runId');
    if (runId === undefined) return undefined;
    if (!kosuGorevi.has(runId)) {
      if (kosuGorevi.size > 500) kosuGorevi.clear();
      const s = db.get<{ task_id: string }>('SELECT s.task_id FROM run r JOIN step s ON s.id = r.step_id WHERE r.id = ?', runId);
      kosuGorevi.set(runId, s?.task_id ?? null);
    }
    return kosuGorevi.get(runId) ?? undefined;
  };
}

export interface OlayObegiSecenekleri {
  kayitModu: Pick<KayitModu, 'acik' | 'rev'>;
  zamanlayici: Zamanlayici;
  gonder: (yuk: MacYuk) => Promise<string | null>;
  log: (satir: string) => void;
  /** Öbek süresi dolunca: sahip öbeği (`gonder`) ve kendi işini yapar. */
  bosalt: (gorevId: string) => Promise<void>;
}

export class OlayObegi {
  readonly #s: OlayObegiSecenekleri;
  /** Öbek satırı üretildiği andaki kayıt modu revizyonuyla tutulur (sonra açılan kayıt modu metni düşürür). */
  readonly #obekler = new Map<string, { ts: number; tur: string; ozet: string; rev: number }[]>();
  readonly #zamanlar = new Map<string, () => void>();

  constructor(s: OlayObegiSecenekleri) {
    this.#s = s;
  }

  /** Olay öbeğe eklenir (önemliyse); görev için zamanlayıcı yoksa kurulur. */
  ekle(gorevId: string, o: KayitliOlay): void {
    const ozet = olayOzeti(o, this.#s.kayitModu.acik);
    if (ozet !== null) {
      const liste = this.#obekler.get(gorevId) ?? [];
      if (liste.length < 50) liste.push({ ts: Math.max(0, Math.trunc(o.ts)), tur: o.type.slice(0, 40), ozet, rev: this.#s.kayitModu.rev });
      this.#obekler.set(gorevId, liste);
    }
    if (this.#zamanlar.has(gorevId)) return;
    this.#zamanlar.set(gorevId, this.#s.zamanlayici.sonra(OLAY_OBEK_MS, () => {
      this.#zamanlar.delete(gorevId);
      void this.#s.bosalt(gorevId).catch(() => this.#s.log('mobil köprü: iş olayı gönderilemedi'));
    }));
  }

  /** Görevin öbeği `is.olay` olarak gider (boşsa hiçbir şey). */
  async gonder(gorevId: string): Promise<void> {
    const olaylar = this.#obekler.get(gorevId) ?? [];
    this.#obekler.delete(gorevId);
    if (olaylar.length === 0) return;
    // Metin hazırlandıktan sonra kayıt modu değiştiyse (ya da açıksa) içerik gitmez.
    const rev = this.#s.kayitModu.rev;
    const acik = this.#s.kayitModu.acik;
    await this.#s.gonder({
      tur: 'is.olay', modRev: rev, gorevId,
      olaylar: olaylar.map((e) => ({ ts: e.ts, tur: e.tur, ozet: acik || e.rev !== rev ? '' : e.ozet })),
    });
  }

  kapat(): void {
    for (const iptal of this.#zamanlar.values()) iptal();
    this.#zamanlar.clear();
    this.#obekler.clear();
  }
}
