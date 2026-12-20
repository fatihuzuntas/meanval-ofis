// Showcase defter yazma istemcisi (SÖZLEŞME-W, fatura uçları SÖZLEŞME-F, teklif uçları SÖZLEŞME-P): POST uçları, yalnız `ofis.showcase.defterYazma` token'ı.
// Sonuç ve `belirsiz` kuralları `istemci.ts` ile aynı: gönderildiği kesin olmayan ağ hatası, 5xx ve makbuz
// uyuşmazlığı belirsizdir (aynı anahtarla yeniden sorulur). Gövde, token ve müşteri verisi hata kaydına girmez.
import type { TeklifTuru } from '@ofis/contracts';
import type { z } from 'zod';
import { AgHatasi, type FetchSarmal } from '../ag/fetchSarmal.js';
import { SHOWCASE_DEFTER_YAZMA_ANAHTARI, type ShowcaseAnahtarSaglayici } from './anahtar.js';
import {
  BitisIstegiSemasi, BitisMakbuzuSemasi, ChangesetIstegiSemasi, ChangesetMakbuzuSemasi, DEFTER_HATA_KODLARI, DEFTER_YAZMA_YOLLARI,
  DefterHatasiSemasi, govdeSigarMi, hataAyrintisiSec, HizmetEkleIstegiSemasi, HizmetEkleMakbuzuSemasi, HizmetGuncelleIstegiSemasi,
  HizmetGuncelleMakbuzuSemasi, type BitisIstegi, type BitisMakbuzu, type ChangesetIstegi, type ChangesetMakbuzu,
  type HizmetEkleIstegi, type HizmetEkleMakbuzu, type HizmetGuncelleIstegi, type HizmetGuncelleMakbuzu,
} from './defterYazmaSemasi.js';

import {
  BakimAlacagiIstegiSemasi, BakimAlacagiMakbuzuSemasi, BolIstegiSemasi, BolMakbuzuSemasi,
  OdemeSilIstegiSemasi, OdemeSilMakbuzuSemasi, OdendiIstegiSemasi, OdendiMakbuzuSemasi, type BakimAlacagiIstegi,
  type BakimAlacagiMakbuzu, type BolIstegi, type BolMakbuzu, type OdemeSilIstegi, type OdemeSilMakbuzu, type OdendiIstegi,
  type OdendiMakbuzu, type Tahsilat,
} from './odemeYazmaSemasi.js';
import {
  FaturaIptalIstegiSemasi, FaturaIptalMakbuzuSemasi, FaturaKesildiIstegiSemasi, FaturaKesildiMakbuzuSemasi,
  FaturaMuafIstegiSemasi, FaturaMuafMakbuzuSemasi, FaturaTaslakIstegiSemasi, FaturaTaslakMakbuzuSemasi,
  type FaturaIptalIstegi, type FaturaIptalMakbuzu, type FaturaKesildiIstegi, type FaturaKesildiMakbuzu,
  type FaturaMuafIstegi, type FaturaMuafMakbuzu, type FaturaTaslakIstegi, type FaturaTaslakMakbuzu,
} from './faturaYazmaSemasi.js';
import {
  TeklifGuncelleIstegiSemasi, TeklifGuncelleMakbuzuSemasi, TeklifTaksitIstegiSemasi, TeklifTaksitMakbuzuSemasi,
  TeklifTaslakBirlesimSemasi, TeklifTaslakMakbuzuSemasi, type TeklifGuncelleIstegi, type TeklifGuncelleMakbuzu,
  type TeklifTaksitIstegi, type TeklifTaksitMakbuzu, type TeklifTaslakIstegi, type TeklifTaslakMakbuzu,
} from './teklifYazmaSemasi.js';

const TOKEN_DESENI = /^[A-Za-z0-9._~+/-]{1,512}={0,2}$/;
const KIMLIK = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export type DefterSonuc<T> =
  | { ok: true; veri: T }
  | { ok: false; kod: string; httpDurum?: number; istekId?: string; tekrarSonraSn?: number;
      belirsiz: boolean; erisimYok: boolean; ayrinti?: Record<string, string> };

export interface DefterYazmaSecenekleri {
  ag: FetchSarmal;
  anahtarlar: ShowcaseAnahtarSaglayici;
  zamanAsimiMs?: number;
}

const ayniTahsilat = (a: Tahsilat, b: Tahsilat): boolean => (Object.keys(b) as (keyof Tahsilat)[]).every((k) => a[k] === b[k]);
const ayniKume = (a: readonly string[], b: readonly string[]): boolean => [...a].sort().join(',') === [...b].sort().join(',');

function changesetEslesir(m: ChangesetMakbuzu, g: ChangesetIstegi): boolean {
  const c = g.customer;
  if (m.result.customer.created !== (c.mode === 'new') || (c.mode === 'existing' && m.result.customer.id !== c.id)) return false;
  if (m.result.services.length !== g.services.length) return false;
  return g.services.every((s, i) => {
    const r = m.result.services[i];
    return r !== undefined && r.op === s.op && (s.op === 'create' ? r.key === s.key : r.id === s.id && r.key === null);
  }) && ayniKume(m.result.services.flatMap((s) => (s.key === null ? [] : [s.key])),
    g.services.flatMap((s) => (s.op === 'create' ? [s.key] : [])));
}

export class DefterYazmaIstemcisi {
  constructor(private readonly sec: DefterYazmaSecenekleri) {}

  /** Onaylı HTTPS kök adresi; yoksa null (ağ çağrısı yapılmaz). */
  hedef(): string | null {
    try {
      const hedef = this.sec.ag.hedefTemelUrl('showcase');
      return new URL(hedef).origin === hedef && hedef.startsWith('https://') ? hedef : null;
    } catch {
      return null;
    }
  }

  changeset(g: ChangesetIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<ChangesetMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.changeset, ChangesetIstegiSemasi, g, ChangesetMakbuzuSemasi, gecerliMi,
      (m) => changesetEslesir(m, g));
  }

  hizmetEkle(g: HizmetEkleIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<HizmetEkleMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.hizmetEkle, HizmetEkleIstegiSemasi, g, HizmetEkleMakbuzuSemasi, gecerliMi,
      (m) => m.result.customer_id === g.customer_id);
  }

  hizmetGuncelle(id: string, g: HizmetGuncelleIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<HizmetGuncelleMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.hizmetGuncelle(id), HizmetGuncelleIstegiSemasi, g, HizmetGuncelleMakbuzuSemasi,
      gecerliMi, (m) => m.result.service.id === id, id);
  }

  bitis(id: string, g: BitisIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<BitisMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.bitis(id), BitisIstegiSemasi, g, BitisMakbuzuSemasi, gecerliMi,
      (m) => m.result.service_id === id && m.result.period_end === g.period_end && m.result.expiry_source === g.expiry_source, id);
  }

  bakimAlacagiAc(id: string, g: BakimAlacagiIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<BakimAlacagiMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.bakimAlacagiAc(id), BakimAlacagiIstegiSemasi, g, BakimAlacagiMakbuzuSemasi,
      gecerliMi, ({ result: r }) => r.service.id === id && r.service.revision >= g.expected_revision
        && r.service.amount_minor === g.amount_minor && r.payment.amount_minor === g.amount_minor
        && r.payment.period_end === g.period_end && r.payment.period_start < r.payment.period_end
        && r.payment.due_date === r.payment.period_start
        && (!r.advanced || (r.service.period_end === g.period_end && r.service.period_start === r.payment.period_start)), id);
  }

  /** Tahsilatlı istekte yankı istekle aynı; `kismi`'de satır karşılığa iner ve kalan başka satırdır, `tam`'da kalan yok. */
  odendi(id: string, g: OdendiIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<OdendiMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.odendi(id), OdendiIstegiSemasi, g, OdendiMakbuzuSemasi,
      gecerliMi, ({ result: { payment: p, settlement: t, remainder: k } }) => p.id === id && p.revision > g.expected_revision
        && p.paid_date === g.paid_date && p.collection_ref === g.collection_ref
        && (g.settlement === undefined ? t === undefined && k === undefined
          : t !== undefined && ayniTahsilat(t, g.settlement) && p.currency !== 'TRY'
            && (g.settlement.mode === 'tam' ? k === null
              : k != null && k.id !== id && p.amount_minor === g.settlement.covered_minor)), id);
  }

  bol(id: string, g: BolIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<BolMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.bol(id), BolIstegiSemasi, g, BolMakbuzuSemasi,
      gecerliMi, ({ result: r }) => r.payment.id === id && r.payment.revision > g.expected_revision
        && r.remainder.id !== id && r.payment.amount_minor === g.first_amount_minor
        && r.total_minor - r.payment.amount_minor === r.remainder.amount_minor, id);
  }

  /** Makbuz: müşteri, tür, para, toplam ve alacak kümesi istekle aynı; her alacak kendi beklenen revizyonunu aşmış. */
  faturaTaslak(g: FaturaTaslakIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<FaturaTaslakMakbuzu>> {
    const beklenen = new Map(g.payments.map((o) => [o.id, o.expected_revision]));
    return this.#yaz(DEFTER_YAZMA_YOLLARI.faturaTaslak, FaturaTaslakIstegiSemasi, g, FaturaTaslakMakbuzuSemasi, gecerliMi,
      ({ result: { invoice: f, payments } }) => f.customer_id === g.customer_id && f.type === g.type
        && f.currency === g.currency && f.total_minor === g.total_minor
        && ayniKume(payments.map((o) => o.id), g.payments.map((o) => o.id))
        && payments.every((o) => o.revision > (beklenen.get(o.id) ?? Number.POSITIVE_INFINITY)));
  }

  /** Makbuz: numara, tarih, ETTN, tür ve KDV alanları istekle aynı, durum `kesildi`. */
  faturaKesildi(id: string, g: FaturaKesildiIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<FaturaKesildiMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.faturaKesildi(id), FaturaKesildiIstegiSemasi, g, FaturaKesildiMakbuzuSemasi, gecerliMi,
      ({ result: { invoice: f } }) => f.id === id && f.revision > g.expected_revision && f.type === g.type
        && f.invoice_no === g.invoice_no && f.invoice_date === g.invoice_date && f.ettn === g.ettn
        && f.vat_rate_bp === g.vat_rate_bp && f.vat_amount_minor === g.vat_amount_minor, id);
  }

  faturaIptal(id: string, g: FaturaIptalIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<FaturaIptalMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.faturaIptal(id), FaturaIptalIstegiSemasi, g, FaturaIptalMakbuzuSemasi, gecerliMi,
      ({ result: { invoice: f } }) => f.id === id && f.revision > g.expected_revision, id);
  }

  /** Makbuz: alacak ve `invoice_exempt` istenen değerde. */
  faturaMuaf(id: string, g: FaturaMuafIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<FaturaMuafMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.faturaMuaf(id), FaturaMuafIstegiSemasi, g, FaturaMuafMakbuzuSemasi, gecerliMi,
      ({ result: { payment: p } }) => p.id === id && p.revision > g.expected_revision && p.invoice_exempt === g.exempt, id);
  }

  /** P1 makbuzu (ek iş ya da ana): müşteri, tür, üst teklif, toplam, para birimi ve `pricing_ref` istekle aynı. */
  teklifTaslak(g: TeklifTaslakIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<TeklifTaslakMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.teklifTaslak, TeklifTaslakBirlesimSemasi, g, TeklifTaslakMakbuzuSemasi, gecerliMi,
      ({ result: { customer_id, proposal: t } }) => customer_id === g.customer_id && t.kind === g.kind
        && t.parent_proposal_id === g.parent_proposal_id && t.total_minor === g.total_minor && t.currency === g.currency
        && t.pricing_ref === g.pricing_ref);
  }

  /**
   * P2 makbuzu: onayda sabitlenen müşteri ve teklif türü, teklif, para ve toplam aynı; taksit anahtar kümesi,
   * tutarlar ve vadeler istekle birebir. Uyuşmazlık `gecersiz_makbuz` (makbuz beklemede kalır).
   */
  teklifTaksit(
    id: string, g: TeklifTaksitIstegi, gecerliMi: () => boolean, beklenenTeklif: { musteriId: string; tur: TeklifTuru },
  ): Promise<DefterSonuc<TeklifTaksitMakbuzu>> {
    const beklenen = new Map(g.installments.map((t) => [t.key, t]));
    return this.#yaz(DEFTER_YAZMA_YOLLARI.teklifTaksit(id), TeklifTaksitIstegiSemasi, g, TeklifTaksitMakbuzuSemasi, gecerliMi,
      ({ result: { customer_id, proposal: t, payments } }) => customer_id === beklenenTeklif.musteriId
        && t.kind === beklenenTeklif.tur
        && t.id === id && t.revision >= g.expected_revision
        && t.currency === g.currency && t.total_minor === g.total_minor
        && ayniKume(payments.map((o) => o.key), g.installments.map((o) => o.key))
        && payments.every((o) => beklenen.get(o.key)?.amount_minor === o.amount_minor && beklenen.get(o.key)?.due_date === o.due_date)
        && new Set(payments.map((o) => o.id)).size === payments.length, id);
  }

  /** Makbuz: silinen satır istenen alacak ve sebep istekteki (kırpılmış) sebep. */
  odemeSil(id: string, g: OdemeSilIstegi, gecerliMi: () => boolean): Promise<DefterSonuc<OdemeSilMakbuzu>> {
    return this.#yaz(DEFTER_YAZMA_YOLLARI.odemeSil(id), OdemeSilIstegiSemasi, g, OdemeSilMakbuzuSemasi, gecerliMi,
      ({ result: r }) => r.payment.id === id && r.reason === g.reason.trim(), id);
  }

  /**
   * Teklif güncelleme makbuzu: onayda sabitlenen müşteri, teklif ve `set`teki her alan yankıda aynı; müşteri yalnız
   * `kabul`e geçişte etkinleşebilir.
   */
  teklifGuncelle(
    id: string, g: TeklifGuncelleIstegi, gecerliMi: () => boolean, beklenenMusteriId: string,
  ): Promise<DefterSonuc<TeklifGuncelleMakbuzu>> {
    const s = g.set;
    return this.#yaz(DEFTER_YAZMA_YOLLARI.teklifGuncelle(id), TeklifGuncelleIstegiSemasi, g, TeklifGuncelleMakbuzuSemasi,
      gecerliMi, ({ result: { customer: m, proposal: t } }) => m.id === beklenenMusteriId
        && t.id === id && t.revision > g.expected_revision
        && (s.total_minor === undefined || t.total_minor === s.total_minor)
        && (s.currency === undefined || t.currency === s.currency)
        && (s.valid_until === undefined || t.valid_until === s.valid_until)
        && (s.status === undefined || t.status === s.status)
        && (!m.activated || t.status === 'kabul'), id);
  }

  async #yaz<G extends { mutation_key: string }, T extends { mutation_key: string; replay: boolean }>(
    yol: string, istekSemasi: z.ZodType<G>, govde: G, sema: z.ZodType<T>, gecerliMi: () => boolean,
    eslesir: (m: T) => boolean, yolKimligi?: string,
  ): Promise<DefterSonuc<T>> {
    if ((yolKimligi !== undefined && !KIMLIK.test(yolKimligi)) || !istekSemasi.safeParse(govde).success || !govdeSigarMi(govde)) {
      return { ok: false, kod: 'gecersiz_istek', belirsiz: false, erisimYok: false };
    }
    const hedef = this.hedef();
    if (hedef === null) return { ok: false, kod: 'crm_erisim_yok', belirsiz: false, erisimYok: true };
    let token: string | null;
    try {
      token = (await this.sec.anahtarlar.oku(SHOWCASE_DEFTER_YAZMA_ANAHTARI))?.trim() ?? null;
    } catch {
      token = null;
    }
    if (!token || !TOKEN_DESENI.test(token)) return { ok: false, kod: 'crm_anahtar_yok', belirsiz: false, erisimYok: true };
    if (!gecerliMi()) return { ok: false, kod: 'onizleme_bayat', belirsiz: false, erisimYok: false };

    let yanit: Response;
    try {
      yanit = await this.sec.ag.cagir(hedef + yol, {
        yontem: 'POST',
        basliklar: { accept: 'application/json', 'content-type': 'application/json' },
        sirBasliklari: { authorization: `Bearer ${token}` },
        sirHedefi: 'showcase', zamanAsimiMs: this.sec.zamanAsimiMs ?? 15_000,
        govde: JSON.stringify(govde), gonderimGecerliMi: gecerliMi,
      });
    } catch (e) {
      if (e instanceof AgHatasi && e.kod === 'GONDERIM_GECERSIZ') {
        return { ok: false, kod: 'onizleme_bayat', belirsiz: false, erisimYok: false };
      }
      const gonderilmedi = e instanceof AgHatasi && e.kod !== 'ISTEK_HATASI';
      const zamanAsimi = e instanceof Error && /timeout|timed out|aborted/i.test(e.message);
      return { ok: false, kod: zamanAsimi ? 'zaman_asimi' : 'ag_hatasi', belirsiz: !gonderilmedi, erisimYok: true };
    }

    const veri: unknown = await yanit.json().catch(() => null);
    if (!yanit.ok) {
      const hata = DefterHatasiSemasi.safeParse(veri);
      const kod = hata.data?.code;
      const istekId = hata.data?.request_id;
      const tekrarSonraSn = Number(yanit.headers.get('retry-after'));
      const durum = yanit.status;
      // Yalnız sözleşmedeki kod ve o koda izinli, biçimi doğrulanan ayrıntılar geçer (sunucu metni ve sır taşınmaz).
      const bilinen = kod !== undefined && DEFTER_HATA_KODLARI.has(kod) ? kod : null;
      const temiz = bilinen === null ? undefined : hataAyrintisiSec(bilinen, hata.data?.details);
      return {
        ok: false, kod: bilinen ?? 'crm_http_hatasi', httpDurum: durum,
        ...(istekId ? { istekId } : {}),
        ...(Number.isSafeInteger(tekrarSonraSn) && tekrarSonraSn > 0 ? { tekrarSonraSn } : {}),
        ...(temiz === undefined ? {} : { ayrinti: temiz }),
        belirsiz: durum >= 500, erisimYok: [401, 403, 429, 503].includes(durum),
      };
    }
    const dogru = sema.safeParse(veri);
    // 201 ↔ ilk yazım (replay: false), 200 ↔ tekrar (replay: true).
    if (!dogru.success || ![200, 201].includes(yanit.status) || dogru.data.replay !== (yanit.status === 200)) {
      return { ok: false, kod: 'gecersiz_yanit', belirsiz: true, erisimYok: false };
    }
    if (dogru.data.mutation_key !== govde.mutation_key || !eslesir(dogru.data)) {
      return { ok: false, kod: 'gecersiz_makbuz', belirsiz: true, erisimYok: false };
    }
    return { ok: true, veri: dogru.data };
  }
}
