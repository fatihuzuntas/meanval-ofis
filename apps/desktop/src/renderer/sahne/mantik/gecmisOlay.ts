// Geçmiş olay ayrımı (canlı tur bulgu 21): bağlantı ya da kayıt modu değişince abonelik son olayları
// yeniden okur. Bu sahnede zaten görülmüş ya da eşikten eski olay geçmiştir: durumu kurulur, animasyonu
// (yürüyüş, balon, ışık izi) yeniden oynatılmaz.

/** Bundan eski damgalı olay canlı sayılmaz (host ve renderer aynı makinede; teslim gecikmesi ms düzeyinde). */
export const GECMIS_ESIK_MS = 10_000;

export class GecmisAyirici {
  #enBuyukId = 0;

  gecmisMi(olay: { readonly id: number; readonly ts: number }, simdi: number): boolean {
    const goruldu = olay.id <= this.#enBuyukId;
    if (!goruldu) this.#enBuyukId = olay.id;
    return goruldu || simdi - olay.ts > GECMIS_ESIK_MS;
  }
}
