// Fiyat deposu (göç 023): kalibrasyon taslağı, sürümlü katalog ve fiyat kararları. Katalog içeriği yazıldıktan
// sonra değişmez; yalnız durum ilerler (`oneri` → `etkin` → `emekli`, ya da `reddedildi`). `onayla` tek işlemde
// eski etkini emekliye, öneriyi etkine taşır. Katalog boş başlar; bu dosya hiçbir varsayılan değer yazmaz.
import { randomBytes } from 'node:crypto';
import {
  FiyatGirdisiSemasi, FiyatTeklifiSemasi, KalibrasyonTaslagiSemasi, KatalogSemasi, type DuzeltmeEtiketi, type FiyatGirdisi,
  type FiyatKarariDurumu, type FiyatTeklifi, type KalibrasyonTaslagi, type Katalog, type MusteriSonucu,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import type { FiyatKarariKaydi } from './emsal.js';
import { girdiOzeti, katalogOzeti } from './ozet.js';

export type KatalogDurumu = 'oneri' | 'etkin' | 'emekli' | 'reddedildi';
export type KatalogKaynagi = 'kalibrasyon' | 'kalibrasyon_onerisi';

export interface KatalogKaydi {
  surum: number;
  durum: KatalogDurumu;
  kaynak: KatalogKaynagi;
  katalog: Katalog;
  ozet: string;
  approvalId: string | null;
  olusturmaAt: number;
  onayAt: number | null;
}

interface KatalogSatiri {
  surum: number; durum: KatalogDurumu; kaynak: KatalogKaynagi; icerik_json: string; icerik_ozeti: string;
  approval_id: string | null; olusturma_at: number; onay_at: number | null;
}

interface KararSatiri {
  ref: string; musteri_id: string; ust_teklif_id: string | null; katalog_surumu: number; kapsam_kaynagi: 'model' | 'form';
  girdi_json: string; sonuc_json: string; para_birimi: string; onerilen_kurus: number; onaylanan_kurus: number | null;
  duzeltme_etiketi: DuzeltmeEtiketi | null; durum: FiyatKarariDurumu; oneri_id: number | null; teklif_id: string | null;
  musteri_sonucu: MusteriSonucu | null; olusturma_at: number; karar_at: number | null; sonuc_at: number | null;
}

export interface KararAcGirdisi {
  musteriId: string;
  ustTeklifId: string | null;
  kapsamKaynagi: 'model' | 'form';
  girdi: FiyatGirdisi;
  sonuc: FiyatTeklifi;
}

/** Rastgele, sıra sızdırmayan karar bağı (Showcase `pricing_ref`). */
export const fiyatRefUret = (): string => `fk-${randomBytes(16).toString('hex')}`;

/** Eski biçimli (bant ve tarife alanı olmayan) katalog okunamaz: yok sayılır, yeni kalibrasyon ister. */
function katalogKaydi(s: KatalogSatiri | undefined): KatalogKaydi | null {
  if (s === undefined) return null;
  const katalog = KatalogSemasi.safeParse(JSON.parse(s.icerik_json));
  if (!katalog.success) return null;
  return {
    surum: s.surum, durum: s.durum, kaynak: s.kaynak, katalog: katalog.data, ozet: s.icerik_ozeti,
    approvalId: s.approval_id, olusturmaAt: s.olusturma_at, onayAt: s.onay_at,
  };
}

function kararKaydi(s: KararSatiri): FiyatKarariKaydi {
  return {
    ref: s.ref, musteriId: s.musteri_id, ustTeklifId: s.ust_teklif_id, katalogSurumu: s.katalog_surumu,
    kapsamKaynagi: s.kapsam_kaynagi, girdi: FiyatGirdisiSemasi.parse(JSON.parse(s.girdi_json)),
    sonuc: FiyatTeklifiSemasi.parse(JSON.parse(s.sonuc_json)), paraBirimi: s.para_birimi, onerilenKurus: s.onerilen_kurus,
    onaylananKurus: s.onaylanan_kurus, duzeltmeEtiketi: s.duzeltme_etiketi, durum: s.durum, oneriId: s.oneri_id,
    teklifId: s.teklif_id, musteriSonucu: s.musteri_sonucu, olusturmaAt: s.olusturma_at, kararAt: s.karar_at, sonucAt: s.sonuc_at,
  };
}

export class FiyatDepo {
  constructor(readonly db: Db) {}

  // Kalibrasyon taslağı (tek satır; kısmi olabilir).
  kalibrasyon(): KalibrasyonTaslagi | null {
    const s = this.db.get<{ girdi_json: string }>('SELECT girdi_json FROM fiyat_kalibrasyon WHERE id = 1');
    if (s === undefined) return null;
    const g = KalibrasyonTaslagiSemasi.safeParse(JSON.parse(s.girdi_json));
    return g.success ? g.data : null;
  }

  kalibrasyonYaz(taslak: KalibrasyonTaslagi, simdi: number): void {
    this.db.run(`INSERT INTO fiyat_kalibrasyon(id, girdi_json, guncelleme_at) VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET girdi_json = excluded.girdi_json, guncelleme_at = excluded.guncelleme_at`,
    JSON.stringify(KalibrasyonTaslagiSemasi.parse(taslak)), simdi);
  }

  // Katalog.
  etkin(): KatalogKaydi | null {
    return katalogKaydi(this.db.get<KatalogSatiri>("SELECT * FROM fiyat_katalogu WHERE durum = 'etkin'"));
  }

  oneri(): KatalogKaydi | null {
    return katalogKaydi(this.db.get<KatalogSatiri>("SELECT * FROM fiyat_katalogu WHERE durum = 'oneri'"));
  }

  katalog(surum: number): KatalogKaydi | null {
    return katalogKaydi(this.db.get<KatalogSatiri>('SELECT * FROM fiyat_katalogu WHERE surum = ?', surum));
  }

  sonrakiSurum(): number {
    return (this.db.get<{ m: number | null }>('SELECT MAX(surum) AS m FROM fiyat_katalogu')?.m ?? 0) + 1;
  }

  /**
   * Yeni öneri sürümü yazar (içerik değişmez). Açık öneri varsa önce `reddedildi` olur. Katalogun `surum` alanı
   * sonraki sürüme eşitlenir. Döner: yazılan kayıt.
   */
  oneriYaz(p: { katalog: Omit<Katalog, 'surum'> & { surum?: number }; kaynak: KatalogKaynagi; dayanak: unknown;
    approvalId: string | null; simdi: number }): KatalogKaydi {
    return this.db.tx(() => {
      this.db.run("UPDATE fiyat_katalogu SET durum = 'reddedildi' WHERE durum = 'oneri'");
      const surum = this.sonrakiSurum();
      const katalog = KatalogSemasi.parse({ ...p.katalog, surum });
      this.db.run(`INSERT INTO fiyat_katalogu(surum, durum, kaynak, para_birimi, icerik_json, icerik_ozeti, dayanak_json,
        approval_id, olusturma_at) VALUES (?, 'oneri', ?, ?, ?, ?, ?, ?, ?)`,
      surum, p.kaynak, katalog.paraBirimi, JSON.stringify(katalog), katalogOzeti(katalog), JSON.stringify(p.dayanak ?? null),
      p.approvalId, p.simdi);
      const yazilan = this.katalog(surum);
      if (yazilan === null) throw new Error('Katalog önerisi yazılamadı');
      return yazilan;
    });
  }

  /** Öneriyi etkin yapar (eski etkin emekli); öneri yoksa ya da sürüm uyuşmazsa false. */
  onayla(surum: number, simdi: number): boolean {
    return this.db.tx(() => {
      const o = this.oneri();
      if (o === null || o.surum !== surum) return false;
      this.db.run("UPDATE fiyat_katalogu SET durum = 'emekli' WHERE durum = 'etkin'");
      this.db.run("UPDATE fiyat_katalogu SET durum = 'etkin', onay_at = ? WHERE surum = ? AND durum = 'oneri'", simdi, surum);
      return true;
    });
  }

  /** Öneri reddedilir; etkin katalog değişmez. */
  reddet(surum: number): boolean {
    return this.db.run("UPDATE fiyat_katalogu SET durum = 'reddedildi' WHERE surum = ? AND durum = 'oneri'", surum).changes === 1;
  }

  // Kararlar.
  kararAc(p: KararAcGirdisi, simdi: number): FiyatKarariKaydi {
    const ref = fiyatRefUret();
    this.db.run(`INSERT INTO fiyat_karari(ref, musteri_id, ust_teklif_id, katalog_surumu, kapsam_kaynagi, girdi_json, girdi_ozeti,
      sonuc_json, para_birimi, onerilen_kurus, durum, olusturma_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'oneri', ?)`,
    ref, p.musteriId, p.ustTeklifId, p.sonuc.katalogSurumu, p.kapsamKaynagi, JSON.stringify(FiyatGirdisiSemasi.parse(p.girdi)),
    girdiOzeti(p.girdi), JSON.stringify(FiyatTeklifiSemasi.parse(p.sonuc)), p.sonuc.paraBirimi, p.sonuc.onerilenKurus, simdi);
    const k = this.karar(ref);
    if (k === null) throw new Error('Fiyat kararı yazılamadı');
    return k;
  }

  karar(ref: string): FiyatKarariKaydi | null {
    const s = this.db.get<KararSatiri>('SELECT * FROM fiyat_karari WHERE ref = ?', ref);
    return s === undefined ? null : kararKaydi(s);
  }

  /**
   * Aynı müşteri ve aynı girdi özetiyle teklife bağlanmamış karar: `oneri` ya da makbuzu beklenen/kesin retle
   * dönmüş `onaylandi` (kart tekrarını ve çift taslağı önler).
   */
  acikKarar(musteriId: string, girdi: FiyatGirdisi): FiyatKarariKaydi | null {
    const s = this.db.get<KararSatiri>(`SELECT * FROM fiyat_karari WHERE musteri_id = ? AND girdi_ozeti = ?
      AND (durum = 'oneri' OR (durum = 'onaylandi' AND teklif_id IS NULL)) ORDER BY id DESC LIMIT 1`, musteriId, girdiOzeti(girdi));
    return s === undefined ? null : kararKaydi(s);
  }

  oneriBagla(ref: string, oneriId: number): void {
    this.db.run('UPDATE fiyat_karari SET oneri_id = ? WHERE ref = ?', oneriId, ref);
  }

  /** `oneri` → `onaylandi`: onaylanan tutar ve (farklıysa) düzeltme etiketi. */
  kararOnayla(ref: string, p: { onaylananKurus: number; duzeltmeEtiketi: DuzeltmeEtiketi | null }, simdi: number): boolean {
    return this.db.run(`UPDATE fiyat_karari SET durum = 'onaylandi', onaylanan_kurus = ?, duzeltme_etiketi = ?, karar_at = ?
      WHERE ref = ? AND durum = 'oneri'`, p.onaylananKurus, p.duzeltmeEtiketi, simdi, ref).changes === 1;
  }

  /** Teklife bağlanmamış karar kapanır (`oneri` ya da teklif kimliği olmayan `onaylandi`). */
  kararReddet(ref: string, simdi: number): boolean {
    return this.db.run(`UPDATE fiyat_karari SET durum = 'reddedildi', karar_at = ?
      WHERE ref = ? AND (durum = 'oneri' OR (durum = 'onaylandi' AND teklif_id IS NULL))`, simdi, ref).changes === 1;
  }

  /** Makbuz geldi: `onaylandi` → `teklif_yazildi` ve Showcase teklif kimliği. */
  teklifYazildi(ref: string, teklifId: string): boolean {
    return this.db.run("UPDATE fiyat_karari SET durum = 'teklif_yazildi', teklif_id = ? WHERE ref = ? AND durum = 'onaylandi'",
      teklifId, ref).changes === 1;
  }

  sonucYaz(ref: string, sonuc: MusteriSonucu, simdi: number): boolean {
    return this.db.run(`UPDATE fiyat_karari SET musteri_sonucu = ?, sonuc_at = ? WHERE ref = ? AND teklif_id IS NOT NULL
      AND (musteri_sonucu IS NULL OR musteri_sonucu <> ?)`, sonuc, simdi, ref, sonuc).changes === 1;
  }

  /** Koşulları değişmiş kabul: sonuç düşer (emsal değil). */
  sonucSil(ref: string): boolean {
    return this.db.run('UPDATE fiyat_karari SET musteri_sonucu = NULL, sonuc_at = NULL WHERE ref = ? AND musteri_sonucu IS NOT NULL', ref)
      .changes === 1;
  }

  kararlar(p: { musteriId?: string | undefined; limit?: number | undefined } = {}): FiyatKarariKaydi[] {
    const limit = p.limit ?? -1;
    const satirlar = p.musteriId === undefined
      ? this.db.all<KararSatiri>('SELECT * FROM fiyat_karari ORDER BY olusturma_at DESC, id DESC LIMIT ?', limit)
      : this.db.all<KararSatiri>('SELECT * FROM fiyat_karari WHERE musteri_id = ? ORDER BY olusturma_at DESC, id DESC LIMIT ?',
        p.musteriId, limit);
    return satirlar.map(kararKaydi);
  }

  // Aylık tarama izi.
  taramaIzi(): { son_ay: string | null; son_tarama_at: number | null } {
    return this.db.get<{ son_ay: string | null; son_tarama_at: number | null }>(
      'SELECT son_ay, son_tarama_at FROM fiyat_kalibrasyon_durumu WHERE id = 1',
    ) ?? { son_ay: null, son_tarama_at: null };
  }

  taramaYaz(ay: string, simdi: number): void {
    this.db.run(`INSERT INTO fiyat_kalibrasyon_durumu(id, son_ay, son_tarama_at) VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET son_ay = excluded.son_ay, son_tarama_at = excluded.son_tarama_at`, ay, simdi);
  }
}
