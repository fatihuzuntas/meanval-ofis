// Müşteri yansıması ekranı için saf etiket, ton, kesit zamanı, para toplamı ve arama yardımcıları.
import {
  hizmetTuruEtiketi,
  type HesapSahibi, type MusteriIliskisi, type MusteriListeSatiri, type MusteriOdemeSatiri, type MusteriSonHataKodu,
  type BakimRozeti, type MusteriYansimaDurumu, type Odeyen, type ParaBirimi, type ParaBirimiToplamlari, type TeklifDurumu,
  type YansitmaKipi,
} from '@ofis/contracts';
import { aramaSuz } from '../../ortak/arama.js';
import { paraMetni, zamanMetni } from '../../ortak/bicim.js';
import type { Ton } from '../../tasarim/ton.js';
import { BAKIM_ROZET_ETIKETLERI, BAKIM_ROZET_TONU } from './bakimGosterim.js';

export const YANSIMA_DURUMU_ETIKETLERI: Readonly<Record<MusteriYansimaDurumu, string>> = {
  guncel: 'Güncel',
  eski: 'Eski veri',
  erisim_yok: 'Erişim yok',
};

export const YANSIMA_DURUMU_TONU: Readonly<Record<MusteriYansimaDurumu, Ton>> = {
  guncel: 'iyi',
  eski: 'uyari',
  erisim_yok: 'hata',
};

const ILISKI_ETIKETLERI: Readonly<Record<MusteriIliskisi, string>> = {
  dogrudan: 'Doğrudan',
  ortak_uzerinden: 'Ortak üzerinden',
  ic_marka: 'İç marka',
};

const ILISKI_TONU: Readonly<Record<MusteriIliskisi, Ton>> = {
  dogrudan: 'iyi',
  ortak_uzerinden: 'surec',
  ic_marka: 'durgun',
};

export function iliskiEtiketi(iliski: MusteriIliskisi | null): string {
  return iliski === null ? 'Belirlenmedi' : ILISKI_ETIKETLERI[iliski];
}

export function iliskiTonu(iliski: MusteriIliskisi | null): Ton {
  return iliski === null ? 'bilinmiyor' : ILISKI_TONU[iliski];
}

export const HESAP_SAHIBI_ETIKETLERI: Readonly<Record<HesapSahibi, string>> = {
  biz: 'Biz',
  musteri: 'Müşteri',
  bilinmiyor: 'Bilinmiyor',
};

export const HESAP_SAHIBI_TONU: Readonly<Record<HesapSahibi, Ton>> = {
  biz: 'surec',
  musteri: 'durgun',
  bilinmiyor: 'bilinmiyor',
};

export const ODEYEN_ETIKETLERI: Readonly<Record<Odeyen, string>> = {
  biz: 'Biz',
  musteri: 'Müşteri',
  bilinmiyor: 'Bilinmiyor',
};

export const ODEYEN_TONU: Readonly<Record<Odeyen, Ton>> = {
  biz: 'surec',
  musteri: 'durgun',
  bilinmiyor: 'bilinmiyor',
};

export const YANSITMA_ETIKETLERI: Readonly<Record<YansitmaKipi, string>> = {
  ayri: 'Ayrı',
  bakima_dahil: 'Bakıma dahil',
  yok: 'Yok',
  dogrulanacak: 'Doğrulanacak',
};

export const YANSITMA_TONU: Readonly<Record<YansitmaKipi, Ton>> = {
  ayri: 'iyi',
  bakima_dahil: 'surec',
  yok: 'durgun',
  dogrulanacak: 'uyari',
};

export const TEKLIF_DURUMU_ETIKETLERI: Readonly<Record<TeklifDurumu, string>> = {
  taslak: 'Taslak',
  gonderildi: 'Gönderildi',
  kabul: 'Kabul',
  red: 'Red',
};

export const TEKLIF_DURUMU_TONU: Readonly<Record<TeklifDurumu, Ton>> = {
  taslak: 'durgun',
  gonderildi: 'surec',
  kabul: 'iyi',
  red: 'hata',
};

const YANSIMA_HATA_METINLERI: Readonly<Record<MusteriSonHataKodu, string>> = {
  erisim_yok: 'Showcase defter anahtarı ya da hedef adresi tanımlı değil',
  hiz_siniri: 'Showcase hız sınırına ulaşıldı; biraz sonra yeniden dene',
  zaman_asimi: 'Showcase yanıtı zaman aşımına uğradı',
  yetkisiz: 'Showcase defter anahtarı reddedildi',
  kapsam_reddedildi: 'Defter anahtarının ledger:read kapsamı yok',
  servis_kullanilamiyor: 'Showcase servisi geçici olarak kullanılamıyor',
  ag_hatasi: 'Showcase sunucusuna ulaşılamadı',
  gecersiz_yanit: 'Showcase kesit yanıtı doğrulanamadı',
  http_hatasi: 'Showcase beklenmeyen hata döndü',
  yerel_yazim: 'Kesit yerel veritabanına yazılamadı; önceki kopya duruyor',
};

export function yansimaHataMetni(kod: MusteriSonHataKodu): string {
  return YANSIMA_HATA_METINLERI[kod];
}

export function odemeDurumuGosterim(o: Pick<MusteriOdemeSatiri, 'durum' | 'gecikmis'>): { etiket: string; ton: Ton } {
  if (o.durum === 'odendi') return { etiket: 'Ödendi', ton: 'iyi' };
  if (o.gecikmis) return { etiket: 'Gecikti', ton: 'hata' };
  return { etiket: 'Bekliyor', ton: 'uyari' };
}

/** Başlıkta gösterilen son kesit zamanı metni (kesitAt öncelikli, yoksa cekildiAt). */
export function kesitZamaniMetni(kesitAt: number | null, cekildiAt: number | null = null): string {
  const an = kesitAt ?? cekildiAt;
  return an === null ? 'Son kesit: Henüz çekilmedi' : `Son kesit: ${zamanMetni(an)}`;
}

export interface ParaParcasi {
  readonly paraBirimi: ParaBirimi;
  readonly metin: string;
  readonly adet: number;
}

/** Para birimlerini birbirine karıştırmadan ayrı satırlara böler. */
export function paraToplamiParcalari(toplam: ParaBirimiToplamlari): ParaParcasi[] {
  const sonuc: ParaParcasi[] = [];
  for (const paraBirimi of ['TRY', 'USD', 'EUR'] as const) {
    const o = toplam[paraBirimi];
    if (o.adet > 0 || o.toplamKurus !== 0) {
      sonuc.push({ paraBirimi, metin: paraMetni(o.toplamKurus, paraBirimi), adet: o.adet });
    }
  }
  return sonuc;
}

export function musteriAramaAlanlari(m: MusteriListeSatiri): (string | null | undefined)[] {
  return [
    m.ad,
    m.sirket,
    m.crmDurumu,
    iliskiEtiketi(m.iliski),
    m.sonrakiYenileme === null ? null : hizmetTuruEtiketi(m.sonrakiYenileme.tur),
  ];
}

export function musteriAramaSuz(musteriler: readonly MusteriListeSatiri[], sorgu: string): readonly MusteriListeSatiri[] {
  return aramaSuz(musteriler, sorgu, musteriAramaAlanlari);
}

/** Liste hücresi: bekçi rozeti yoksa (veri henüz gelmedi ya da alınamadı) null. */
export function yillikUcretGosterim(rozet: BakimRozeti | undefined): { etiket: string; ton: Ton } | null {
  return rozet === undefined ? null : { etiket: BAKIM_ROZET_ETIKETLERI[rozet], ton: BAKIM_ROZET_TONU[rozet] };
}
