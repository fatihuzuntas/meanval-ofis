// Saf finans görünümü hesaplaması (AI'sız, ağsız, yan etkisiz; plan §20.5, S7 §6).
// TRY/USD/EUR ayrı toplanır (kur dönüşümü yok), dilimler ayrıktır (çift sayım yok).
import {
  hizmetTuruEtiketi,
  MUSTERI_FINANSI_KURUMU,
  type DomainUyusmazlik,
  type FinansDilimOzeti,
  type FinansDurum,
  type FinansGorunumu,
  type FinansHataKaydi,
  type FinansHizmetSatiri,
  type FinansTaksitSatiri,
  type FinansUyari,
  ParaBirimiSemasi,
  type ParaBirimiToplamlari,
  type ShowcaseDomain,
  type ShowcaseFinansOzeti,
  type ShowcaseHizmet,
  type VadeDilimi,
} from '@ofis/contracts';
import { gunFarki, istanbulGunu, istanbulZamani, tarihOnlyNormalize, vadeDilimiBelirle } from './tarih.js';

export const TARIH_EKSIK_ETIKETI = 'tarih eksik';

export interface FinansHesapGirdisi {
  ozet: ShowcaseFinansOzeti | null;
  simdiMs: number;
  sonBasariliYenilemeMs: number | null;
  durum: FinansDurum;
  elleYenileGerekli: boolean;
  hatalar: readonly FinansHataKaydi[];
}

export function bosParaToplami(): ParaBirimiToplamlari {
  return {
    TRY: { toplamKurus: 0, adet: 0 },
    USD: { toplamKurus: 0, adet: 0 },
    EUR: { toplamKurus: 0, adet: 0 },
    eksikTutarAdedi: 0,
  };
}

export function paraToplaminaEkle(hedef: ParaBirimiToplamlari, tutarKurus: number | null, paraBirimi: string): void {
  const para = ParaBirimiSemasi.safeParse(paraBirimi);
  if (tutarKurus === null || !para.success) {
    hedef.eksikTutarAdedi += 1;
    return;
  }
  hedef[para.data].toplamKurus += tutarKurus;
  hedef[para.data].adet += 1;
}

function kurusaCevir(tutar: number | null): number | null {
  if (tutar === null || !Number.isFinite(tutar)) return null;
  return Math.round(tutar * 100);
}

function fqdnNormalize(deger: string | null | undefined): string | null {
  if (deger === null || deger === undefined) return null;
  const temiz = deger.trim().toLowerCase().replace(/\.+$/, '');
  return temiz.length > 0 ? temiz : null;
}

// Office v1 hizmette alan adı alanı yok: alan_adi etiketinde tek bir FQDN varsa o kullanılır (e-posta, sayı hariç).
const ETIKET_FQDN = /(?<![\p{L}\p{N}@.-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[a-z]{2,24}(?![\p{L}\p{N}@-]|\.[\p{L}\p{N}])/gu;

const ETIKET_EPOSTA = /[^\s<>()[\]{},;:"']*@[^\s<>()[\]{},;:"']*/gu;

function etikettenAlanAdi(hizmet: ShowcaseHizmet): string | null {
  if (hizmet.type !== 'alan_adi' || hizmet.label === null || hizmet.label === undefined) return null;
  // `@` taşıyan parça (e-posta) bütünüyle çıkarılır: kullanıcı kısmı alan adı sayılmaz (bulgu 10).
  const etiket = hizmet.label.toLowerCase().replace(ETIKET_EPOSTA, ' ');
  const adaylar = new Set(etiket.match(ETIKET_FQDN) ?? []);
  return adaylar.size === 1 ? [...adaylar][0] ?? null : null;
}

function eskiVeriEtiketiUret(durum: FinansDurum, sonBasariliYenilemeMs: number | null): string | null {
  if (durum === 'guncel') return null;
  if (sonBasariliYenilemeMs !== null) {
    return `finans verisi ${istanbulZamani(sonBasariliYenilemeMs).etiket} tarihli (eski)`;
  }
  return 'finans verisi henüz alınmadı (elle yenile gerekli)';
}

function bosDilimOzeti(dilim: VadeDilimi): FinansDilimOzeti {
  return {
    dilim,
    taksitAdedi: 0,
    hizmetAdedi: 0,
    tahsilat: bosParaToplami(),
    yenileme: bosParaToplami(),
  };
}

function hizmetDomainEslesirMi(hizmet: ShowcaseHizmet, domainNorm: string): boolean {
  const alan = fqdnNormalize(hizmet.domain);
  if (alan !== null && alan === domainNorm) return true;
  const etiket = fqdnNormalize(hizmet.label);
  return etiket !== null && (etiket === domainNorm || etiket.includes(domainNorm));
}

function uyusmazlikOlustur(
  hizmetBitis: string | null,
  domainBitis: string | null,
): DomainUyusmazlik | null {
  if (domainBitis === null) return null;
  if (hizmetBitis !== null && hizmetBitis === domainBitis) return null;
  const uyari =
    hizmetBitis === null
      ? `Hizmet bitiş tarihi eksik; proje detayındaki domain bitişi ${domainBitis}`
      : `Hizmet bitiş tarihi (${hizmetBitis}) ile domain bitiş tarihi (${domainBitis}) uyuşmuyor`;
  return { hizmetBitisTarihi: hizmetBitis, domainBitisTarihi: domainBitis, uyari };
}

/**
 * Son başarılı Showcase finans özetinden AI'sız finans görünümü üretir.
 * - Ödenmiş (`odendi`) taksitler ve pasif hizmetler dışlanır.
 * - Hizmete bağlı ödeme tahsilat toplamına tam bir kez girer; hizmet yenilemeleri ayrı toplanır.
 * - `period_end` eksikse dilim `tarih_eksik` ve etiket `'tarih eksik'` olur.
 * - `domain_expiry_date` uyuşmazlığında tek satırda iki tarih ve tek uyarı üretilir.
 */
export function finansGorunumuHesapla(girdi: FinansHesapGirdisi): FinansGorunumu {
  const isGunu = istanbulGunu(girdi.simdiMs);
  const uyarilar: FinansUyari[] = [];
  const taksitler: FinansTaksitSatiri[] = [];
  const hizmetler: FinansHizmetSatiri[] = [];
  const hizmeteBagliTaksitler = new Map<string, string[]>();

  if (girdi.ozet !== null) {
    if (girdi.ozet.bilinmeyen_hizmet !== undefined) {
      uyarilar.push({
        ...girdi.ozet.bilinmeyen_hizmet,
        kod: 'bilinmeyen_hizmet_turu',
        mesaj: 'Bilinmeyen hizmet türündeki kalemler atlandı.',
      });
    }
    // 1. Ödenmemiş taksitler (id ile tekilleştir; `odendi` dışlanır).
    const gorulenTaksit = new Set<string>();
    for (const p of girdi.ozet.payments) {
      if (p.status === 'odendi' || gorulenTaksit.has(p.id)) continue;
      const vadeTarihi = tarihOnlyNormalize(p.due_date);
      if (vadeTarihi === null) continue;
      gorulenTaksit.add(p.id);
      const kalanGun = gunFarki(vadeTarihi, isGunu);
      const dilim = vadeDilimiBelirle(kalanGun);
      const saklananDurum = p.status === 'gecikti' ? 'gecikti' : 'bekliyor';
      const etkinDurum = kalanGun < 0 ? 'gecikti' : saklananDurum;
      const hizmetId = p.service_id ?? null;
      if (hizmetId !== null) {
        const liste = hizmeteBagliTaksitler.get(hizmetId) ?? [];
        liste.push(p.id);
        hizmeteBagliTaksitler.set(hizmetId, liste);
      }
      taksitler.push({
        id: p.id,
        kaynak: 'payment',
        kurum: MUSTERI_FINANSI_KURUMU,
        musteriId: p.customer_id,
        musteriAd: p.customer_name,
        etiket: p.label,
        vadeTarihi,
        kalanGun,
        dilim,
        saklananDurum,
        etkinDurum,
        tutarKurus: kurusaCevir(p.amount),
        paraBirimi: p.currency,
        hizmetId,
      });
    }

    // 2. Aktif hizmetler (id ile tekilleştir; pasif dışlanır).
    const aktifHizmetler: ShowcaseHizmet[] = [];
    const gorulenHizmet = new Set<string>();
    for (const s of girdi.ozet.services) {
      if (!s.is_active || gorulenHizmet.has(s.id)) continue;
      gorulenHizmet.add(s.id);
      aktifHizmetler.push(s);
    }

    // 3. ProjectDetail domain kayıtlarını aktif alan_adi hizmetleriyle uzlaştır (S7 §6, §8).
    const hizmeteEslesenDomain = new Map<string, ShowcaseDomain>();
    const eslesmeyenDomainler: Array<{ domain: ShowcaseDomain; cokluAlanAdi: boolean }> = [];
    for (const dom of girdi.ozet.domains ?? []) {
      if (dom.domain === null) {
        eslesmeyenDomainler.push({ domain: dom, cokluAlanAdi: dom.eslestirme_gerekli === true });
        continue;
      }
      const domainNorm = fqdnNormalize(dom.domain);
      const musteriAlanAdlari = aktifHizmetler.filter(
        (h) => h.customer_id === dom.customer_id && h.type === 'alan_adi',
      );
      const tamEslesme =
        domainNorm === null
          ? undefined
          : musteriAlanAdlari.find((h) => hizmetDomainEslesirMi(h, domainNorm));

      if (tamEslesme !== undefined) {
        hizmeteEslesenDomain.set(tamEslesme.id, dom);
      } else if (musteriAlanAdlari.length === 1) {
        const tek = musteriAlanAdlari[0];
        const hizmetAlan = fqdnNormalize(tek?.domain);
        // Tek alan_adi hizmeti varsa ve farklı açık domain adı taşımıyorsa güvenilir eşleşme.
        if (tek !== undefined && (hizmetAlan === null || domainNorm === null || hizmetAlan === domainNorm)) {
          hizmeteEslesenDomain.set(tek.id, dom);
        } else {
          eslesmeyenDomainler.push({ domain: dom, cokluAlanAdi: true });
        }
      } else {
        eslesmeyenDomainler.push({ domain: dom, cokluAlanAdi: musteriAlanAdlari.length > 1 });
      }
    }

    for (const s of aktifHizmetler) {
      const eslesenDom = hizmeteEslesenDomain.get(s.id);
      const vadeTarihi = tarihOnlyNormalize(s.period_end);
      const tarihEksik = vadeTarihi === null;
      const kalanGun = vadeTarihi === null ? null : gunFarki(vadeTarihi, isGunu);
      const dilim = vadeDilimiBelirle(kalanGun);
      const domainBitis = tarihOnlyNormalize(s.domain_expiry_date ?? eslesenDom?.domain_expiry_date);
      const alanAdi = fqdnNormalize(s.domain ?? eslesenDom?.domain ?? etikettenAlanAdi(s));
      const domainSahibi = s.domain_owner ?? eslesenDom?.domain_owner ?? null;
      const domainUyusmazligi = uyusmazlikOlustur(vadeTarihi, domainBitis);

      if (tarihEksik) {
        uyarilar.push({
          kod: 'tarih_eksik',
          kaynakId: s.id,
          musteriId: s.customer_id,
          mesaj: `${s.customer_name} · ${s.label ?? s.type}: ${TARIH_EKSIK_ETIKETI}`,
          hizmetBitisTarihi: null,
          domainBitisTarihi: domainBitis,
        });
      }
      if (domainUyusmazligi !== null) {
        uyarilar.push({
          kod: 'domain_tarih_uyusmazligi',
          kaynakId: s.id,
          musteriId: s.customer_id,
          mesaj: domainUyusmazligi.uyari,
          hizmetBitisTarihi: vadeTarihi,
          domainBitisTarihi: domainUyusmazligi.domainBitisTarihi,
        });
      }

      hizmetler.push({
        id: s.id,
        kaynak: 'customer_service',
        kurum: MUSTERI_FINANSI_KURUMU,
        musteriId: s.customer_id,
        musteriAd: s.customer_name,
        hizmetTuru: s.type,
        etiket: (s.label?.trim() || alanAdi || hizmetTuruEtiketi(s.type)),
        saglayici: s.provider ?? null,
        vadeTarihi,
        kalanGun,
        dilim,
        tarihEksik,
        vadeDurumEtiketi: tarihEksik ? TARIH_EKSIK_ETIKETI : null,
        tutarKurus: kurusaCevir(s.amount),
        paraBirimi: s.currency,
        alanAdi,
        domainSahibi,
        domainBitisTarihi: domainBitis,
        domainUyusmazligi,
        eslestirmeGerekli: false,
        bagliTaksitIdleri: [...new Set([...(hizmeteBagliTaksitler.get(s.id) ?? []), ...(s.linked_payment_ids ?? [])])],
        ...(s.in_totals === false ? { toplamaDahil: false } : {}),
      });
    }

    // Eşleşmeyen ProjectDetail domain kayıtları (çoklu domainde kör birleştirme yapılmaz, S7 §8).
    for (const { domain: dom, cokluAlanAdi } of eslesmeyenDomainler) {
      const domainBitis = tarihOnlyNormalize(dom.domain_expiry_date);
      const alanAdi = fqdnNormalize(dom.domain);
      const etiket = alanAdi ?? 'Proje alan adı';
      const kaynakId = dom.id ?? `domain:${dom.customer_id}:${etiket}`;
      const uyusmazlik = dom.hizmet_bitis_tarihi === undefined ? null : uyusmazlikOlustur(dom.hizmet_bitis_tarihi, domainBitis);
      const tarihEksik = domainBitis === null;
      const kalanGun = domainBitis === null ? null : gunFarki(domainBitis, isGunu);
      const dilim = vadeDilimiBelirle(kalanGun);

      if (cokluAlanAdi) {
        uyarilar.push({
          kod: 'eslestirme_gerekli',
          kaynakId,
          musteriId: dom.customer_id,
          mesaj: `${dom.customer_name} · ${etiket}: alan adı hizmetiyle eşleştirme gerekli`,
          hizmetBitisTarihi: null,
          domainBitisTarihi: domainBitis,
        });
      }
      if (uyusmazlik !== null) {
        uyarilar.push({
          kod: 'domain_tarih_uyusmazligi', kaynakId, musteriId: dom.customer_id, mesaj: uyusmazlik.uyari,
          hizmetBitisTarihi: uyusmazlik.hizmetBitisTarihi, domainBitisTarihi: uyusmazlik.domainBitisTarihi,
        });
      }
      if (tarihEksik) {
        uyarilar.push({
          kod: 'tarih_eksik',
          kaynakId,
          musteriId: dom.customer_id,
          mesaj: `${dom.customer_name} · ${etiket}: ${TARIH_EKSIK_ETIKETI}`,
          hizmetBitisTarihi: null,
          domainBitisTarihi: null,
        });
      }

      hizmetler.push({
        id: kaynakId,
        kaynak: 'project_domain',
        kurum: MUSTERI_FINANSI_KURUMU,
        musteriId: dom.customer_id,
        musteriAd: dom.customer_name,
        hizmetTuru: 'alan_adi',
        etiket,
        saglayici: null,
        vadeTarihi: domainBitis,
        kalanGun,
        dilim,
        tarihEksik,
        vadeDurumEtiketi: tarihEksik ? TARIH_EKSIK_ETIKETI : null,
        tutarKurus: null,
        paraBirimi: 'TRY',
        alanAdi,
        domainSahibi: dom.domain_owner ?? null,
        domainBitisTarihi: domainBitis,
        domainUyusmazligi: uyusmazlik,
        eslestirmeGerekli: cokluAlanAdi,
        bagliTaksitIdleri: [],
        ...(dom.id !== undefined ? { toplamaDahil: false } : {}),
      });
    }
  }

  // Deterministik sıralama (vadesi yakın olan önce; tarih eksik sonda).
  taksitler.sort((a, b) => a.vadeTarihi.localeCompare(b.vadeTarihi) || a.id.localeCompare(b.id));
  hizmetler.sort((a, b) => {
    if (a.vadeTarihi === null && b.vadeTarihi === null) return a.id.localeCompare(b.id);
    if (a.vadeTarihi === null) return 1;
    if (b.vadeTarihi === null) return -1;
    return a.vadeTarihi.localeCompare(b.vadeTarihi) || a.id.localeCompare(b.id);
  });

  const dilimler: FinansGorunumu['dilimler'] = {
    gecikmis: bosDilimOzeti('gecikmis'),
    bugun: bosDilimOzeti('bugun'),
    gun_1_7: bosDilimOzeti('gun_1_7'),
    gun_8_30: bosDilimOzeti('gun_8_30'),
    ileri: bosDilimOzeti('ileri'),
    tarih_eksik: bosDilimOzeti('tarih_eksik'),
  };
  const tahsilatToplami = bosParaToplami();
  const yenilemeToplami = bosParaToplami();

  for (const t of taksitler) {
    const d = dilimler[t.dilim];
    d.taksitAdedi += 1;
    paraToplaminaEkle(d.tahsilat, t.tutarKurus, t.paraBirimi);
    paraToplaminaEkle(tahsilatToplami, t.tutarKurus, t.paraBirimi);
  }
  for (const h of hizmetler) {
    const d = dilimler[h.dilim];
    d.hizmetAdedi += 1;
    if (h.toplamaDahil === false) continue;
    paraToplaminaEkle(d.yenileme, h.tutarKurus, h.paraBirimi);
    paraToplaminaEkle(yenilemeToplami, h.tutarKurus, h.paraBirimi);
  }

  return {
    kurum: MUSTERI_FINANSI_KURUMU,
    durum: girdi.durum,
    elleYenileGerekli: girdi.elleYenileGerekli,
    eskiVeriEtiketi: eskiVeriEtiketiUret(girdi.durum, girdi.sonBasariliYenilemeMs),
    isGunu,
    sonBasariliYenilemeMs: girdi.sonBasariliYenilemeMs,
    sunucuZamani: girdi.ozet?.as_of ?? null,
    taksitler,
    hizmetler,
    dilimler,
    tahsilatToplami,
    yenilemeToplami,
    uyarilar,
    hatalar: [...girdi.hatalar],
  };
}
