// `proje_tahsilati` zinciri: ana teklif (yoksa site fiyat kartı + `showcase_ana_teklif`) → teklif kabul → proje taksit
// planı → ödenen her taksite "ödendi" → faturasızsa "fatura gerekmez". Zincir kaydı (işlem anahtarı → teklif, site
// kararı, taksit anahtarı → ödeme) ilk seçimde yerelde kalıcı yazılır; yeniden çağrı önce onu okur. Aynı müşteride tek
// zincir aynı anda çalışır. Para birimi TRY olmalı. Her yazımdan sonra eşitlenir; belirsiz yazımda durur.
import { createHash } from 'node:crypto';
import type { OneriDurumu, OneriGirdisi } from '@ofis/contracts';
import { z } from 'zod';
import { SiteFiyatDepo } from '../fiyat/siteDepo.js';
import type { OdemeYansimaSatiri, TeklifYansimaSatiri } from '../musteri/depo.js';
import type { ProjeTahsilatiGirdisi } from './semalar.js';
import { FinansHatasi, type FinansServisleri } from './tipler.js';
import type { FinansYazici, YazimKapsami, YazimSonucu } from './yazim.js';

export const FATURASIZ_GEREKCE = 'Geçmiş proje tahsilatı; fatura kesilmedi';
/** Site kararı etiketi 200 karakterle sınırlı. */
const ETIKET_AZAMI = 200;
const KAYIT_TURU = 'finans_zincir';

export type ZincirAdimAdi = 'teklif' | 'kabul' | 'taksit' | 'odendi' | 'fatura_gerekmez';

export interface ZincirAdimi {
  adim: ZincirAdimAdi;
  durum: YazimSonucu['durum'] | 'var';
  oneriId?: number;
  odemeId?: string;
}

export interface ZincirRaporu {
  durum: 'tamam' | 'durdu' | 'kart_bekliyor';
  islemAnahtari: string;
  teklifId: string | null;
  adimlar: ZincirAdimi[];
  neden?: string;
  mesaj?: string;
  /** Belirsiz teklif seçiminde aday teklif kimlikleri. */
  adaylar?: string[];
}

const KayitSemasi = z.object({
  teklifId: z.string().optional(),
  kararRef: z.string().optional(),
  /** Taksit anahtarı → ödeme kimliği (taksit makbuzundan). */
  odemeler: z.record(z.string(), z.string()).optional(),
});
type ZincirKaydi = z.infer<typeof KayitSemasi>;
const TaksitMakbuzu = z.object({ makbuz: z.object({ result: z.object({ payments: z.array(z.object({ key: z.string(), id: z.string() })) }) }) });

class Dur extends Error {
  constructor(readonly neden: string, mesaj: string, readonly kart = false) {
    super(mesaj);
  }
}

const anahtar = (i: number): string => `taksit-${String(i + 1).padStart(2, '0')}`;

/** Verilmezse girdiden türeyen kararlı işlem anahtarı (başlık, toplam, taksit vade/tutar). */
export function islemAnahtari(p: ProjeTahsilatiGirdisi): string {
  if (p.islemAnahtari !== undefined) return p.islemAnahtari;
  const oz = JSON.stringify([p.baslik.trim().toLowerCase(), p.toplamKurus, p.taksitler.map((k) => [k.vade, k.tutarKurus])]);
  return `t-${createHash('sha256').update(oz).digest('hex').slice(0, 24)}`;
}

/** Müşteri başına sıralı zincir (süreç içi; host tek süreçtir). */
const KILITLER = new Map<string, Promise<unknown>>();
async function kilitle<T>(musteriId: string, is: () => Promise<T>): Promise<T> {
  const onceki = KILITLER.get(musteriId) ?? Promise.resolve();
  const sonuc = onceki.then(is, is);
  const kuyruk = sonuc.then(() => undefined, () => undefined);
  KILITLER.set(musteriId, kuyruk);
  try {
    return await sonuc;
  } finally {
    if (KILITLER.get(musteriId) === kuyruk) KILITLER.delete(musteriId);
  }
}

export class ProjeTahsilatZinciri {
  constructor(private readonly s: FinansServisleri, private readonly yazici: FinansYazici) {}

  calistir(p: ProjeTahsilatiGirdisi): Promise<ZincirRaporu> {
    return kilitle(p.musteriId.toLowerCase(), () => this.#calistir(p));
  }

  async #calistir(p: ProjeTahsilatiGirdisi): Promise<ZincirRaporu> {
    const r: ZincirRaporu = { durum: 'durdu', islemAnahtari: islemAnahtari(p), teklifId: null, adimlar: [] };
    const m = this.s.musteri.depo.musteri(p.musteriId);
    if (m === null || m.silindi_at !== null) throw new FinansHatasi('musteri_yok', 'Müşteri yansımada yok');
    const kapsam: YazimKapsami = { musteriId: p.musteriId, hedefMusteri: p.musteriId };
    try {
      const teklifId = await this.#teklif(p, r, kapsam);
      r.teklifId = teklifId;
      await this.#kabul(p, teklifId, r, kapsam);
      const odemeler = await this.#taksit(p, teklifId, r, kapsam);
      for (const [i, k] of p.taksitler.entries()) {
        const o = odemeler[i];
        if (k.odendi === undefined || o === undefined || o.durum === 'odendi') continue;
        const odendi = k.odendi;
        await this.#yaz(r, 'odendi', kapsam, () => this.s.islemAc({
          tur: 'odeme_odendi', odemeId: o.id, tarih: odendi.tarih, dekont: odendi.dekont ?? null,
        }).oneriId, o.id);
      }
      if (p.faturali !== true) await this.#faturasiz(p, odemeler, r, kapsam);
      r.durum = 'tamam';
    } catch (hata) {
      if (hata instanceof Dur) {
        r.durum = hata.kart ? 'kart_bekliyor' : 'durdu';
        r.neden = hata.neden;
        r.mesaj = hata.message;
        return r;
      }
      const kod = typeof hata === 'object' && hata !== null && 'kod' in hata && typeof hata.kod === 'string' ? hata.kod : null;
      if (kod === null) throw hata;
      r.neden = kod === 'makbuz_bekliyor' ? 'bekleyen_makbuz' : kod;
      r.mesaj = hata instanceof Error ? hata.message.slice(0, 300) : '';
    }
    return r;
  }

  #kayitHedefi(p: ProjeTahsilatiGirdisi): string {
    return `${p.musteriId.toLowerCase()}:${islemAnahtari(p)}`;
  }

  #kayit(p: ProjeTahsilatiGirdisi): ZincirKaydi {
    const s = this.s.db.get<{ data_json: string }>('SELECT data_json FROM env_snapshot WHERE kind = ? AND target = ?',
      KAYIT_TURU, this.#kayitHedefi(p));
    try {
      return s === undefined ? {} : KayitSemasi.safeParse(JSON.parse(s.data_json)).data ?? {};
    } catch {
      return {};
    }
  }

  #kaydet(p: ProjeTahsilatiGirdisi, ek: ZincirKaydi): void {
    const yeni = { ...this.#kayit(p), ...ek };
    this.s.db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES (?, ?, ?, ?)
      ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at, data_json = excluded.data_json`,
    KAYIT_TURU, this.#kayitHedefi(p), this.s.saat(), JSON.stringify(yeni));
  }

  /** Yazar ve eşitler; uygulanmadıysa zincir durur (kart bekliyor, makbuz bekliyor ya da hata). */
  async #yaz(r: ZincirRaporu, adim: ZincirAdimAdi, kapsam: YazimKapsami, ac: () => number, odemeId?: string, girdi?: OneriGirdisi): Promise<number> {
    const y = await this.yazici.yaz(ac, { kapsam, ...(girdi === undefined ? {} : { girdi }) });
    r.adimlar.push({ adim, durum: y.durum, oneriId: y.oneriId, ...(odemeId === undefined ? {} : { odemeId }) });
    this.#sonuc(y);
    await this.#tazele();
    return y.oneriId;
  }

  #sonuc(y: YazimSonucu): void {
    if (y.durum === 'uygulandi') return;
    if (y.durum === 'kart_acildi') throw new Dur('onay_bekliyor', 'Kart açıldı; kullanıcı onaylayınca aracı yeniden çağır', true);
    if (y.durum === 'kart_acilmadi') throw new Dur('kart_acilmadi', y.mesaj ?? 'Kart açılmadı');
    if (y.durum === 'bekleyen_makbuz') throw new Dur('bekleyen_makbuz', 'Yazımın sonucu belirsiz; Onay kutusunda makbuz alınmalı');
    throw new Dur(y.hata ?? 'uygulanamadi', y.mesaj ?? 'Kart uygulanmadı');
  }

  async #tazele(): Promise<void> {
    const an = this.s.saat();
    await this.s.musteri.esitleTaze().catch(() => undefined);
    const c = this.s.musteri.depo.durum().cekildi_at;
    if (c === null || c < an) throw new Dur('yansima_eski', 'Yazım tamam ama yansıma eşitlenemedi; biraz sonra aracı yeniden çağır');
  }

  #kartDurumu(oneriId: number): { durum: OneriDurumu; bekleyen_makbuz: number } | null {
    return this.s.db.get<{ durum: OneriDurumu; bekleyen_makbuz: number }>(
      'SELECT durum, bekleyen_makbuz FROM musteri_oneri WHERE id = ?', oneriId) ?? null;
  }

  #odemesiVar(teklifId: string): boolean {
    return this.s.db.get('SELECT 1 AS v FROM odeme_yansima WHERE teklif_id = ? AND silindi_at IS NULL LIMIT 1', teklifId) !== undefined;
  }

  /** Müşterinin silinmemiş TRY teklifi; değilse zincir yazmadan durur. */
  #gecerliTeklif(p: ProjeTahsilatiGirdisi, id: string): TeklifYansimaSatiri {
    const t = this.s.musteri.depo.teklif(id);
    if (t === null || t.silindi_at !== null || t.musteri_id !== p.musteriId) throw new Dur('teklif_yok', 'Teklif bu müşteride yok');
    if (t.para_birimi !== 'TRY') throw new Dur('para_birimi', 'Teklif TRY değil; tahsilat TL kuruş olarak yazılır');
    return t;
  }

  /** Teklif: zincir kaydı, verilen teklif, ödemesiz kabul edilmiş TRY ana teklif ya da yeni ana teklif. */
  async #teklif(p: ProjeTahsilatiGirdisi, r: ZincirRaporu, kapsam: YazimKapsami): Promise<string> {
    const kayit = this.#kayit(p);
    if (p.teklifId !== undefined && kayit.teklifId !== undefined && kayit.teklifId !== p.teklifId) {
      throw new Dur('islem_cakisiyor', 'Bu işlem anahtarı başka teklife bağlı');
    }
    const bilinen = p.teklifId ?? kayit.teklifId;
    if (bilinen !== undefined) {
      const t = this.#gecerliTeklif(p, bilinen);
      this.#kaydet(p, { teklifId: t.id });
      r.adimlar.push({ adim: 'teklif', durum: 'var' });
      return t.id;
    }
    if (kayit.kararRef !== undefined) return this.#kararla(p, r, kapsam, kayit.kararRef);
    const adaylar = this.s.musteri.depo.teklifler(p.musteriId)
      .filter((t) => t.silindi_at === null && t.tur === 'ana' && t.durum === 'kabul' && !this.#odemesiVar(t.id));
    const esit = adaylar.filter((t) => t.toplam_kurus === p.toplamKurus && t.para_birimi === 'TRY');
    const [tek] = esit;
    if (esit.length === 1 && tek !== undefined) {
      this.#kaydet(p, { teklifId: tek.id });
      r.adimlar.push({ adim: 'teklif', durum: 'var' });
      return tek.id;
    }
    if (adaylar.length > 0) {
      r.adaylar = adaylar.map((t) => t.id);
      throw new Dur('teklif_belirsiz', 'Ödemesiz kabul edilmiş ana teklif var; teklifId ver ya da kullanıcıya sor');
    }
    let ref: string | null = null;
    await this.#anaTeklifYaz(p, r, kapsam, () => {
      const s = this.s.siteKartAc({
        musteriId: p.musteriId, etiket: p.baslik.slice(0, ETIKET_AZAMI), backend: 'yok', kaynak: 'model', kalemler: [],
      });
      if (s.tur === 'kalibrasyon_gerekli') throw new FinansHatasi('kalibrasyon_gerekli', 'Fiyat kataloğu kalibre edilmemiş');
      ref = this.s.db.get<{ ref: string }>('SELECT ref FROM site_fiyat_karari WHERE oneri_id = ?', s.oneriId)?.ref ?? null;
      if (ref !== null) this.#kaydet(p, { kararRef: ref });
      return s.oneriId;
    });
    if (ref === null) throw new Dur('kart_yok', 'Site fiyat kararı bulunamadı');
    return this.#bagliTeklif(p, ref);
  }

  /** Önceki çağrının site kararı: teklif bağlıysa onu, değilse açık kartı sürdürür. */
  async #kararla(p: ProjeTahsilatiGirdisi, r: ZincirRaporu, kapsam: YazimKapsami, ref: string): Promise<string> {
    const karar = new SiteFiyatDepo(this.s.db).al(ref);
    if (karar === null || karar.durum === 'reddedildi') throw new Dur('kart_kapali', 'Site fiyat kararı yok ya da reddedildi');
    const bagli = karar.teklifId ?? this.s.musteri.depo.teklifFiyatRefIle(ref)?.id ?? null;
    if (bagli !== null) {
      r.adimlar.push({ adim: 'teklif', durum: 'var' });
      return this.#bagliTeklif(p, ref, bagli);
    }
    if (karar.oneriId === null) throw new Dur('kart_yok', 'Site fiyat kararının kartı yok');
    const k = this.#kartDurumu(karar.oneriId);
    if (k?.durum === 'uygulaniyor' || k?.bekleyen_makbuz === 1) throw new Dur('bekleyen_makbuz', 'Ana teklif yazımının makbuzu bekleniyor');
    if (k?.durum === 'uygulandi') throw new Dur('yansima_eski', 'Ana teklif yazıldı ama yansımada yok; eşitleyip yeniden çağır');
    if (k?.durum !== 'acik' && k?.durum !== 'onay_bekliyor') throw new Dur('kart_kapali', 'Site fiyat kartı kapalı');
    const oneriId = karar.oneriId;
    await this.#anaTeklifYaz(p, r, kapsam, () => oneriId);
    return this.#bagliTeklif(p, ref);
  }

  async #anaTeklifYaz(p: ProjeTahsilatiGirdisi, r: ZincirRaporu, kapsam: YazimKapsami, ac: () => number): Promise<void> {
    await this.#yaz(r, 'teklif', kapsam, ac, undefined, {
      eylem: 'showcase_ana_teklif', tutar: p.toplamKurus, faturali: p.faturali === true, baslik: p.baslik, gecerlilik: null,
    });
  }

  #bagliTeklif(p: ProjeTahsilatiGirdisi, ref: string, bilinen?: string): string {
    const id = bilinen ?? new SiteFiyatDepo(this.s.db).al(ref)?.teklifId ?? this.s.musteri.depo.teklifFiyatRefIle(ref)?.id ?? null;
    if (id === null) throw new Dur('yansima_eski', 'Ana teklif yazıldı ama yansımada yok; eşitleyip yeniden çağır');
    const t = this.#gecerliTeklif(p, id);
    this.#kaydet(p, { teklifId: t.id });
    return t.id;
  }

  async #kabul(p: ProjeTahsilatiGirdisi, teklifId: string, r: ZincirRaporu, kapsam: YazimKapsami): Promise<void> {
    const t = this.#gecerliTeklif(p, teklifId);
    const set = {
      ...(t.durum === 'kabul' ? {} : { durum: 'kabul' as const }),
      ...(t.toplam_kurus === p.toplamKurus ? {} : { toplamKurus: p.toplamKurus }),
    };
    if (Object.keys(set).length === 0) {
      r.adimlar.push({ adim: 'kabul', durum: 'var' });
      return;
    }
    await this.#yaz(r, 'kabul', kapsam, () => this.s.islemAc({ tur: 'teklif_duzeltme', teklifId, set }).oneriId);
  }

  /** Taksit planı yoksa yazar; eşleme taksit makbuzundaki anahtar → ödeme; yoksa yalnız tekil vade + tutar eşleşmesi. */
  async #taksit(p: ProjeTahsilatiGirdisi, teklifId: string, r: ZincirRaporu, kapsam: YazimKapsami): Promise<OdemeYansimaSatiri[]> {
    const bagli = (): OdemeYansimaSatiri[] => this.s.musteri.depo.odemeler(p.musteriId)
      .filter((o) => o.teklif_id === teklifId && o.silindi_at === null);
    if (bagli().length === 0) {
      const oneriId = await this.#yaz(r, 'taksit', kapsam, () => this.s.islemAc({
        tur: 'proje_taksidi', teklifId, toplamKurus: p.toplamKurus,
        taksitler: p.taksitler.map((k, i) => ({ anahtar: anahtar(i), tutarKurus: k.tutarKurus, vade: k.vade, aciklama: null })),
      }).oneriId);
      const m = this.s.db.get<{ sonuc_json: string | null }>('SELECT sonuc_json FROM musteri_oneri WHERE id = ?', oneriId);
      try {
        const makbuz = TaksitMakbuzu.safeParse(JSON.parse(m?.sonuc_json ?? 'null'));
        if (makbuz.success) this.#kaydet(p, { odemeler: Object.fromEntries(makbuz.data.makbuz.result.payments.map((x) => [x.key, x.id])) });
      } catch {
        // Makbuz okunamazsa yalnız tekil eşleşme kullanılır.
      }
    } else {
      r.adimlar.push({ adim: 'taksit', durum: 'var' });
    }
    const liste = bagli();
    const harita = this.#kayit(p).odemeler;
    return p.taksitler.map((k, i) => {
      const id = harita?.[anahtar(i)];
      const o = id === undefined
        ? (() => {
          const adaylar = liste.filter((x) => x.vade === k.vade && x.tutar_kurus === k.tutarKurus);
          const ayni = p.taksitler.filter((y) => y.vade === k.vade && y.tutarKurus === k.tutarKurus).length;
          return adaylar.length === 1 && ayni === 1 ? adaylar[0] : undefined;
        })()
        : liste.find((x) => x.id === id);
      if (o === undefined) throw new Dur('taksit_eslesmedi', 'Teklifin ödemeleri taksitlerle tekil eşleşmiyor; kullanıcıya sor');
      return o;
    });
  }

  async #faturasiz(p: ProjeTahsilatiGirdisi, odemeler: readonly OdemeYansimaSatiri[], r: ZincirRaporu, kapsam: YazimKapsami): Promise<void> {
    for (const [i, k] of p.taksitler.entries()) {
      const id = odemeler[i]?.id;
      const o = k.odendi === undefined || id === undefined ? null : this.s.musteri.depo.odeme(id);
      if (o === null || o.durum !== 'odendi' || o.fatura_muaf_gerekce !== null || o.fatura_id !== null) continue;
      const y = await this.yazici.faturaGerekmez(o.id, FATURASIZ_GEREKCE, kapsam);
      r.adimlar.push({ adim: 'fatura_gerekmez', durum: y.durum, oneriId: y.oneriId, odemeId: o.id });
      this.#sonuc(y);
      await this.#tazele();
    }
  }
}
