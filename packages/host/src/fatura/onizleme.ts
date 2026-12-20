// Fatura kartı girdisinden onaylanabilir Showcase isteği ve değişiklik alanları (en çok 8). Kart, güncel yansımadan
// yeniden kurulan planda aynı anahtarla bulunmalı; aksi halde önizleme bayattır. Belge bilgisi elle girilir.
import {
  FaturaEylemiSemasi, OneriGirdisiSemasi, type FaturaGirdisi, type OneriDegisiklik, type OneriGirdisi,
} from '@ofis/contracts';
import { IpcHatasi } from '../ipc/tipler.js';
import type { OdemeYansimaSatiri } from '../musteri/depo.js';
import type { OneriSatiri } from '../oneri/depo.js';
import type { HazirIstek } from '../oneri/istekler.js';
import {
  FaturaIptalIstegiSemasi, FaturaKesildiIstegiSemasi, FaturaMuafGovdesiSemasi, FaturaTaslakIstegiSemasi,
} from '../showcase/faturaYazmaSemasi.js';
import type { FaturaServisi } from './servis.js';

type Bag = { hedef: string; ozet: string };
type FaturaOnizleme = { istek: HazirIstek; degisiklik: OneriDegisiklik };

const TaslakGovdesi = FaturaTaslakIstegiSemasi.omit({ mutation_key: true });
const KesildiGovdesi = FaturaKesildiIstegiSemasi.omit({ mutation_key: true });
const IptalGovdesi = FaturaIptalIstegiSemasi.omit({ mutation_key: true });

const faturaGirdisiMi = (g: OneriGirdisi): g is FaturaGirdisi => FaturaEylemiSemasi.safeParse(g.eylem).success;

function gecersiz(): never {
  throw new IpcHatasi('girdi_gecersiz', 'Fatura işleminin girdisi geçersiz');
}

function revizyon(r: number | null | undefined): number {
  if (r == null) throw new IpcHatasi('onizleme_bayat', 'Kayıt revizyonu yok; yansımayı eşitleyin');
  return r;
}

export function faturaOnizle(fatura: FaturaServisi, s: OneriSatiri, p: OneriGirdisi | undefined, bagAl: () => Bag): FaturaOnizleme {
  if (!fatura.hazirMi()) throw new IpcHatasi('yansima_eski', 'Fatura için güncel Showcase v4 kesiti gerekli');
  const girdi = OneriGirdisiSemasi.safeParse(p);
  if (!girdi.success || !faturaGirdisiMi(girdi.data)) return gecersiz();
  const g = girdi.data;
  const kart = fatura.plan().find((k) => k.dedupeKey === s.dedupe_key);
  const v = kart?.veri;
  if (v === undefined || (v.tur !== 'fatura_taslagi' && v.tur !== 'fatura_kesim' && v.tur !== 'fatura_toplu_muaf')) {
    throw new IpcHatasi('onizleme_bayat', 'Fatura kartının koşulu değişti');
  }
  if (!(v.eylemler as readonly string[]).includes(g.eylem)) return gecersiz();
  const girdiler = fatura.girdi();
  const alanlar: OneriDegisiklik['alanlar'] = [];
  const alan = (ad: string, onceki: string | number | null, yeni: string | number | null): void => {
    alanlar.push({ alan: ad, onceki: onceki === null ? null : String(onceki).slice(0, 500), yeni: yeni === null ? null : String(yeni).slice(0, 500) });
  };
  const sonuc = (istek: HazirIstek): FaturaOnizleme => ({ istek, degisiklik: { eylem: g.eylem, hizmetId: s.hizmet_id, alanlar } });
  const odeme = (id: string): OdemeYansimaSatiri => {
    const o = girdiler.odemeler.find((x) => x.id === id && x.silindi_at === null);
    if (o === undefined) throw new IpcHatasi('onizleme_bayat', 'Alacak değişti');
    return o;
  };
  switch (g.eylem) {
    case 'showcase_fatura_taslak': {
      if (v.tur !== 'fatura_taslagi') return gecersiz();
      const izinli = new Set(v.birlesebilir.map((b) => b.odemeId));
      if (g.ekOdemeIdleri.some((id) => !izinli.has(id))) return gecersiz();
      const secilen = [odeme(v.odemeId), ...g.ekOdemeIdleri.map(odeme)];
      const toplam = secilen.reduce((t, o) => t + (o.tutar_kurus ?? Number.NaN), 0);
      const payments = secilen.map((o) => ({ id: o.id, expected_revision: revizyon(o.revizyon) }))
        .sort((a, b) => (a.id < b.id ? -1 : 1));
      const govde = TaslakGovdesi.safeParse({
        customer_id: secilen[0]?.musteri_id, type: g.belgeTuru, currency: v.paraBirimi, total_minor: toplam, payments, note: g.not,
      });
      if (!govde.success || !Number.isSafeInteger(toplam)) return gecersiz();
      alan('type', null, g.belgeTuru);
      alan('currency', null, v.paraBirimi);
      alan('total_minor', null, toplam);
      alan('payments', null, payments.length);
      if (g.not !== null) alan('note', null, g.not);
      return sonuc({ tur: 'fatura_taslak', ...bagAl(), odemeId: v.odemeId, govde: govde.data });
    }
    case 'showcase_fatura_gerekmez':
    case 'showcase_fatura_gerekmez_kaldir': {
      if (v.tur !== 'fatura_taslagi') return gecersiz();
      const o = odeme(v.odemeId);
      const muaf = g.eylem === 'showcase_fatura_gerekmez';
      const govde = FaturaMuafGovdesiSemasi.safeParse(muaf
        ? { expected_revision: revizyon(o.revizyon), exempt: true, reason: g.gerekce.trim() }
        : { expected_revision: revizyon(o.revizyon), exempt: false });
      if (!govde.success) return gecersiz();
      alan('invoice_exempt', String(o.fatura_muaf_gerekce !== null), String(muaf));
      if (g.eylem === 'showcase_fatura_gerekmez') alan('invoice_exempt_reason', o.fatura_muaf_gerekce, g.gerekce.trim());
      return sonuc({ tur: 'fatura_muaf', ...bagAl(), odemeId: o.id, govde: govde.data });
    }
    case 'showcase_fatura_toplu_gerekmez': {
      if (v.tur !== 'fatura_toplu_muaf') return gecersiz();
      const reason = g.gerekce.trim();
      const kalemler = v.odemeIdleri.map((id) => {
        const o = odeme(id);
        return { odemeId: o.id, expected_revision: revizyon(o.revizyon) };
      });
      alan('payments', null, kalemler.length);
      alan('invoice_exempt', 'false', 'true');
      alan('invoice_exempt_reason', null, reason);
      if (v.kalanAdet > 0) alan('kalan', null, v.kalanAdet);
      return sonuc({ tur: 'fatura_toplu_muaf', ...bagAl(), kalemler, govde: { exempt: true, reason } });
    }
    case 'showcase_fatura_kesildi':
    case 'showcase_fatura_iptal': {
      if (v.tur !== 'fatura_kesim') return gecersiz();
      const f = girdiler.faturalar.find((x) => x.id === v.faturaId && x.silindi_at === null && x.durum === 'taslak');
      if (f === undefined) throw new IpcHatasi('onizleme_bayat', 'Fatura değişti');
      if (g.eylem === 'showcase_fatura_iptal') {
        const govde = IptalGovdesi.safeParse({ expected_revision: f.revizyon, reason: g.gerekce.trim() });
        if (!govde.success) return gecersiz();
        alan('status', f.durum, 'iptal');
        alan('cancel_reason', null, g.gerekce.trim());
        return sonuc({ tur: 'fatura_iptal', ...bagAl(), faturaId: f.id, govde: govde.data });
      }
      if (g.tarih < '2015-01-01' || g.tarih > girdiler.bugun) return gecersiz();
      const govde = KesildiGovdesi.safeParse({
        expected_revision: f.revizyon, type: g.belgeTuru, invoice_no: g.belgeNo, invoice_date: g.tarih, ettn: g.ettn,
        vat_rate_bp: g.kdvOraniBp, vat_amount_minor: g.kdvKurus,
      });
      if (!govde.success) return gecersiz();
      alan('status', f.durum, 'kesildi');
      alan('type', f.tur, g.belgeTuru);
      alan('invoice_no', f.belge_no, g.belgeNo);
      alan('invoice_date', f.belge_tarihi, g.tarih);
      alan('ettn', f.ettn, g.ettn);
      alan('vat_rate_bp', f.kdv_orani_bp, g.kdvOraniBp);
      alan('vat_amount_minor', f.kdv_kurus, g.kdvKurus);
      return sonuc({ tur: 'fatura_kesildi', ...bagAl(), faturaId: f.id, govde: govde.data });
    }
  }
}
