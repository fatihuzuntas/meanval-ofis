// Kalibrasyon formunun nötr başlangıç taslağı. Rakam (tarife, bant, saatlik ücret) içermez; sahibe özgü ön doldurma
// host'tan gelir (`fiyat.kalibrasyonAl` sonucundaki `onDolgu`, ofis.yaml `fiyat.kalibrasyonOnDolgu`). Form yalnız ön
// doldurur: "Öneriyi göster" kaydeder, katalog yalnız "Onayla" ile etkinleşir.
import type { KalibrasyonTaslagi } from '@ofis/contracts';

export const KALIBRASYON_TASLAGI: KalibrasyonTaslagi = {
  paraBirimi: 'TRY',
  asgariEkIsKurus: null,
  yuvarlamaYonu: 'yukari',
  aciliyetBp: null,
  yilCarpanlari: {},
  /** Boş: hiçbir kalem bakım kapsamında sayılmaz. */
  bakimKapsami: [],
  cevaplar: {},
  bakimTarifesi: null,
  kdvOraniBp: null,
};
