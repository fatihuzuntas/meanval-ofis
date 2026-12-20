// İstemci tarafı NDJSON çerçeveleme; host'un packages/host/src/ipc/cerceve.ts kuralıyla aynı:
// satır başına en çok 1 MB (plan §3.2 madde 8).

export const MAKS_SATIR_BAYT = 1024 * 1024;
const YENI_SATIR = 0x0a;

export class SatirSiniriHatasi extends Error {
  constructor() {
    super(`Satır ${MAKS_SATIR_BAYT} baytı aşıyor`);
    this.name = 'SatirSiniriHatasi';
  }
}

/** Akış parçalarını satırlara böler; sınırı aşan satırda fırlatır (bağlantı kapatılmalı). */
export class SatirCozucu {
  #parcalar: Buffer[] = [];
  #uzunluk = 0;

  ekle(parca: Buffer): string[] {
    const satirlar: string[] = [];
    let bas = 0;
    let konum = parca.indexOf(YENI_SATIR, bas);
    while (konum !== -1) {
      this.#biriktir(parca.subarray(bas, konum));
      const satir = Buffer.concat(this.#parcalar, this.#uzunluk).toString('utf8');
      this.#parcalar = [];
      this.#uzunluk = 0;
      if (satir.trim().length > 0) satirlar.push(satir);
      bas = konum + 1;
      konum = parca.indexOf(YENI_SATIR, bas);
    }
    if (bas < parca.length) this.#biriktir(parca.subarray(bas));
    return satirlar;
  }

  #biriktir(dilim: Buffer): void {
    if (dilim.length === 0) return;
    if (this.#uzunluk + dilim.length > MAKS_SATIR_BAYT) {
      this.#parcalar = [];
      this.#uzunluk = 0;
      throw new SatirSiniriHatasi();
    }
    this.#parcalar.push(Buffer.from(dilim));
    this.#uzunluk += dilim.length;
  }
}

/** Değeri tek satıra çevirir; 1 MB'ı aşarsa ya da serileşmezse null (gönderilmez). */
export function satirYap(deger: unknown): string | null {
  let metin: string | undefined;
  try {
    metin = JSON.stringify(deger);
  } catch {
    return null;
  }
  if (metin === undefined || Buffer.byteLength(metin) > MAKS_SATIR_BAYT) return null;
  return `${metin}\n`;
}

export function jsonCoz(satir: string): unknown {
  try {
    return JSON.parse(satir) as unknown;
  } catch {
    return undefined;
  }
}
