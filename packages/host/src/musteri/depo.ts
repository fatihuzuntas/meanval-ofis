// Müşteri yansıması deposu (göç 017). `kesitUygula` tek işlemde çalışır: aynı hedef + aynı içerik özetinde
// yalnız zaman ilerler; değilse yeni nesil yazılır ve bu nesilde gelmeyen satırlar `silindi_at` alır.
// Hedef (CRM adresi) değiştiyse eski hedefin satırları aynı işlemde silinir: başka kaynağın kaydı "kaynakta
// silindi" diye görünmez. Yarıda kesilen işlem tümüyle geri alınır, eski nesil kalır.
import type { OdemeTuru } from '@ofis/contracts';
import type { Db, SqlGirdi } from '../db.js';
import type { ShowcaseKesit } from '../showcase/kesitSemasi.js';

export interface YansimaDurumu {
  nesil: number;
  hedef: string | null;
  kesit_at: number | null;
  cekildi_at: number | null;
  icerik_ozeti: string | null;
  son_deneme_at: number | null;
  son_hata_kodu: string | null;
  sonraki_izinli_at: number | null;
  /** Son uygulanan kesitin `schema_version` değeri; göç 020 öncesi NULL. */
  kesit_surumu: number | null;
}

interface Iz {
  nesil: number;
  cekildi_at: number;
  silindi_at: number | null;
}

export interface MusteriYansimaSatiri extends Iz {
  id: string; slug: string | null; ad: string; sirket: string | null; durum: string; iliski: string | null;
  arsiv_at: number | null; olusturma_at: number | null; guncelleme_at: number | null;
  /** Kesit v2; v1'de null. */
  revizyon: number | null;
  ucret_erteleme_bitis: string | null; ucret_erteleme_gerekce: string | null;
}

export interface HizmetYansimaSatiri extends Iz {
  id: string; musteri_id: string; tur: string; etiket: string | null; saglayici: string | null;
  donem_baslangic: string | null; donem_bitis: string; donem_yil: number; tutar_kurus: number | null;
  para_birimi: string; hesap_sahibi: string; odeyen: string; yansitma: string; aktif: number;
  olusturma_at: number | null; guncelleme_at: number | null;
  /** Kesit v2 alanları; v1'de null. */
  revizyon: number | null; tanimlayici: string | null; bitis_kaynagi: string | null; bitis_dogrulama_at: number | null;
  kok_tarih: string | null; dahil_bitis: string | null;
}

export interface OdemeYansimaSatiri extends Iz {
  id: string; musteri_id: string; hizmet_id: string | null; aciklama: string; durum: string; vade: string;
  odeme_tarihi: string | null; tutar_kurus: number | null; para_birimi: string; olusturma_at: number | null;
  tur: OdemeTuru | null; donem_baslangic: string | null; donem_bitis: string | null;
  revizyon: number | null; bolunen_id: string | null; tahsilat_ref: string | null;
  /** Kesit v4; eskide null. */
  fatura_id: string | null; fatura_muaf_gerekce: string | null; fatura_muaf_at: number | null;
  /** Kesit v5 (göç 023); eskide null. */
  teklif_id: string | null;
  /**
   * Kesit v6 TL tahsilatı (göç 025): alınan tutar, para birimi, kur (10^4), bülten günü, kaynak; eskide null.
   * Depodan okunan satırda hep vardır; isteğe bağlı olması elle kurulan eski satır nesneleri içindir.
   */
  tahsil_kurus?: number | null; tahsil_para?: string | null; kur_e4?: number | null; kur_gunu?: string | null;
  kur_kaynagi?: 'tcmb_satis' | 'elle' | null;
}

/** Kesit v4 faturası (göç 022). */
export interface FaturaYansimaSatiri extends Iz {
  id: string; musteri_id: string; tur: string; durum: string; belge_no: string | null; belge_tarihi: string | null;
  ettn: string | null; para_birimi: string; toplam_kurus: number; kdv_orani_bp: number | null; kdv_kurus: number | null;
  not_metni: string | null; revizyon: number; iptal_at: number | null; iptal_gerekce: string | null;
  olusturma_at: number | null; guncelleme_at: number | null;
}

export interface TeklifYansimaSatiri extends Iz {
  id: string; musteri_id: string; baslik: string; durum: string; toplam_kurus: number | null; para_birimi: string;
  gecerlilik: string | null; olusturma_at: number | null; guncelleme_at: number | null;
  /** Kesit v5 (göç 023); eskide null. */
  tur: string | null; ust_teklif_id: string | null; fiyat_ref: string | null; revizyon: number | null;
}

export interface UygulamaSonucu {
  nesil: number;
  degisti: boolean;
}

const TABLOLAR = ['musteri_yansima', 'hizmet_yansima', 'odeme_yansima', 'teklif_yansima', 'fatura_yansima'] as const;
const IZ = ['nesil', 'cekildi_at', 'silindi_at'];

const ms = (an: string | null): number | null => (an === null ? null : Date.parse(an));

/** Tabloya özgü sütunlar + iz sütunları için `INSERT … ON CONFLICT(id) DO UPDATE` metni. */
function upsertSql(tablo: string, sutunlar: readonly string[]): string {
  const hepsi = [...sutunlar, ...IZ];
  const guncelle = hepsi.filter((s) => s !== 'id').map((s) => `${s} = excluded.${s}`).join(', ');
  return `INSERT INTO ${tablo}(${hepsi.join(', ')}) VALUES (${hepsi.map(() => '?').join(', ')})
    ON CONFLICT(id) DO UPDATE SET ${guncelle}`;
}

const MUSTERI_SUTUNLARI = [
  'id', 'slug', 'ad', 'sirket', 'durum', 'iliski', 'arsiv_at', 'olusturma_at', 'guncelleme_at', 'revizyon',
  'ucret_erteleme_bitis', 'ucret_erteleme_gerekce',
];
const HIZMET_SUTUNLARI = [
  'id', 'musteri_id', 'tur', 'etiket', 'saglayici', 'donem_baslangic', 'donem_bitis', 'donem_yil', 'tutar_kurus',
  'para_birimi', 'hesap_sahibi', 'odeyen', 'yansitma', 'aktif', 'olusturma_at', 'guncelleme_at',
  'revizyon', 'tanimlayici', 'bitis_kaynagi', 'bitis_dogrulama_at', 'kok_tarih', 'dahil_bitis',
];
const ODEME_SUTUNLARI = [
  'id', 'musteri_id', 'hizmet_id', 'aciklama', 'durum', 'vade', 'odeme_tarihi', 'tutar_kurus', 'para_birimi', 'olusturma_at',
  'tur', 'donem_baslangic', 'donem_bitis', 'revizyon', 'bolunen_id', 'tahsilat_ref',
  'fatura_id', 'fatura_muaf_gerekce', 'fatura_muaf_at', 'teklif_id',
  'tahsil_kurus', 'tahsil_para', 'kur_e4', 'kur_gunu', 'kur_kaynagi',
];
const TEKLIF_SUTUNLARI = [
  'id', 'musteri_id', 'baslik', 'durum', 'toplam_kurus', 'para_birimi', 'gecerlilik', 'olusturma_at', 'guncelleme_at',
  'tur', 'ust_teklif_id', 'fiyat_ref', 'revizyon',
];
const FATURA_SUTUNLARI = [
  'id', 'musteri_id', 'tur', 'durum', 'belge_no', 'belge_tarihi', 'ettn', 'para_birimi', 'toplam_kurus', 'kdv_orani_bp',
  'kdv_kurus', 'not_metni', 'revizyon', 'iptal_at', 'iptal_gerekce', 'olusturma_at', 'guncelleme_at',
];

export class MusteriDepo {
  constructor(readonly db: Db) {}

  durum(): YansimaDurumu {
    return this.db.get<YansimaDurumu>(
      `SELECT nesil, hedef, kesit_at, cekildi_at, icerik_ozeti, son_deneme_at, son_hata_kodu, sonraki_izinli_at,
        kesit_surumu FROM yansima_durumu WHERE id = 1`,
    ) ?? {
      nesil: 0, hedef: null, kesit_at: null, cekildi_at: null, icerik_ozeti: null,
      son_deneme_at: null, son_hata_kodu: null, sonraki_izinli_at: null, kesit_surumu: null,
    };
  }

  /** Başarısız deneme: veri ve nesil değişmez; yalnız hata kodu ve bekleme yazılır. */
  hataYaz(kod: string, simdi: number, sonrakiIzinliAt: number | null): void {
    this.db.run(
      `INSERT INTO yansima_durumu(id, son_deneme_at, son_hata_kodu, sonraki_izinli_at) VALUES (1, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET son_deneme_at = excluded.son_deneme_at, son_hata_kodu = excluded.son_hata_kodu,
        sonraki_izinli_at = excluded.sonraki_izinli_at`,
      simdi, kod, sonrakiIzinliAt,
    );
  }

  /** Hedef değişti: eski hedefin 429 beklemesi yeni hedefi bekletmez. */
  beklemeSil(): void {
    this.db.run('UPDATE yansima_durumu SET sonraki_izinli_at = NULL WHERE id = 1');
  }

  kesitUygula(kesit: ShowcaseKesit, hedef: string, simdi: number): UygulamaSonucu {
    return this.db.tx(() => {
      const d = this.durum();
      const kesitAt = ms(kesit.snapshot_at);
      if (d.icerik_ozeti === kesit.content_hash && d.hedef === hedef && d.nesil > 0 && d.kesit_surumu === kesit.schema_version) {
        this.#durumYaz({ ...d, kesit_at: kesitAt, cekildi_at: simdi, kesit_surumu: kesit.schema_version }, simdi);
        return { nesil: d.nesil, degisti: false };
      }
      if (d.hedef !== null && d.hedef !== hedef) {
        for (const tablo of TABLOLAR) this.db.run(`DELETE FROM ${tablo}`);
      }
      const yeni = d.nesil + 1;
      const iz: SqlGirdi[] = [yeni, simdi, null];
      this.#yaz('musteri_yansima', MUSTERI_SUTUNLARI, kesit.customers.map((m) => [
        m.id, m.slug, m.name, m.company, m.status, m.relationship, ms(m.archived_at), ms(m.created_at), ms(m.updated_at),
        m.revision, m.annual_fee_deferred_until, m.annual_fee_deferral_reason,
      ]), iz);
      this.#yaz('hizmet_yansima', HIZMET_SUTUNLARI, kesit.services.map((h) => [
        h.id, h.customer_id, h.type, h.label, h.provider, h.period_start, h.period_end, h.period_years, h.amount_minor,
        h.currency, h.account_owner, h.payer, h.charge_mode, h.is_active ? 1 : 0, ms(h.created_at), ms(h.updated_at),
        h.revision, h.identifier, h.expiry_source, ms(h.expiry_verified_at), h.anchor_date, h.included_until,
      ]), iz);
      this.#yaz('odeme_yansima', ODEME_SUTUNLARI, kesit.payments.map((o) => [
        o.id, o.customer_id, o.service_id, o.description, o.status, o.due_date, o.paid_date, o.amount_minor,
        o.currency, ms(o.created_at), o.kind, o.period_start, o.period_end, o.revision, o.split_from_id, o.collection_ref,
        o.invoice_id ?? null, o.invoice_exempt_reason ?? null, ms(o.invoice_exempt_at ?? null), o.proposal_id ?? null,
        o.settled_minor ?? null, o.settled_currency ?? null, o.fx_rate_e4 ?? null, o.fx_rate_date ?? null, o.fx_source ?? null,
      ]), iz);
      this.#yaz('teklif_yansima', TEKLIF_SUTUNLARI, kesit.proposals.map((t) => [
        t.id, t.customer_id, t.title, t.status, t.total_minor, t.currency, t.valid_until, ms(t.created_at), ms(t.updated_at),
        t.kind ?? null, t.parent_proposal_id ?? null, t.pricing_ref ?? null, t.revision ?? null,
      ]), iz);
      this.#yaz('fatura_yansima', FATURA_SUTUNLARI, (kesit.invoices ?? []).map((f) => [
        f.id, f.customer_id, f.type, f.status, f.invoice_no, f.invoice_date, f.ettn, f.currency, f.total_minor, f.vat_rate_bp,
        f.vat_amount_minor, f.note, f.revision, ms(f.cancelled_at), f.cancel_reason, ms(f.created_at), ms(f.updated_at),
      ]), iz);
      for (const tablo of TABLOLAR) {
        this.db.run(`UPDATE ${tablo} SET silindi_at = ? WHERE nesil < ? AND silindi_at IS NULL`, simdi, yeni);
      }
      this.#durumYaz({ ...d, nesil: yeni, hedef, kesit_at: kesitAt, cekildi_at: simdi, icerik_ozeti: kesit.content_hash,
        kesit_surumu: kesit.schema_version }, simdi);
      return { nesil: yeni, degisti: true };
    });
  }

  musteriler(): MusteriYansimaSatiri[] {
    return this.db.all<MusteriYansimaSatiri>('SELECT * FROM musteri_yansima ORDER BY id');
  }

  musteri(id: string): MusteriYansimaSatiri | null {
    return this.db.get<MusteriYansimaSatiri>('SELECT * FROM musteri_yansima WHERE id = ?', id) ?? null;
  }

  hizmetler(musteriId?: string): HizmetYansimaSatiri[] {
    return musteriId === undefined
      ? this.db.all<HizmetYansimaSatiri>('SELECT * FROM hizmet_yansima ORDER BY donem_bitis, id')
      : this.db.all<HizmetYansimaSatiri>('SELECT * FROM hizmet_yansima WHERE musteri_id = ? ORDER BY donem_bitis, id', musteriId);
  }

  hizmet(id: string): HizmetYansimaSatiri | null {
    return this.db.get<HizmetYansimaSatiri>('SELECT * FROM hizmet_yansima WHERE id = ?', id) ?? null;
  }

  odemeler(musteriId?: string): OdemeYansimaSatiri[] {
    return musteriId === undefined
      ? this.db.all<OdemeYansimaSatiri>('SELECT * FROM odeme_yansima ORDER BY vade, id')
      : this.db.all<OdemeYansimaSatiri>('SELECT * FROM odeme_yansima WHERE musteri_id = ? ORDER BY vade, id', musteriId);
  }

  odeme(id: string): OdemeYansimaSatiri | null {
    return this.db.get<OdemeYansimaSatiri>('SELECT * FROM odeme_yansima WHERE id = ?', id) ?? null;
  }

  teklifler(musteriId: string): TeklifYansimaSatiri[] {
    return this.db.all<TeklifYansimaSatiri>(
      'SELECT * FROM teklif_yansima WHERE musteri_id = ? ORDER BY olusturma_at DESC, id', musteriId,
    );
  }

  teklif(id: string): TeklifYansimaSatiri | null {
    return this.db.get<TeklifYansimaSatiri>('SELECT * FROM teklif_yansima WHERE id = ?', id) ?? null;
  }

  /** Fiyat kararı bağıyla (`pricing_ref`) kaynakta duran teklif. */
  teklifFiyatRefIle(ref: string): TeklifYansimaSatiri | null {
    return this.db.get<TeklifYansimaSatiri>(
      'SELECT * FROM teklif_yansima WHERE fiyat_ref = ? AND silindi_at IS NULL ORDER BY id LIMIT 1', ref,
    ) ?? null;
  }

  faturalar(musteriId?: string): FaturaYansimaSatiri[] {
    return musteriId === undefined
      ? this.db.all<FaturaYansimaSatiri>('SELECT * FROM fatura_yansima ORDER BY id')
      : this.db.all<FaturaYansimaSatiri>(
        "SELECT * FROM fatura_yansima WHERE musteri_id = ? ORDER BY COALESCE(belge_tarihi, '9999') DESC, id", musteriId,
      );
  }

  fatura(id: string): FaturaYansimaSatiri | null {
    return this.db.get<FaturaYansimaSatiri>('SELECT * FROM fatura_yansima WHERE id = ?', id) ?? null;
  }

  #yaz(tablo: string, sutunlar: readonly string[], satirlar: readonly SqlGirdi[][], iz: readonly SqlGirdi[]): void {
    const sql = upsertSql(tablo, sutunlar);
    for (const s of satirlar) this.db.run(sql, ...s, ...iz);
  }

  #durumYaz(d: YansimaDurumu, simdi: number): void {
    this.db.run(
      `INSERT INTO yansima_durumu(id, nesil, hedef, kesit_at, cekildi_at, icerik_ozeti, son_deneme_at, son_hata_kodu,
        sonraki_izinli_at, kesit_surumu) VALUES (1, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)
        ON CONFLICT(id) DO UPDATE SET nesil = excluded.nesil, hedef = excluded.hedef, kesit_at = excluded.kesit_at,
        cekildi_at = excluded.cekildi_at, icerik_ozeti = excluded.icerik_ozeti, son_deneme_at = excluded.son_deneme_at,
        son_hata_kodu = NULL, sonraki_izinli_at = NULL, kesit_surumu = excluded.kesit_surumu`,
      d.nesil, d.hedef, d.kesit_at, d.cekildi_at, d.icerik_ozeti, simdi, d.kesit_surumu,
    );
  }
}
