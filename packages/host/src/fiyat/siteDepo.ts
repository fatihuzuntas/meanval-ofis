// Site fiyat kararları ve Showcase ana teklif bağı (göç 025). Ek iş emsalleri ayrı tabloda kalır.
import { randomBytes } from 'node:crypto';
import { FiyatKalemiSemasi, type FiyatGirdisi, type FiyatKarariDurumu, type MusteriSonucu, type SiteBackend } from '@ofis/contracts';
import type { Db } from '../db.js';
import type { SiteFiyatHesabi } from './siteMotor.js';

export type SiteKarariDurumu = FiyatKarariDurumu;

export interface SiteKarariKaydi {
  ref: string;
  musteriId: string | null;
  etiket: string;
  backend: SiteBackend;
  katalogSurumu: number;
  paraBirimi: string;
  onerilenKurus: number;
  onaylananKurus: number | null;
  faturali: boolean;
  durum: SiteKarariDurumu;
  oneriId: number | null;
  teklifId: string | null;
  musteriSonucu: MusteriSonucu | null;
  olusturmaAt: number;
  kararAt: number | null;
  sonucAt: number | null;
}

interface Satir {
  ref: string; musteri_id: string | null; etiket: string; backend: SiteBackend; katalog_surumu: number; para_birimi: string;
  onerilen_kurus: number; onaylanan_kurus: number | null; faturali: number; durum: SiteKarariDurumu; oneri_id: number | null;
  teklif_id: string | null; musteri_sonucu: MusteriSonucu | null;
  olusturma_at: number; karar_at: number | null; sonuc_at: number | null;
}

export interface SiteKarariGirdisi {
  musteriId: string | null;
  etiket: string;
  backend: SiteBackend;
  kalemler: FiyatGirdisi['kalemler'];
  sonuc: SiteFiyatHesabi;
}

/** Teklife bağlanmamış karar: öneri ya da kesin retle teklifsiz kalmış onay. */
const ACIK_KARAR = "(durum = 'oneri' OR (durum = 'onaylandi' AND teklif_id IS NULL))";

/** Rastgele, sıra sızdırmayan yerel karar bağı. */
export const siteRefUret = (): string => `sk-${randomBytes(16).toString('hex')}`;

const kayit = (s: Satir): SiteKarariKaydi => ({
  ref: s.ref, musteriId: s.musteri_id, etiket: s.etiket, backend: s.backend, katalogSurumu: s.katalog_surumu,
  paraBirimi: s.para_birimi, onerilenKurus: s.onerilen_kurus, onaylananKurus: s.onaylanan_kurus, faturali: s.faturali === 1,
  durum: s.durum, oneriId: s.oneri_id, teklifId: s.teklif_id, musteriSonucu: s.musteri_sonucu,
  olusturmaAt: s.olusturma_at, kararAt: s.karar_at, sonucAt: s.sonuc_at,
});

export class SiteFiyatDepo {
  constructor(readonly db: Db) {}

  ac(g: SiteKarariGirdisi, simdi: number): SiteKarariKaydi {
    const ref = siteRefUret();
    const kalemler = FiyatKalemiSemasi.array().parse(g.kalemler);
    this.db.run(`INSERT INTO site_fiyat_karari(ref, musteri_id, etiket, backend, katalog_surumu, girdi_json, sonuc_json,
      para_birimi, onerilen_kurus, durum, olusturma_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'oneri', ?)`,
    ref, g.musteriId, g.etiket, g.backend, g.sonuc.katalogSurumu, JSON.stringify({ backend: g.backend, kalemler }),
    JSON.stringify(g.sonuc), g.sonuc.paraBirimi, g.sonuc.onerilenKurus, simdi);
    const k = this.al(ref);
    if (k === null) throw new Error('Site fiyat kararı yazılamadı');
    return k;
  }

  al(ref: string): SiteKarariKaydi | null {
    const s = this.db.get<Satir>('SELECT * FROM site_fiyat_karari WHERE ref = ?', ref);
    return s === undefined ? null : kayit(s);
  }

  oneriBagla(ref: string, oneriId: number): void {
    this.db.run('UPDATE site_fiyat_karari SET oneri_id = ? WHERE ref = ?', oneriId, ref);
  }

  /** `oneri` (ya da kesin retle teklifsiz kalmış `onaylandi`) → yerel `onaylandi`; durum değiştiyse false. */
  onayla(ref: string, p: { tutar: number; faturali: boolean }, simdi: number): boolean {
    return this.db.run(`UPDATE site_fiyat_karari SET durum = 'onaylandi', onaylanan_kurus = ?, faturali = ?, karar_at = ?
      WHERE ref = ? AND ${ACIK_KARAR}`, p.tutar, p.faturali ? 1 : 0, simdi, ref).changes === 1;
  }

  /**
   * Ana teklif onayı. Müşteri bağı burada yazılmaz: müşterisiz kararın müşterisi ancak teklif yazılınca (`teklifBagla`)
   * kalıcı olur; kesin retten sonra başka müşteri seçilebilir. Müşterili kararda yalnız aynı müşteri.
   */
  anaTeklifiOnayla(ref: string, p: { musteriId: string; tutar: number; faturali: boolean }, simdi: number): boolean {
    return this.db.run(`UPDATE site_fiyat_karari SET durum = 'onaylandi', onaylanan_kurus = ?, faturali = ?, karar_at = ?
      WHERE ref = ? AND ${ACIK_KARAR} AND (musteri_id IS NULL OR musteri_id = ?)`,
    p.tutar, p.faturali ? 1 : 0, simdi, ref, p.musteriId).changes === 1;
  }

  /**
   * Showcase teklifi karara bağlanır (makbuz ya da eşitlemede `pricing_ref`). Müşterisiz karar ve kartı teklifin
   * müşterisine bağlanır; `tutar` verilirse onaylanan bedel Showcase'teki teklife hizalanır (makbuzu kayıp ilk yazım).
   */
  teklifBagla(ref: string, p: { teklifId: string; musteriId: string; tutar?: number }): boolean {
    const k = this.al(ref);
    if (k === null || k.durum !== 'onaylandi' || k.teklifId !== null || (k.musteriId !== null && k.musteriId !== p.musteriId)) return false;
    return this.db.tx(() => {
      this.db.run(`UPDATE site_fiyat_karari SET durum = 'teklif_yazildi', teklif_id = ?, musteri_id = ?,
        onaylanan_kurus = COALESCE(?, onaylanan_kurus) WHERE ref = ?`, p.teklifId, p.musteriId, p.tutar ?? null, ref);
      if (k.musteriId === null && k.oneriId !== null) {
        // Kart da yalnız müşterisizse bağlanır; varlık "<müşteri> · <iş adı>" olur.
        this.db.run(`UPDATE musteri_oneri SET musteri_id = ?, varlik = substr(COALESCE((SELECT ad FROM musteri_yansima
          WHERE id = ?) || ' · ', '') || COALESCE(varlik, ''), 1, 300) WHERE id = ? AND musteri_id IS NULL`, p.musteriId, p.musteriId, k.oneriId);
      }
      return true;
    });
  }

  reddet(ref: string, simdi: number): boolean {
    return this.db.run(`UPDATE site_fiyat_karari SET durum = 'reddedildi', karar_at = ?
      WHERE ref = ? AND ${ACIK_KARAR}`, simdi, ref).changes === 1;
  }

  sonucYaz(ref: string, sonuc: MusteriSonucu | null, simdi: number): boolean {
    return this.db.run(`UPDATE site_fiyat_karari SET musteri_sonucu = ?, sonuc_at = ?
      WHERE ref = ? AND teklif_id IS NOT NULL AND musteri_sonucu IS NOT ?`,
    sonuc, sonuc === null ? null : simdi, ref, sonuc).changes === 1;
  }

  liste(p: { musteriId?: string; limit?: number } = {}): SiteKarariKaydi[] {
    const limit = p.limit ?? -1;
    const satirlar = p.musteriId === undefined
      ? this.db.all<Satir>('SELECT * FROM site_fiyat_karari ORDER BY olusturma_at DESC, id DESC LIMIT ?', limit)
      : this.db.all<Satir>('SELECT * FROM site_fiyat_karari WHERE musteri_id = ? ORDER BY olusturma_at DESC, id DESC LIMIT ?',
        p.musteriId, limit);
    return satirlar.map(kayit);
  }
}
