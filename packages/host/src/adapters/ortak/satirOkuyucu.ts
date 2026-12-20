// Satır satır okuyucu: baytlar üzerinde çalışır, tek satır sınırı aşılırsa fırlatır.
export const SATIR_SINIRI_BAYT = 1024 * 1024;

export class SatirSiniriAsildi extends Error {
  constructor(public readonly sinir: number) {
    super(`Satır ${sinir} bayt sınırını aştı`);
    this.name = 'SatirSiniriAsildi';
  }
}

const YENI_SATIR = 0x0a;

export class SatirOkuyucu {
  private bekleyen: Buffer[] = [];
  private bekleyenBoyut = 0;

  constructor(private readonly sinir: number = SATIR_SINIRI_BAYT) {}

  /** Geri çağrı verilirse her satırı ayrışır ayrışmaz iletir. */
  besle(parca: Buffer, onSatir?: (satir: string) => void): string[] {
    const satirlar: string[] = [];
    const ilet = onSatir ?? ((satir: string) => { satirlar.push(satir); });
    let baslangic = 0;
    for (;;) {
      const son = parca.indexOf(YENI_SATIR, baslangic);
      if (son < 0) break;
      const kesit = parca.subarray(baslangic, son);
      if (this.bekleyenBoyut + kesit.length > this.sinir) throw new SatirSiniriAsildi(this.sinir);
      ilet(this.birlestir(kesit));
      baslangic = son + 1;
    }
    const kalan = parca.subarray(baslangic);
    if (this.bekleyenBoyut + kalan.length > this.sinir) throw new SatirSiniriAsildi(this.sinir);
    if (kalan.length > 0) {
      this.bekleyen.push(Buffer.from(kalan));
      this.bekleyenBoyut += kalan.length;
    }
    return satirlar;
  }

  /** Akış bittiğinde yarım kalan son satırı verir (yoksa undefined). */
  bitir(): string | undefined {
    if (this.bekleyenBoyut === 0) return undefined;
    return this.birlestir(Buffer.alloc(0));
  }

  private birlestir(kesit: Buffer): string {
    const tam = this.bekleyen.length === 0 ? kesit : Buffer.concat([...this.bekleyen, kesit]);
    this.bekleyen = [];
    this.bekleyenBoyut = 0;
    const metin = tam.toString('utf8');
    return metin.endsWith('\r') ? metin.slice(0, -1) : metin;
  }
}
