import type {
  BackendDurumu, BackendKaynagi, BakimEylemi, BakimFiyatKaynagi, BakimTarifeBilgisi, Katalog, KurBilgisi, OneriVerisi,
} from '@ofis/contracts';
import { gunFarki } from '../finans/tarih.js';
import type { HizmetYansimaSatiri, MusteriYansimaSatiri, OdemeYansimaSatiri } from '../musteri/depo.js';
import type { KartTaslagi } from '../oneri/depo.js';
import { acikOdeme, dahilMi, donemAlacaklari, yillikUcretBekcisi, type BekciSonucu } from './bekci.js';
import { donemSinirlari, type Donem } from './donem.js';
import { takvimAdimi } from './takvim.js';

export interface FiyatKarari {
  hizmet_id: string;
  donem_bitis: string;
  fiyat_kurus: number;
  para_birimi: string;
  fiyat_kaynagi: Exclude<BakimFiyatKaynagi, 'yok'>;
}
export interface BakimPlanGirdisi {
  bugun: string;
  musteri: MusteriYansimaSatiri;
  hizmetler: readonly HizmetYansimaSatiri[];
  odemeler: readonly OdemeYansimaSatiri[];
  fiyatKararlari: readonly FiyatKarari[];
  /** Etkin katalogdaki yıllık bakım tarifesi; yoksa önceki davranış (satır tutarı). */
  tarife?: Katalog['bakimTarifesi'];
  backend?: BackendDurumu;
  backendKaynagi?: BackendKaynagi;
  /** Ödeyecek etiketi olan hizmetler (üçüncü kişi öder). */
  odeyecekler?: ReadonlySet<string>;
  /** Döviz kuru (bugün geçerli); verilmezse kartta TL karşılığı yok. */
  kur?: (para: string, gun: string) => KurBilgisi | null;
  /** TCMB bülteni ödeme günü için güncel mi (arada yayımlanmış ama çekilememiş bülten yok); verilmezse güncel sayılır. */
  kurGuncel?: (kur: KurBilgisi, gun: string) => boolean;
}

const erteleme = 'showcase_erteleme';

function eylemler(eylem: BakimEylemi, ...diger: BakimEylemi[]) {
  return { eylem, eylemler: [eylem, ...diger] };
}

/** Tarife bilgisi kartta görünür; `uyumlu` değilse satırın para biriminde tarife rakamı önerilmez. */
function tarifeBilgisi(g: BakimPlanGirdisi, paraBirimi: string): BakimTarifeBilgisi | undefined {
  const t = g.tarife ?? null;
  return t === null ? undefined : {
    paraBirimi: t.paraBirimi, backendsizKurus: t.backendsizKurus, backendliKurus: t.backendliKurus,
    backend: g.backend ?? 'bilinmiyor', backendKaynagi: g.backendKaynagi ?? 'yok', uyumlu: t.paraBirimi === paraBirimi,
  };
}

/** Birim TRY değilse ve kur bulunduysa kartın TL karşılığı için `kur`. */
function kurEki(g: BakimPlanGirdisi, paraBirimi: string): { kur?: KurBilgisi } {
  const kur = paraBirimi === 'TRY' ? null : g.kur?.(paraBirimi, g.bugun) ?? null;
  return kur === null ? {} : { kur };
}

/** Sıra: dönem kararı → önceki yıl alacağı → tarife (backend biliniyor, para birimi uyumlu) → satır tutarı → yok. */
function fiyatOnerisi(g: BakimPlanGirdisi, h: HizmetYansimaSatiri, d: Donem) {
  const paraBirimi = h.para_birimi;
  const tarife = tarifeBilgisi(g, paraBirimi);
  const ek = tarife === undefined ? {} : { tarife };
  const karar = g.fiyatKararlari.find((f) => f.hizmet_id === h.id && f.donem_bitis === d.bitis && f.para_birimi === paraBirimi);
  if (karar !== undefined) return { tutarKurus: karar.fiyat_kurus, paraBirimi, fiyatKaynagi: karar.fiyat_kaynagi, ...ek };
  const onceki = donemAlacaklari(g.odemeler, h.id, d.baslangic).filter((o) => o.para_birimi === paraBirimi);
  const toplam = onceki.reduce((t, o) => t + (o.tutar_kurus ?? 0), 0);
  if (toplam > 0 && Number.isSafeInteger(toplam)) return { tutarKurus: toplam, paraBirimi, fiyatKaynagi: 'onceki_yil' as const, ...ek };
  if (tarife?.uyumlu === true && tarife.backend !== 'bilinmiyor') {
    const tutarKurus = tarife.backend === 'var' ? tarife.backendliKurus : tarife.backendsizKurus;
    return { tutarKurus, paraBirimi, fiyatKaynagi: 'tarife' as const, ...ek };
  }
  if (h.tutar_kurus !== null && h.tutar_kurus > 0) return { tutarKurus: h.tutar_kurus, paraBirimi, fiyatKaynagi: 'satir' as const, ...ek };
  return { tutarKurus: null, paraBirimi, fiyatKaynagi: 'yok' as const, ...ek };
}

export function bakimPlani(g: BakimPlanGirdisi, sonuc: BekciSonucu = yillikUcretBekcisi(g)): KartTaslagi[] {
  if (sonuc.kapsam !== 'icinde') return [];
  const kartlar: KartTaslagi[] = [];
  const m = g.musteri;
  const h = g.hizmetler.find((s) => s.id === sonuc.bakim?.hizmetId);
  // Kartta ve onayda hangi müşteriye yazıldığı görünsün; ad yalnız yerel tabloda, olaya girmez.
  const ekle = (dedupeKey: string, veri: OneriVerisi, kanitOzeti: string): void => {
    kartlar.push({ dedupeKey, musteriId: m.id, hizmetId: h?.id ?? null, varlik: m.ad, veri, kanitOzeti });
  };
  // Showcase göçü eski hizmet ödemelerini dönemsiz `hizmet` türünde bıraktı; bekçi onları görmez.
  const eskiOdemeNotu = h !== undefined && g.odemeler.some((o) => o.hizmet_id === h.id && o.silindi_at === null
    && o.tur !== null && o.tur !== 'bakim') ? ' Satıra bağlı dönemsiz eski ödeme var; ödenmiş dönemi "bakıma dahil bitiş" ile işaretleyin.' : '';
  const ihlaliEkle = (kod: 'bakim_yok' | 'tutar_yok' | 'kok_eksik' | 'donem_tahsil_edilmedi',
    aciklama: string, donem: Donem | null = null, odemeId: string | null = null): void => {
    // Döviz alacağı bu karttan "Ödendi" yapılmaz: TL ve kur yalnız tahsilat kartında sorulur (yoksa alacak tam kapanırdı).
    const alacakPara = odemeId === null ? undefined : g.odemeler.find((o) => o.id === odemeId)?.para_birimi;
    const doviz = alacakPara !== undefined && alacakPara !== 'TRY';
    const eylem = kod === 'bakim_yok' ? 'showcase_bakim_satiri' : kod === 'donem_tahsil_edilmedi'
      ? (odemeId === null ? 'showcase_bakim_alacagi' : doviz ? erteleme : 'showcase_odendi') : 'showcase_bakim_duzelt';
    ekle(`bekci:${m.id}:${kod}:${donem?.bitis ?? h?.id ?? m.ucret_erteleme_bitis ?? '-'}`, {
      tur: 'yillik_ucret_ihlali', kod, ...(eylem === erteleme ? eylemler(erteleme) : eylemler(eylem, erteleme)),
      kokOnerisi: kod === 'kok_eksik' ? h?.donem_baslangic ?? null : null,
      odemeId, donemBaslangic: donem?.baslangic ?? null, donemBitis: donem?.bitis ?? null, paraBirimi: h?.para_birimi ?? null,
    }, (kod === 'kok_eksik' || kod === 'donem_tahsil_edilmedi' ? aciklama + eskiOdemeNotu : aciklama)
      + (eylem === erteleme ? ' Ödemeyi "Açık bakım alacağı" kartından TL ve kurla gir.' : ''));
  };
  for (const i of sonuc.ihlaller) {
    if (i.kod === 'bakim_yok') ihlaliEkle(i.kod, 'Aktif bakım satırı eksik.');
    if (i.kod === 'tutar_yok') ihlaliEkle(i.kod, 'Bakım tutarı eksik.');
    if (i.kod === 'donem_tahsil_edilmedi') ihlaliEkle(i.kod, 'Önceki bakım dönemi tahsil edilmedi.', i.donem, i.odemeId);
  }
  if (sonuc.durum === 'kok_eksik') ihlaliEkle('kok_eksik', 'Bakım dönemi kökü eksik.');
  if (h?.kok_tarih == null || sonuc.bakim === null) return kartlar;

  const { onceki, mevcut } = sonuc.bakim;
  const sonraki = donemSinirlari(h.kok_tarih, (mevcut?.k ?? 0) + 1);
  for (const d of [onceki, mevcut, sonraki]) {
    if (d === null || dahilMi(h, d)) continue;
    const alacaklar = donemAlacaklari(g.odemeler, h.id, d.bitis);
    for (const o of alacaklar) {
      if (!acikOdeme(o) || o.tutar_kurus === null) continue;
      ekle(`tahsilat:${o.id}`, {
        // Faturaya bağlı alacak bölünemez (Showcase 409 `payment_already_invoiced`); tam ödeme kalır.
        tur: 'tahsilat', ...eylemler('showcase_odendi', ...(o.tutar_kurus > 1 && o.fatura_id === null ? ['showcase_bol' as const] : [])),
        odemeId: o.id, donemBaslangic: d.baslangic, donemBitis: d.bitis,
        tutarKurus: o.tutar_kurus, paraBirimi: o.para_birimi, vade: o.vade, ...kurEki(g, o.para_birimi),
      }, 'Açık bakım alacağı.');
    }
    if (d === onceki || alacaklar.length > 0) continue;
    const kalanGun = gunFarki(d.baslangic, g.bugun);
    const adim = takvimAdimi('bakim', kalanGun);
    if (adim === null) continue;
    const fiyat = fiyatOnerisi(g, h, d);
    const alanlar = { donemBaslangic: d.baslangic, donemBitis: d.bitis, ...fiyat, ...kurEki(g, fiyat.paraBirimi) };
    // Tarife başka para biriminde: satırın para birimi kartın düzeltme eylemiyle (onaylı) değiştirilebilir.
    const duzelt: BakimEylemi[] = fiyat.tarife?.uyumlu === false ? ['showcase_bakim_duzelt'] : [];
    const aciklama = fiyat.tutarKurus === null ? 'Fiyat belirlenecek.' : 'Bakım dönemi fiyatı önerildi.';
    const taslakAciklamasi = kalanGun <= 0 ? aciklama + eskiOdemeNotu : aciklama;
    if (adim === 'fiyat_onerisi') {
      if (!g.fiyatKararlari.some((f) => f.hizmet_id === h.id && f.donem_bitis === d.bitis && f.para_birimi === h.para_birimi)) {
        ekle(`fiyat:${h.id}:${d.bitis}`, { tur: 'fiyat', ...eylemler('fiyat_onayi', ...duzelt), ...alanlar }, aciklama);
      }
      continue;
    }
    ekle(`yenileme:${h.id}:${d.bitis}`, {
      tur: 'yenileme_taslagi', ...eylemler('showcase_bakim_alacagi', erteleme, ...duzelt), ...alanlar,
      gecikmis: kalanGun <= 0, adim,
    }, taslakAciklamasi);
  }
  return kartlar;
}
