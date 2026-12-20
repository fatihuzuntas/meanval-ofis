// Tek vade outbox üreticisi (v4 §27.2 "Tek üretici", plan §21.2-§21.3).
// Günlük 09:00 Europe/Istanbul kontrolünde vade pencerelerinden outbox adayları üretir.
// Anahtar biçimi: vade:<kaynak>:<kaynakId>:<vadeTarihi>:<pencere>:<kanal>
import type {
  GizlilikSinifi,
  OutboxKanali,
  VadeBildirimKonusu,
  VadeKalemi,
  VadeKaynagi,
} from '@ofis/contracts';
import type { VadeTeslimKimligi } from './birlestir.js';
import { gunFarki, istanbulZamani, tarihOnlyNormalize } from '../finans/tarih.js';

export const VARSAYILAN_PENCERE_GUN: readonly number[] = [30, 7, 0];
export const VARSAYILAN_KONTROL_SAATI = '09:00';
export const VARSAYILAN_VADE_KANALLARI: readonly OutboxKanali[] = ['mac'];

const GECERLI_KAYNAKLAR: ReadonlySet<string> = new Set<VadeKaynagi>([
  'payment',
  'customer_service',
  'project_domain',
  'bill',
]);
const GECERLI_KANALLAR: ReadonlySet<string> = new Set<OutboxKanali>(['telegram', 'mac']);

export interface VadeDedupeParcalari {
  kaynak: VadeKaynagi;
  kaynakId: string;
  vadeTarihi: string;
  pencere: number;
  kanal: OutboxKanali;
}

/** v4 §27.2 kanonik tekilleştirme anahtarı: vade:<kaynak>:<kaynakId>:<vadeTarihi>:<pencere>:<kanal> */
export function vadeDedupeAnahtari(p: VadeDedupeParcalari): string {
  return `vade:${p.kaynak}:${p.kaynakId}:${p.vadeTarihi}:${p.pencere}:${p.kanal}`;
}

/** Kanonik vade anahtarını ayrıştırır; geçersizse null döner. */
export function vadeDedupeAnahtariCoz(anahtar: string): VadeDedupeParcalari | null {
  if (!anahtar.startsWith('vade:')) return null;
  const parcalar = anahtar.split(':');
  // En az 6 parça: ['vade', kaynak, ...kaynakId, vadeTarihi, pencere, kanal]
  if (parcalar.length < 6) return null;
  const kaynak = parcalar[1];
  const kanal = parcalar.at(-1);
  const pencereStr = parcalar.at(-2);
  const vadeTarihi = parcalar.at(-3);
  const kaynakId = parcalar.slice(2, -3).join(':');
  if (
    kaynak === undefined ||
    kanal === undefined ||
    pencereStr === undefined ||
    vadeTarihi === undefined ||
    kaynakId.length === 0
  ) {
    return null;
  }
  if (!GECERLI_KAYNAKLAR.has(kaynak) || !GECERLI_KANALLAR.has(kanal)) return null;
  if (tarihOnlyNormalize(vadeTarihi) !== vadeTarihi) return null;
  if (!/^\d+$/.test(pencereStr)) return null;
  return {
    kaynak: kaynak as VadeKaynagi,
    kaynakId,
    vadeTarihi,
    pencere: Number(pencereStr),
    kanal: kanal as OutboxKanali,
  };
}

/** Verilen anın Europe/Istanbul yerel saatinde kontrol saatine (varsayılan 09:00) ulaşıp ulaşmadığını denetler. */
export function vadeKontrolZamaniGeldiMi(simdiMs: number, kontrolSaati: string = VARSAYILAN_KONTROL_SAATI): boolean {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(kontrolSaati);
  if (!m) throw new RangeError(`Geçersiz kontrolSaati: ${kontrolSaati}`);
  const hedefDk = Number(m[1]) * 60 + Number(m[2]);
  const simdi = istanbulZamani(simdiMs);
  return simdi.saat * 60 + simdi.dakika >= hedefDk;
}

export interface MevcutVadeOutboxSatiri {
  dedupeKey: string;
  status: 'bekliyor' | 'gonderildi' | 'teslim_edilemedi' | 'gecersiz';
}

export interface VadeOutboxPayload {
  kaynak: VadeKaynagi;
  kaynakId: string;
  kurum: string;
  tur: string;
  yon: VadeKalemi['yon'];
  vadeTarihi: string;
  pencere: number;
  kalanGun: number;
  grup?: string;
  /** Showcase iş kalemlerine ait ayrıntılar. */
  etiket?: string;
  tutarKurus?: number;
  paraBirimi?: string;
  ekTarih?: string;
  uyari?: string;
}

export interface VadeOutboxAdayi {
  dedupeKey: string;
  topic: VadeBildirimKonusu;
  refId: string;
  orgId: string;
  channel: OutboxKanali;
  sensitivity: GizlilikSinifi;
  kaynak: VadeKaynagi;
  kaynakId: string;
  vadeTarihi: string;
  pencere: number;
  kalanGun: number;
  grup?: string;
  payload: VadeOutboxPayload | { kimlik: string } | Record<string, never>;
}

export interface VadeUreticiGirdisi {
  kalemler: readonly VadeKalemi[];
  simdiMs: number;
  /** ofis.yaml `vade.pencereGun` (varsayılan [30, 7, 0]; 0 = vade günü). */
  pencereGun?: readonly number[];
  kanallar?: readonly OutboxKanali[];
  /** Günlük kontrol saati (Europe/Istanbul, varsayılan '09:00'). */
  kontrolSaati?: string;
  /** true (varsayılan): 09:00 öncesi aday üretmez; false: saat kontrolünü atlar. */
  saatKontrolu?: boolean;
  /** Mevcut outbox satırları (tekilleştirme ve tarih değişikliğinde geçersizleştirme için). */
  mevcutSatirlar?: readonly MevcutVadeOutboxSatiri[];
  teslimKimlikleri?: ReadonlyMap<string, VadeTeslimKimligi>;
  /**
   * Bu çalıştırmada eksiksiz okunan kaynak türleri.
   * Bir kaynak bu kümedeyse ve eski bekleyen kalemi artık listede yoksa (ödendi/pasif), geçersizlenir.
   */
  etkinKaynaklar?: readonly VadeKaynagi[];
}

export interface VadeUreticiSonucu {
  isGunu: string;
  erken: boolean;
  adaylar: VadeOutboxAdayi[];
  gecersizAnahtarlar: string[];
  atlananEksikTarih: string[];
}

function konuBelirle(kaynak: VadeKaynagi): VadeBildirimKonusu {
  if (kaynak === 'payment') return 'payment_due';
  if (kaynak === 'bill') return 'bill_due';
  return 'service_expiring';
}

function pencereSec(kalanGun: number, siraliPencereler: readonly number[]): number | null {
  for (const p of siraliPencereler) {
    if (kalanGun <= p) return p;
  }
  return null;
}

function kaynakCifti(kaynak: VadeKaynagi, kaynakId: string): string {
  return `${kaynak}:${kaynakId}`;
}

/**
 * Tek vade üreticisi: 09:00 Europe/Istanbul kontrolünde vade pencerelerinden outbox adayları üretir.
 * - Vade tarihi anahtardadır: ardışık dönemler (ocak/şubat) her pencerede ayrı teslim alır.
 * - Tarih düzeltilirse eski tarihin bekleyen satırı `gecersizAnahtarlar`a girer, yeni tarih yeni anahtar alır.
 * - `kurum === 'kisisel'` (`ozel`) satırının payload'ı yalnız opak referans taşır; etiket ve tutar girmez.
 */
export function uretici(girdi: VadeUreticiGirdisi): VadeUreticiSonucu {
  const isGunu = istanbulZamani(girdi.simdiMs).gun;
  const kontrolSaati = girdi.kontrolSaati ?? VARSAYILAN_KONTROL_SAATI;
  const saatKontrolu = girdi.saatKontrolu ?? true;

  const erken = saatKontrolu && !vadeKontrolZamaniGeldiMi(girdi.simdiMs, kontrolSaati);

  const pencereler = [...new Set(girdi.pencereGun ?? VARSAYILAN_PENCERE_GUN)]
    .filter((n) => Number.isInteger(n) && n >= 0)
    .sort((a, b) => a - b);
  const kanallar = [...new Set(girdi.kanallar ?? VARSAYILAN_VADE_KANALLARI)];
  const mevcutSatirlar = girdi.mevcutSatirlar ?? [];
  const mevcutAnahtarlar = new Set(mevcutSatirlar.filter(s => s.status !== 'gecersiz').map((s) => s.dedupeKey));
  const etkinKaynakSeti = new Set<VadeKaynagi>(girdi.etkinKaynaklar ?? []);

  const kimlikler = girdi.teslimKimlikleri ?? new Map<string, VadeTeslimKimligi>();
  const guncelVade = new Map<string, string | null>();
  for (const k of girdi.kalemler) {
    const cift = kaynakCifti(k.kaynak, k.kaynakId);
    const tarih = tarihOnlyNormalize(k.vade);
    const kimlik = kimlikler.get(cift);
    const donem = tarih === null ? null : kimlik?.donem ?? tarih;
    guncelVade.set(cift, donem);
    if (kimlik) guncelVade.set(kaynakCifti(kimlik.kaynak, kimlik.kaynakId), donem);
  }
  for (const [cift, k] of kimlikler) {
    const anahtar = kaynakCifti(k.kaynak, k.kaynakId);
    if (guncelVade.has(anahtar) && !guncelVade.has(cift)) guncelVade.set(cift, guncelVade.get(anahtar) ?? null);
  }
  // Daha önce kaynak anahtarıyla açılmış aynı dönem satırı da teslim sayılır.
  for (const satir of mevcutSatirlar) {
    if (satir.status === 'gecersiz') continue;
    const p = vadeDedupeAnahtariCoz(satir.dedupeKey);
    if (!p) continue;
    const cift = kaynakCifti(p.kaynak, p.kaynakId);
    const k = kimlikler.get(cift);
    if (k && p.vadeTarihi === guncelVade.get(cift)) {
      mevcutAnahtarlar.add(vadeDedupeAnahtari({ ...p, ...k, vadeTarihi: k.donem ?? p.vadeTarihi }));
    }
  }

  // Eski tarihli veya artık geçersiz bekleyen satırları belirle (v4 §27.2, s.1487).
  const gecersizAnahtarlar: string[] = [];
  for (const satir of mevcutSatirlar) {
    if (satir.status !== 'bekliyor') continue;
    const parca = vadeDedupeAnahtariCoz(satir.dedupeKey);
    if (parca === null) continue;
    if (!kanallar.includes(parca.kanal)) {
      gecersizAnahtarlar.push(satir.dedupeKey);
      continue;
    }
    const cift = kaynakCifti(parca.kaynak, parca.kaynakId);
    if (guncelVade.has(cift)) {
      const yeniTarih = guncelVade.get(cift) ?? null;
      if (yeniTarih !== parca.vadeTarihi) {
        gecersizAnahtarlar.push(satir.dedupeKey);
      }
    } else if (etkinKaynakSeti.has(parca.kaynak)) {
      // Kaynak eksiksiz okundu ama kalem artık yok (ödendi/pasif/iptal) → bekleyen bildirim geçersiz.
      gecersizAnahtarlar.push(satir.dedupeKey);
    }
  }

  const adaylar: VadeOutboxAdayi[] = [];
  const atlananEksikTarih: string[] = [];
  const uretilenAnahtarlar = new Set<string>();

  for (const kalem of girdi.kalemler) {
    if (erken) break;
    const vadeTarihi = guncelVade.get(kaynakCifti(kalem.kaynak, kalem.kaynakId));
    if (vadeTarihi == null) {
      atlananEksikTarih.push(kalem.kaynakId);
      continue;
    }
    const kalanGun = gunFarki(vadeTarihi, isGunu);
    const kimlik = kimlikler.get(kaynakCifti(kalem.kaynak, kalem.kaynakId));
    const pencere = pencereSec(kalanGun, pencereler);
    if (pencere === null) continue;

    const topic = konuBelirle(kalem.kaynak);
    const sensitivity: GizlilikSinifi = kalem.kurum === 'kisisel' ? 'ozel' : kalem.sinif;
    const showcaseAyrintisi = sensitivity === 'is' && kalem.kaynak !== 'bill';

    for (const kanal of kanallar) {
      const dedupeKey = vadeDedupeAnahtari({
        kaynak: kimlik?.kaynak ?? kalem.kaynak,
        kaynakId: kimlik?.kaynakId ?? kalem.kaynakId,
        vadeTarihi,
        pencere,
        kanal,
      });
      if (uretilenAnahtarlar.has(dedupeKey) || mevcutAnahtarlar.has(dedupeKey)) continue;
      uretilenAnahtarlar.add(dedupeKey);

      const payload = sensitivity !== 'is' ? { kimlik: kalem.kaynakId } : kanal === 'mac' ? {} : {
        kaynak: kalem.kaynak,
        kaynakId: kalem.kaynakId,
        kurum: kalem.kurum,
        tur: kalem.tur,
        yon: kalem.yon,
        vadeTarihi,
        pencere,
        kalanGun,
        ...(kalem.grup !== undefined ? { grup: kalem.grup } : {}),
        ...(showcaseAyrintisi && kalem.etiket !== undefined ? { etiket: kalem.etiket } : {}),
        ...(showcaseAyrintisi && kalem.tutar !== undefined
          ? { tutarKurus: kalem.tutar.kurus, paraBirimi: kalem.tutar.paraBirimi }
          : {}),
        ...(showcaseAyrintisi && kalem.ekTarih !== undefined ? { ekTarih: kalem.ekTarih } : {}),
        ...(showcaseAyrintisi && kalem.uyari !== undefined ? { uyari: kalem.uyari } : {}),
      };

      adaylar.push({
        dedupeKey,
        topic,
        refId: kalem.kaynakId,
        orgId: kalem.kurum,
        channel: kanal,
        sensitivity,
        kaynak: kalem.kaynak,
        kaynakId: kalem.kaynakId,
        vadeTarihi,
        pencere,
        kalanGun,
        ...(kalem.grup !== undefined ? { grup: kalem.grup } : {}),
        payload,
      });
    }
  }

  return { isGunu, erken, adaylar, gecersizAnahtarlar, atlananEksikTarih };
}

/**
 * Aynı günün 09:00 çalışmasına düşen aynı gruptaki adayları kanal bazında gruplar (v4 §27.2).
 * Gruptaki her aday kendi dedupeKey'ini korur; gönderim katmanı tek mesajda çok satır sunabilir.
 */
export function vadeAdaylariniGrupla(adaylar: readonly VadeOutboxAdayi[]): VadeOutboxAdayi[][] {
  const gruplar = new Map<string, VadeOutboxAdayi[]>();
  const sonuc: VadeOutboxAdayi[][] = [];
  for (const aday of adaylar) {
    if (aday.grup === undefined) {
      sonuc.push([aday]);
      continue;
    }
    const anahtar = `${aday.channel}|${aday.grup}`;
    let mevcut = gruplar.get(anahtar);
    if (mevcut === undefined) {
      mevcut = [];
      gruplar.set(anahtar, mevcut);
      sonuc.push(mevcut);
    }
    mevcut.push(aday);
  }
  return sonuc;
}
