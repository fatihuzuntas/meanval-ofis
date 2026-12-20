// Coolify nöbeti: canlı köprü tikinde mevcut coolifyDurumu() gözleminden kesinti/iyileşme geçişi çıkarır ve
// tikteki geçişleri tek nötr push'ta toplar. Yoklama yapmaz; ad, UUID, panel veya URL metne girmez.
import type { CoolifyPaneliOzu } from './anliklar.js';

/** coolifyDurumu() satırı; gözlem alanları yoksa birim gözlenmemiş sayılır. */
export interface CoolifyNobetPaneli extends CoolifyPaneliOzu {
  observedAt?: number | null | undefined;
  stale?: boolean | undefined;
  sorun?: { neden: string; zaman: number } | null | undefined;
}

export interface NobetMetni {
  baslik: string;
  govde: string;
}

/** Duyurulmuş, iyileşmesi bildirilmemiş kesintiler (anahtar -> son kesinti push'u); yeniden başlamayı aşar. */
export interface NobetKaydi {
  oku(): Readonly<Record<string, number>>;
  yaz(duyurulan: Record<string, number>): void;
}

export interface CoolifyNobetiSecenekleri {
  saat: () => number;
  /** Nötr anlık push; gönderildiyse true. */
  bildir: (m: NobetMetni) => Promise<boolean>;
  kayit?: NobetKaydi | undefined;
}

type Kanit = 'kotu' | 'iyi';

interface Birim {
  panelId: string;
  /** Onaylanmış durum (ilk kanıtlı gözlem sessiz tabandır). */
  durum: Kanit;
  /** Geçiş adayı: art arda ikinci taze gözlemde onaylanır. */
  aday: Kanit | null;
  sonZaman: number;
  sonKesintiPush: number | null;
  /** Son kesinti push'u gerçekten gitti: iyileşme ancak o zaman bildirilir. */
  bildirildi: boolean;
  /** Onaylı durumun push'u henüz gitmedi (gönderim hatası ya da 30 dk sınırı); sonraki tiklerde yeniden denenir. */
  bekliyor: boolean;
}

export const KESINTI_ARALIGI_MS = 30 * 60_000;
const ERISIM_HATASI = new Set(['erisilemedi', 'zaman_asimi', 'sunucu_hatasi']);

function uygulamaKaniti(u: CoolifyPaneliOzu['uygulamalar'][number]): Kanit | null {
  // Exited ve bilinmeyen sağlık ne kesinti ne iyileşme kanıtıdır.
  if (u.durum === 'exited') return null;
  if (u.saglik === 'sagliksiz' || u.durum === 'degraded') return 'kotu';
  if (u.durum === 'running' && (u.saglik === 'saglikli' || u.saglik === 'healthcheck_yok')) return 'iyi';
  return null;
}

/** Panel erişim gözlemi; zamanı yoksa gözlem sayılmaz. */
function panelGozlemi(p: CoolifyNobetPaneli): { kanit: Kanit | null; zaman: number } | null {
  if (p.sorun != null) return { kanit: ERISIM_HATASI.has(p.sorun.neden) ? 'kotu' : null, zaman: p.sorun.zaman };
  if (p.stale === true || p.observedAt == null) return null;
  return { kanit: 'iyi', zaman: p.observedAt };
}

function metin(kesinti: number, iyilesme: number): NobetMetni {
  if (iyilesme === 0) {
    return { baslik: 'Ortam kesintisi', govde: kesinti === 1 ? 'Bir ortamda kesinti var' : `${kesinti} ortamda kesinti var` };
  }
  if (kesinti === 0) {
    return { baslik: 'Ortam düzeldi', govde: iyilesme === 1 ? 'Bir ortam yeniden çalışıyor' : `${iyilesme} ortam yeniden çalışıyor` };
  }
  return { baslik: 'Ortam durumu değişti', govde: `${kesinti} kesinti, ${iyilesme} iyileşme` };
}

export class CoolifyNobeti {
  readonly #s: CoolifyNobetiSecenekleri;
  readonly #birimler = new Map<string, Birim>();
  /** Kayıttan gelen, henüz gözlenmemiş duyurulmuş kesintiler. */
  readonly #duyurulan: Map<string, number>;
  #sonKayit: string;

  constructor(s: CoolifyNobetiSecenekleri) {
    this.#s = s;
    this.#duyurulan = new Map(Object.entries(s.kayit?.oku() ?? {}));
    this.#sonKayit = JSON.stringify(Object.fromEntries(this.#duyurulan));
  }

  /** Bir tikin gözlemi; geçiş ya da bekleyen bildirim varsa tek push gönderir. */
  async gozle(paneller: readonly CoolifyNobetPaneli[]): Promise<void> {
    const simdi = this.#s.saat();
    const mevcut = new Set(paneller.map((p) => p.panelId));
    for (const [anahtar, b] of this.#birimler) if (!mevcut.has(b.panelId)) this.#birimler.delete(anahtar);
    for (const anahtar of this.#duyurulan.keys()) if (!mevcut.has(anahtar.split('|')[1] ?? '')) this.#duyurulan.delete(anahtar);
    for (const p of paneller) {
      const g = panelGozlemi(p);
      if (g !== null) this.#gecis(`p|${p.panelId}`, p.panelId, g.kanit, g.zaman);
      // Panel erişilemezken uygulama satırları eski kopyadır.
      if (g?.kanit !== 'iyi' || p.observedAt == null) continue;
      for (const u of p.uygulamalar) this.#gecis(`u|${p.panelId}|${u.uuid}`, p.panelId, uygulamaKaniti(u), p.observedAt);
    }
    const kesintiler: Birim[] = [];
    const iyilesmeler: Birim[] = [];
    for (const b of this.#birimler.values()) {
      if (!b.bekliyor) continue;
      if (b.durum === 'iyi') iyilesmeler.push(b);
      else if (b.sonKesintiPush === null || simdi - b.sonKesintiPush >= KESINTI_ARALIGI_MS) kesintiler.push(b);
    }
    if ((kesintiler.length > 0 || iyilesmeler.length > 0) && await this.#gonder(kesintiler.length, iyilesmeler.length)) {
      for (const b of kesintiler) Object.assign(b, { sonKesintiPush: simdi, bildirildi: true, bekliyor: false });
      for (const b of iyilesmeler) Object.assign(b, { bildirildi: false, bekliyor: false });
    }
    this.#kaydet();
  }

  /** Gitmeyen bildirim bekler; hata tikin geri kalanını düşürmez. */
  async #gonder(kesinti: number, iyilesme: number): Promise<boolean> {
    try {
      return await this.#s.bildir(metin(kesinti, iyilesme));
    } catch {
      return false;
    }
  }

  #kaydet(): void {
    if (this.#s.kayit === undefined) return;
    const duyurulan = Object.fromEntries(this.#duyurulan);
    for (const [anahtar, b] of this.#birimler) if (b.bildirildi && b.sonKesintiPush !== null) duyurulan[anahtar] = b.sonKesintiPush;
    const iz = JSON.stringify(duyurulan);
    if (iz === this.#sonKayit) return;
    this.#s.kayit.yaz(duyurulan);
    this.#sonKayit = iz;
  }

  /** Onaylanan geçişte bekleyen bildirimi işaretler; tekrarlanan zaman damgası yok sayılır. */
  #gecis(anahtar: string, panelId: string, kanit: Kanit | null, zaman: number): void {
    let b = this.#birimler.get(anahtar);
    if (b === undefined) {
      const duyuru = this.#duyurulan.get(anahtar);
      if (duyuru === undefined) {
        // İlk kanıtlı gözlem sessiz tabandır.
        if (kanit !== null) {
          this.#birimler.set(anahtar, { panelId, durum: kanit, aday: null, sonZaman: zaman, sonKesintiPush: null, bildirildi: false, bekliyor: false });
        }
        return;
      }
      // Yeniden başlamadan önce duyurulmuş kesinti: taban 'kotu', iyileşmesi bildirilir.
      this.#duyurulan.delete(anahtar);
      b = { panelId, durum: 'kotu', aday: null, sonZaman: -Infinity, sonKesintiPush: duyuru, bildirildi: true, bekliyor: false };
      this.#birimler.set(anahtar, b);
    }
    if (zaman <= b.sonZaman) return;
    b.sonZaman = zaman;
    if (kanit === null || kanit === b.durum) {
      b.aday = null;
      return;
    }
    if (b.aday !== kanit) {
      b.aday = kanit;
      return;
    }
    b.durum = kanit;
    b.aday = null;
    // Kötüye dönüşte telefon hâlâ kesintiyi biliyorsa (iyileşme gitmedi) yeni push gerekmez;
    // iyiye dönüşte yalnız duyurulmuş kesintinin iyileşmesi bildirilir, gitmemiş kesinti sessizce düşer.
    b.bekliyor = kanit === 'kotu' ? !b.bildirildi : b.bildirildi;
  }
}
