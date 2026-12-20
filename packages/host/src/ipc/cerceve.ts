// NDJSON çerçeveleme: her mesaj tek satır JSON + '\n' (plan §3.1, §3.2 madde 8).

/** Bir satırın (sonundaki '\n' hariç) en çok bayt uzunluğu. */
export const MAKS_SATIR_BAYT = 1024 * 1024;

const YENI_SATIR = 0x0a;

export class AsiriBuyukHatasi extends Error {
  readonly kod = 'asiri_buyuk';
  constructor(readonly sinir: number) {
    super(`Satır ${sinir} baytı aşıyor`);
    this.name = 'AsiriBuyukHatasi';
  }
}

/**
 * Akıştan gelen bayt parçalarını satırlara böler. UTF-8'de 0x0a yalnız '\n' olduğundan
 * bayt düzeyinde bölmek güvenlidir. Sınırı aşan satır `AsiriBuyukHatasi` fırlatır;
 * çağıran bağlantıyı kapatmalıdır (çözücü bundan sonra kullanılmaz).
 */
export class SatirCozucu {
  #parcalar: Buffer[] = [];
  #uzunluk = 0;
  #bozuk = false;

  constructor(private readonly sinir: number = MAKS_SATIR_BAYT) {}

  ekle(parca: Buffer): string[] {
    if (this.#bozuk) throw new AsiriBuyukHatasi(this.sinir);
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

  /** Henüz '\n' gelmemiş bekleyen bayt sayısı. */
  get bekleyen(): number {
    return this.#uzunluk;
  }

  #biriktir(dilim: Buffer): void {
    if (dilim.length === 0) return;
    if (this.#uzunluk + dilim.length > this.sinir) {
      this.#bozuk = true;
      this.#parcalar = [];
      this.#uzunluk = 0;
      throw new AsiriBuyukHatasi(this.sinir);
    }
    // Soket arabelleği yeniden kullanılabilir; kopyala.
    this.#parcalar.push(Buffer.from(dilim));
    this.#uzunluk += dilim.length;
  }
}

/** Değeri tek NDJSON satırına çevirir. JSON.stringify ham '\n' üretmez. */
export function satirYap(deger: unknown): string {
  return `${JSON.stringify(deger)}\n`;
}
