// Tek vade takvimi okuma modeli: saf birlestir() (v4 §27.2).
// Finans anlığı ile kasa faturaları yalnız okuma anında bellekte birleşir.
import { createHash } from 'node:crypto';
import {
  MUSTERI_FINANSI_KURUMU,
  type AbonelikKaydetParams,
  type FinansGorunumu,
  type ParaBirimi,
  type ParaBirimiToplamlari,
  type VadeDilimi,
  type VadeIpucu,
  type VadeKalemi,
} from '@ofis/contracts';
import { bosParaToplami, paraToplaminaEkle, TARIH_EKSIK_ETIKETI } from '../finans/hesap.js';
import { gunFarki, istanbulGunu, tarihOnlyNormalize, vadeDilimiBelirle } from '../finans/tarih.js';

/** Kasanın vade okuma görünümü (v4 §27.2). */
export interface KasaFaturaKaydi {
  id: string;
  orgId: string;
  kind: AbonelikKaydetParams['tur'];
  cycle: AbonelikKaydetParams['dongu'];
  nextDue: string;
  autoPay: boolean;
  active: boolean;
  etiket: string;
  tutarKurus: number | null;
  paraBirimi: ParaBirimi;
  saglayici?: string | null;
  fqdn?: string | null;
  /** Güncel `nextDue` döneminin `bill_occurrence` durumu; `odendi`/`iptal` dışlanır. */
  olayDurumu?: 'bekliyor' | 'odendi' | 'iptal';
}

/** M1b host kasasındaki `bill_link` tablosu için bağ arayüzü (v4 §27.2). */
export interface FaturaBagi {
  billId: string;
  kaynak: 'customer_service' | 'project_domain' | 'payment';
  kaynakId: string;
  iliski: 'ayni' | 'iliskili';
  onay: 'oneri' | 'onayli' | 'ret';
  sonDonem?: VadeBagDonemi | undefined;
}

export interface VadeBagDonemi {
  yerel: string;
  yetkili: string;
}

export interface VadeBirlestirGirdisi {
  finans: FinansGorunumu | null;
  /** M1b'de kasa `bill` satırları buradan verilir; M1a'da boş bırakılabilir. */
  faturalar?: readonly KasaFaturaKaydi[];
  /** M1b'de kasa `bill_link` kayıtları buradan verilir. */
  baglar?: readonly FaturaBagi[];
  simdiMs: number;
  kurumSuzgeci?: string;
  dilimSuzgeci?: VadeDilimi;
}

export interface VadeTeslimKimligi {
  kaynak: 'customer_service' | 'project_domain';
  kaynakId: string;
  donem: string | null;
}

export interface VadeBirlestirSonucu {
  isGunu: string;
  kalemler: VadeKalemi[];
  toplamlar: {
    tahsil: ParaBirimiToplamlari;
    yenile: ParaBirimiToplamlari;
    ode: ParaBirimiToplamlari;
  };
  ipuclari: VadeIpucu[];
  teslimKimlikleri: ReadonlyMap<string, VadeTeslimKimligi>;
  yetkiliDonemler: readonly (FaturaBagi & { sonDonem: VadeBagDonemi })[];
}

function fqdnNormalize(deger: string | null | undefined): string | null {
  if (deger === null || deger === undefined) return null;
  const temiz = deger.trim().toLowerCase().replace(/\.+$/, '');
  return temiz.length > 0 ? temiz : null;
}

function kaynakAnahtari(kaynak: string, kaynakId: string): string {
  return `${kaynak}:${kaynakId}`;
}

type BagDurumu = NonNullable<VadeKalemi['bagDurumu']>;

function vadeGruplari() {
  const ust = new Map<string, string>();
  // Her düğümün en zayıf bağı: bir öneri bağı kalemi "önerilen" yapar.
  const durumlar = new Map<string, BagDurumu>();
  function durumYaz(anahtar: string, durum: BagDurumu): void {
    if (durum === 'oneri' || !durumlar.has(anahtar)) durumlar.set(anahtar, durum);
  }
  function kok(anahtar: string): string {
    let sonuc = anahtar;
    for (let dugum = ust.get(sonuc); dugum !== undefined && dugum !== sonuc; dugum = ust.get(sonuc)) sonuc = dugum;
    return sonuc;
  }
  return {
    bagla(a: string, b: string, durum: BagDurumu) {
      durumYaz(a, durum);
      durumYaz(b, durum);
      const sol = kok(a);
      const sag = kok(b);
      const secilen = sol < sag ? sol : sag;
      ust.set(sol, secilen);
      ust.set(sag, secilen);
    },
    alan(anahtar: string): { grup?: string; bagDurumu?: BagDurumu } {
      const durum = durumlar.get(anahtar);
      if (!ust.has(anahtar) || durum === undefined) return {};
      return { grup: createHash('sha256').update(kok(anahtar)).digest('base64url'), bagDurumu: durum };
    },
  };
}

/**
 * Finans snapshot'ı ve (M1b) kasa faturalarını bellek içinde tek vade listesinde birleştirir.
 * Çakışmazlık kuralları (v4 §27.2):
 * - CustomerService.period_end + domain_expiry_date → tek kalem (uyuşmazlıkta iki tarih + tek uyarı).
 * - `iliski: 'ayni', onay: 'onayli'` → Showcase esastır; abonelik satırı bastırılır.
 * - `iliski: 'iliskili'` veya aynı FQDN → iki ayrı kalem ve iki ayrı tarih, ortak `grup`.
 * - Bağlı Payment.due_date ayrı kalemdir (tahsil yönü).
 * - TRY/USD/EUR ayrı toplanır; kur dönüşümü yoktur.
 */
export function birlestir(girdi: VadeBirlestirGirdisi): VadeBirlestirSonucu {
  const isGunu = istanbulGunu(girdi.simdiMs);
  const kalemler: VadeKalemi[] = [];
  const ipuclari: VadeIpucu[] = [];

  const faturalar = girdi.faturalar ?? [];
  const baglar = girdi.baglar ?? [];

  // Aktif ve ödenmemiş/iptal edilmemiş kasa faturaları.
  const aktifFaturalar = faturalar.filter(
    (f) => f.active && f.olayDurumu !== 'odendi' && f.olayDurumu !== 'iptal',
  );

  // Hangi bill'ler Showcase hizmetiyle `ayni + onayli` olarak bastırılacak?
  const bastirilanFaturaIdleri = new Set<string>();
  const aktifKimlikler = new Map(aktifFaturalar.map(f => [f.id, f]));
  const teslimKimlikleri = new Map<string, VadeTeslimKimligi>();
  const yetkiliDonemler: (FaturaBagi & { sonDonem: VadeBagDonemi })[] = [];
  const siraliBaglar = [...baglar].sort((a, b) =>
    kaynakAnahtari(a.kaynak, a.kaynakId).localeCompare(kaynakAnahtari(b.kaynak, b.kaynakId))
    || a.billId.localeCompare(b.billId));
  const acikBaglar = new Map<string, FaturaBagi>();
  const bagliKaynaklar = new Set<string>();
  const gruplar = vadeGruplari();
  const hizmetVadeleri = new Map((girdi.finans?.hizmetler ?? []).map(h =>
    [kaynakAnahtari(h.kaynak, h.id), tarihOnlyNormalize(h.vadeTarihi)]));
  const gorunenKaynaklar = new Set([
    ...hizmetVadeleri.keys(),
    ...(girdi.finans?.taksitler ?? []).map(t => kaynakAnahtari(t.kaynak, t.id)),
  ]);

  for (const bag of siraliBaglar) {
    const fatura = aktifKimlikler.get(bag.billId);
    if (!fatura) continue;
    const kAnahtar = kaynakAnahtari(bag.kaynak, bag.kaynakId);
    acikBaglar.set(`${bag.billId}|${kAnahtar}`, bag);
    if (bag.onay !== 'ret') bagliKaynaklar.add(kAnahtar);
    if (bag.kaynak !== 'payment' && bag.iliski === 'ayni' && bag.onay === 'onayli') {
      const fAnahtar = kaynakAnahtari('bill', bag.billId);
      const yerel = tarihOnlyNormalize(fatura.nextDue);
      const yetkili = hizmetVadeleri.get(kAnahtar);
      const sonDonem = bag.sonDonem;
      if (girdi.finans?.durum === 'guncel' && yetkili != null && yerel !== null &&
        (sonDonem?.yerel !== yerel || sonDonem.yetkili !== yetkili)) {
        yetkiliDonemler.push({ ...bag, sonDonem: { yerel, yetkili } });
      }
      const eldeki = sonDonem?.yerel === yerel ? sonDonem?.yetkili : undefined;
      const kimlik = teslimKimlikleri.get(fAnahtar) ?? teslimKimlikleri.get(kAnahtar) ??
        { kaynak: bag.kaynak, kaynakId: bag.kaynakId, donem: yetkili ?? eldeki ?? yerel };
      teslimKimlikleri.set(fAnahtar, kimlik);
      teslimKimlikleri.set(kAnahtar, kimlik);
      if (gorunenKaynaklar.has(kAnahtar)) bastirilanFaturaIdleri.add(bag.billId);
    }
  }
  for (const bag of acikBaglar.values()) {
    const kaynak = kaynakAnahtari(bag.kaynak, bag.kaynakId);
    if (bag.iliski === 'iliskili' && bag.onay !== 'ret' && !bastirilanFaturaIdleri.has(bag.billId) && gorunenKaynaklar.has(kaynak)) {
      gruplar.bagla(kaynakAnahtari('bill', bag.billId), kaynak, bag.onay === 'onayli' ? 'onayli' : 'oneri');
    }
  }

  // Aktif (bastırılmamış) faturaları FQDN'ye göre indeksle (yalnız aynı FQDN öneri/grup kurar).
  const faturalarByFqdn = new Map<string, KasaFaturaKaydi[]>();
  for (const f of aktifFaturalar) {
    if (bastirilanFaturaIdleri.has(f.id)) continue;
    const fqdn = fqdnNormalize(f.fqdn);
    if (fqdn === null) continue;
    const liste = faturalarByFqdn.get(fqdn) ?? [];
    liste.push(f);
    faturalarByFqdn.set(fqdn, liste);
  }

  const toplamaGirmeyenler = new Set<string>();
  for (const h of girdi.finans?.hizmetler ?? []) {
    const kaynak = kaynakAnahtari(h.kaynak, h.id);
    const fqdn = fqdnNormalize(h.alanAdi);
    let eslesenFaturaVar = bagliKaynaklar.has(kaynak);
    if (fqdn !== null) {
      for (const f of faturalarByFqdn.get(fqdn) ?? []) {
        const bag = acikBaglar.get(`${f.id}|${kaynak}`);
        if (bag?.onay === 'ret') continue;
        eslesenFaturaVar = true;
        gruplar.bagla(kaynakAnahtari('bill', f.id), kaynak, bag?.onay === 'onayli' ? 'onayli' : 'oneri');
        if (bag === undefined) ipuclari.push({
          kod: 'iliskili_fatura_onerisi', kaynakId: h.id, alanAdi: fqdn,
          mesaj: `${fqdn} için müşteri hizmet bitişi ve yerel abonelik ilişkili olabilir`,
        });
      }
    }
    if (h.domainSahibi === 'biz' && !eslesenFaturaVar) ipuclari.push({
      kod: 'domain_sahibi_biz', kaynakId: h.id, alanAdi: fqdn,
      mesaj: 'Bu domaini sen ödüyor olabilirsin; abonelik ekleyebilirsin',
    });
  }

  // 1. Finans snapshot'ı (Meanval): ödenmemiş taksitler + aktif hizmet yenilemeleri.
  if (girdi.finans !== null) {
    for (const t of girdi.finans.taksitler) {
      const vade = tarihOnlyNormalize(t.vadeTarihi);
      const kalanGun = vade === null ? null : gunFarki(vade, isGunu);
      const dilim = vadeDilimiBelirle(kalanGun);
      kalemler.push({
        kaynak: 'payment',
        kaynakId: t.id,
        kurum: MUSTERI_FINANSI_KURUMU,
        tur: 'taksit',
        yon: 'tahsil',
        vade,
        kalanGun,
        dilim,
        ...(t.tutarKurus !== null ? { tutar: { kurus: t.tutarKurus, paraBirimi: t.paraBirimi } } : {}),
        ...(t.hizmetId !== null ? { grup: `hizmet:${t.hizmetId}`.slice(0, 200) } : {}),
        ...gruplar.alan(kaynakAnahtari(t.kaynak, t.id)),
        etiket: `${t.musteriAd} · ${t.etiket}`.slice(0, 300),
        musteriId: t.musteriId,
        sinif: 'is',
      });
    }

    for (const h of girdi.finans.hizmetler) {
      const vade = tarihOnlyNormalize(h.vadeTarihi);
      const kalanGun = vade === null ? null : gunFarki(vade, isGunu);
      const dilim = vadeDilimiBelirle(kalanGun);
      const kAnahtar = kaynakAnahtari(h.kaynak, h.id);
      if (h.toplamaDahil === false) toplamaGirmeyenler.add(kAnahtar);
      const fqdn = fqdnNormalize(h.alanAdi);

      const ekTarih = h.kaynak === 'project_domain'
        ? h.domainUyusmazligi?.hizmetBitisTarihi ?? undefined : h.domainUyusmazligi?.domainBitisTarihi;
      const uyari = h.domainUyusmazligi?.uyari ?? (h.tarihEksik ? TARIH_EKSIK_ETIKETI : undefined);

      kalemler.push({
        kaynak: h.kaynak,
        kaynakId: h.id,
        kurum: MUSTERI_FINANSI_KURUMU,
        tur: h.hizmetTuru,
        yon: 'yenile',
        vade,
        kalanGun,
        dilim,
        ...(h.tutarKurus !== null ? { tutar: { kurus: h.tutarKurus, paraBirimi: h.paraBirimi } } : {}),
        ...gruplar.alan(kAnahtar),
        etiket: `${h.musteriAd} · ${h.etiket}`.slice(0, 300),
        musteriId: h.musteriId,
        ...(fqdn !== null ? { alanAdi: fqdn } : {}),
        ...(ekTarih !== undefined ? { ekTarih } : {}),
        ...(uyari !== undefined ? { uyari } : {}),
        sinif: 'is',
      });
    }
  }

  // 2. Kasa faturaları (M1b kaynağı; M1a'da boş gelir).
  for (const f of aktifFaturalar) {
    if (bastirilanFaturaIdleri.has(f.id)) continue;
    const vade = tarihOnlyNormalize(f.nextDue);
    const kalanGun = vade === null ? null : gunFarki(vade, isGunu);
    const dilim = vadeDilimiBelirle(kalanGun);
    const fqdn = fqdnNormalize(f.fqdn);
    const sinif = f.orgId === 'kisisel' ? 'ozel' : 'is';

    kalemler.push({
      kaynak: 'bill',
      kaynakId: f.id,
      kurum: f.orgId,
      tur: f.kind,
      yon: 'ode',
      vade,
      kalanGun,
      dilim,
      ...(f.tutarKurus !== null ? { tutar: { kurus: f.tutarKurus, paraBirimi: f.paraBirimi } } : {}),
      ...gruplar.alan(kaynakAnahtari('bill', f.id)),
      etiket: f.etiket,
      ...(fqdn !== null ? { alanAdi: fqdn } : {}),
      ...(vade === null ? { uyari: TARIH_EKSIK_ETIKETI } : {}),
      sinif,
    });
  }

  // İsteğe bağlı kurum ve dilim süzgeçleri.
  const suzulmus = kalemler.filter((k) => {
    if (girdi.kurumSuzgeci !== undefined && k.kurum !== girdi.kurumSuzgeci) return false;
    if (girdi.dilimSuzgeci !== undefined && k.dilim !== girdi.dilimSuzgeci) return false;
    return true;
  });

  suzulmus.sort((a, b) => {
    if (a.vade === null && b.vade === null) {
      return a.kaynak.localeCompare(b.kaynak) || a.kaynakId.localeCompare(b.kaynakId);
    }
    if (a.vade === null) return 1;
    if (b.vade === null) return -1;
    return (
      a.vade.localeCompare(b.vade) ||
      a.kaynak.localeCompare(b.kaynak) ||
      a.kaynakId.localeCompare(b.kaynakId)
    );
  });

  const toplamlar = {
    tahsil: bosParaToplami(),
    yenile: bosParaToplami(),
    ode: bosParaToplami(),
  };
  for (const k of suzulmus) {
    if (toplamaGirmeyenler.has(kaynakAnahtari(k.kaynak, k.kaynakId))) continue;
    paraToplaminaEkle(
      toplamlar[k.yon],
      k.tutar?.kurus ?? null,
      k.tutar?.paraBirimi ?? 'TRY',
    );
  }

  const gorunenHizmetler = new Set(suzulmus.filter(k => k.yon === 'yenile').map(k => k.kaynakId));
  return { isGunu, kalemler: suzulmus, toplamlar, teslimKimlikleri, yetkiliDonemler,
    ipuclari: ipuclari.filter(i => gorunenHizmetler.has(i.kaynakId)) };
}
