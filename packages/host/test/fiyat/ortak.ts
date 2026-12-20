// Fiyat testlerinin ortak verisi. Buradaki tutarlar yalnız test kalibrasyonudur; kodda karşılığı yoktur.
import type { FiyatGirdisi, KalibrasyonGirdisi, Katalog } from '@ofis/contracts';
import { katalogOner } from '../../src/fiyat/katalogOner.js';
import type { FiyatKarariKaydi } from '../../src/fiyat/emsal.js';

/** Saatlik 1000 TL; R09 cevapsız (9 cevap). */
export function testKalibrasyonu(): KalibrasyonGirdisi {
  return {
    paraBirimi: 'TRY', bazYil: 2026, saatlikKurus: 100_000, asgariEkIsKurus: 300_000, yuvarlamaKurus: 10_000,
    yuvarlamaYonu: 'en_yakin', aciliyetBp: 15_000, yilCarpanlari: { 2025: 12_000 }, bakimKapsami: [],
    siteBantlari: { backendsiz: { altKurus: 1_000_000, ustKurus: 4_000_000 }, backendli: { altKurus: 3_000_000, ustKurus: 8_000_000 } },
    bakimTarifesi: null, kdvOraniBp: null,
    cevaplar: {
      R01: 400_000, R02: 800_000, R03: 1_600_000, R04: 100_000, R05: 600_000, R06: 1_000_000, R07: 2_500_000,
      R08: 900_000, R09: null, R10: 50_000,
    },
  };
}

export function testKatalogu(degistir: (g: KalibrasyonGirdisi) => void = () => undefined): Katalog {
  const g = testKalibrasyonu();
  degistir(g);
  const r = katalogOner(g);
  if (r.tur !== 'oneri') throw new Error(`test kalibrasyonu eksik: ${r.eksikler.join(',')}`);
  return r.katalog;
}

export const tekKalem = (kalem: FiyatGirdisi['kalemler'][number], acil = false): FiyatGirdisi => ({ kalemler: [kalem], acil });

export const MUSTERI = '11111111-1111-4111-8111-111111111111';
/** 2026-06-01 12:00 İstanbul. */
export const AN_2026 = Date.parse('2026-06-01T09:00:00.000Z');
export const AN_2025 = Date.parse('2025-06-01T09:00:00.000Z');

let sira = 0;
/** Kabul edilmiş tek kalemli karar (emsal adayı). */
export function kabulKarari(
  geri: Partial<FiyatKarariKaydi> = {}, kalem: FiyatGirdisi['kalemler'][number] = { kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' },
): FiyatKarariKaydi {
  sira += 1;
  return {
    ref: `fk-${sira.toString(16).padStart(32, '0')}`, musteriId: MUSTERI, ustTeklifId: null, katalogSurumu: 1, kapsamKaynagi: 'form',
    girdi: { kalemler: [kalem], acil: false },
    sonuc: {
      tur: 'fiyat', katalogSurumu: 1, paraBirimi: 'TRY', satirlar: [{
        kalem: kalem.kalem, adet: kalem.adet, karmasiklik: kalem.karmasiklik, eforBandi: 'b5', birimKurus: 800_000,
        satirKurus: 800_000, altKurus: 800_000, ustKurus: 1_600_000, dayanak: 'kataloglu', emsalAdedi: 0, emsalMedyaniKurus: null,
      }],
      aciliyetKurus: null, asgariUygulandi: false, onerilenKurus: 800_000, altKurus: 800_000, ustKurus: 1_600_000, emsalAdedi: 0,
      dayanak: 'kataloglu',
    },
    paraBirimi: 'TRY', onerilenKurus: 800_000, onaylananKurus: 900_000, duzeltmeEtiketi: 'kapsam_genis', durum: 'teklif_yazildi',
    oneriId: null, teklifId: null, musteriSonucu: 'kabul', olusturmaAt: AN_2026, kararAt: AN_2026, sonucAt: AN_2026,
    ...geri,
  };
}
