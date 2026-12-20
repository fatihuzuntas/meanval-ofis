// Saf toplu "fatura gerekmez" kartı: varsayılanla muaf sayılan (belgesiz, işaretsiz) ödenmiş alacaklar tek kartta.
// Kimliğe göre sıralı ilk 50 alacak alınır; anahtar kümenin özetidir, küme değişince yeni kart açılır (kalanlar
// sonraki karta düşer, aynı anahtar yinelenen yazım üretmez).
import { createHash } from 'node:crypto';
import { FATURA_TOPLU_AZAMI, type FaturaTopluMuafVerisi } from '@ofis/contracts';
import { bosParaToplami } from '../finans/hesap.js';
import { alacagaEkle } from '../musteri/gorunum.js';
import type { KartTaslagi } from '../oneri/depo.js';
import type { FaturaAlacagi } from './kuyruk.js';

export const topluAnahtari = (odemeIdleri: readonly string[]): string =>
  `fatura:toplu:${createHash('sha256').update(odemeIdleri.join(',')).digest('hex').slice(0, 24)}`;

export function topluPlan(alacaklar: readonly FaturaAlacagi[]): KartTaslagi | null {
  const aday = alacaklar.filter((a) => a.varsayilanMuaf && a.odeme.durum === 'odendi' && a.musteri !== null
    && a.musteri.arsiv_at === null && a.musteri.silindi_at === null)
    .sort((x, y) => (x.odeme.id < y.odeme.id ? -1 : x.odeme.id > y.odeme.id ? 1 : 0));
  if (aday.length === 0) return null;
  const secilen = aday.slice(0, FATURA_TOPLU_AZAMI);
  const toplam = bosParaToplami();
  for (const a of secilen) alacagaEkle(toplam, a.odeme.tutar_kurus, a.odeme.para_birimi);
  const tarihler = secilen.flatMap((a) => (a.odeme.odeme_tarihi === null ? [] : [a.odeme.odeme_tarihi])).sort();
  const odemeIdleri = secilen.map((a) => a.odeme.id);
  const veri: FaturaTopluMuafVerisi = {
    tur: 'fatura_toplu_muaf', eylem: 'showcase_fatura_toplu_gerekmez', eylemler: ['showcase_fatura_toplu_gerekmez'],
    adet: secilen.length, odemeIdleri, toplam, ilkOdemeTarihi: tarihler[0] ?? null, sonOdemeTarihi: tarihler.at(-1) ?? null,
    kalanAdet: aday.length - secilen.length,
  };
  return {
    dedupeKey: topluAnahtari(odemeIdleri), musteriId: null, hizmetId: null, varlik: null, veri,
    kanitOzeti: `Faturası kesilmemiş ${secilen.length} geçmiş ödeme; varsayılan "fatura gerekmez".`,
  };
}
