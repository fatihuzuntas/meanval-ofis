// Telefonda fotoğrafı yeniden kodlama: 1600 px JPEG, EXIF/GPS düşer, CSP uyumlu data: önizleme.
// Tarayıcı API'leri FotoOrtami ile enjekte edilir; testler gerçek canvas olmadan çalışır.
import { kimlikUret } from '@ofis/mobil-protokol';

export const FOTO_KENAR = 1600;
export const FOTO_HAM_EN_COK = 40 * 1024 * 1024;

const FOTO_YEDEK_KENAR = 1280;
const FOTO_ONIZLEME_KENAR = 160;
const FOTO_ONIZLEME_KALITE = 0.6;
const KALITE_MERDIVENI = [0.82, 0.7, 0.55] as const;
const YEDEK_KALITE = 0.6;

export type HazirFoto = {
  kimlik: string;
  baytlar: Uint8Array<ArrayBuffer>;
  bayt: number;
  genislik: number;
  yukseklik: number;
  onizleme: string;
};

export type FotoHataKodu = 'bos' | 'bicim' | 'buyuk';

export const FOTO_HATA_METNI: Record<FotoHataKodu, string> = {
  bos: 'Fotoğraf boş.',
  bicim: 'Bu fotoğraf açılamadı (ör. HEIC desteklenmiyor). JPEG ya da PNG seç.',
  buyuk: 'Fotoğraf çok büyük; küçültülemedi.',
};

export class FotoHatasi extends Error {
  readonly kod: FotoHataKodu;

  constructor(kod: FotoHataKodu, neden?: unknown) {
    super(FOTO_HATA_METNI[kod], neden === undefined ? undefined : { cause: neden });
    this.name = 'FotoHatasi';
    this.kod = kod;
  }
}

export interface CozulmusGorsel {
  genislik: number;
  yukseklik: number;
  kodla(g: number, y: number, kalite: number): Promise<Blob>;
  onizle(kenar: number): Promise<string>;
  kapat(): void;
}

export interface FotoOrtami {
  coz(dosya: Blob): Promise<CozulmusGorsel>;
}

/** En uzun kenarı sınırlayarak oranı koruyan tam sayı boyut (büyütme yok, en az 1). */
export function hedefBoyut(g: number, y: number, kenar: number): { g: number; y: number } {
  if (!Number.isFinite(g) || !Number.isFinite(y) || g <= 0 || y <= 0) {
    return { g: 1, y: 1 };
  }
  const sinir = Number.isFinite(kenar) && kenar >= 1 ? Math.floor(kenar) : 1;
  const enUzun = Math.max(g, y);
  if (enUzun <= sinir) {
    return { g: Math.max(1, Math.round(g)), y: Math.max(1, Math.round(y)) };
  }
  const oran = sinir / enUzun;
  if (g >= y) {
    return { g: sinir, y: Math.max(1, Math.min(sinir, Math.round(y * oran))) };
  }
  return { g: Math.max(1, Math.min(sinir, Math.round(g * oran))), y: sinir };
}

function jpegMi(baytlar: Uint8Array): boolean {
  return baytlar.byteLength >= 3 && baytlar[0] === 0xff && baytlar[1] === 0xd8 && baytlar[2] === 0xff;
}

async function blobBaytlari(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise<Uint8Array<ArrayBuffer>>((coz, red) => {
    const okuyucu = new FileReader();
    okuyucu.onload = () => {
      if (okuyucu.result instanceof ArrayBuffer) {
        coz(new Uint8Array(okuyucu.result));
      } else {
        red(new FotoHatasi('bicim'));
      }
    };
    okuyucu.onerror = () => red(new FotoHatasi('bicim', okuyucu.error));
    okuyucu.readAsArrayBuffer(blob);
  });
}

function blobDataUrlOku(blob: Blob): Promise<string> {
  return new Promise<string>((coz, red) => {
    const okuyucu = new FileReader();
    okuyucu.onload = () => {
      if (typeof okuyucu.result === 'string') {
        coz(okuyucu.result);
      } else {
        red(new FotoHatasi('bicim'));
      }
    };
    okuyucu.onerror = () => red(new FotoHatasi('bicim', okuyucu.error));
    okuyucu.readAsDataURL(blob);
  });
}

async function gorselYukle(dosya: Blob): Promise<HTMLImageElement> {
  const veriUrl = await blobDataUrlOku(dosya);
  return new Promise<HTMLImageElement>((coz, red) => {
    const gorsel = new Image();
    gorsel.onload = () => coz(gorsel);
    gorsel.onerror = () => red(new FotoHatasi('bicim'));
    gorsel.src = veriUrl;
  });
}

function tuvalOlustur(g: number, y: number): HTMLCanvasElement {
  if (typeof document === 'undefined') {
    throw new FotoHatasi('bicim');
  }
  const tuval = document.createElement('canvas');
  tuval.width = g;
  tuval.height = y;
  return tuval;
}

function zemineCiz(
  baglam: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  kaynak: CanvasImageSource,
  g: number,
  y: number,
): void {
  // Şeffaf PNG/WebP JPEG'e dönerken siyah yerine beyaz zemin.
  baglam.fillStyle = '#ffffff';
  baglam.fillRect(0, 0, g, y);
  baglam.drawImage(kaynak, 0, 0, g, y);
}

async function kaynakKodla(kaynak: CanvasImageSource, g: number, y: number, kalite: number): Promise<Blob> {
  if (typeof globalThis.OffscreenCanvas === 'function') {
    const tuval = new globalThis.OffscreenCanvas(g, y);
    const baglam = tuval.getContext('2d');
    if (baglam) {
      zemineCiz(baglam, kaynak, g, y);
      return tuval.convertToBlob({ type: 'image/jpeg', quality: kalite });
    }
  }
  const tuval = tuvalOlustur(g, y);
  try {
    const baglam = tuval.getContext('2d');
    if (!baglam) throw new FotoHatasi('bicim');
    zemineCiz(baglam, kaynak, g, y);
    return await new Promise<Blob>((coz, red) => {
      tuval.toBlob(
        (blob) => {
          if (blob) coz(blob);
          else red(new FotoHatasi('bicim'));
        },
        'image/jpeg',
        kalite,
      );
    });
  } finally {
    tuval.width = 0;
    tuval.height = 0;
  }
}

async function kaynakOnizle(
  kaynak: CanvasImageSource,
  kaynakG: number,
  kaynakY: number,
  kenar: number,
): Promise<string> {
  const boyut = hedefBoyut(kaynakG, kaynakY, kenar);
  if (typeof globalThis.OffscreenCanvas === 'function') {
    const tuval = new globalThis.OffscreenCanvas(boyut.g, boyut.y);
    const baglam = tuval.getContext('2d');
    if (baglam) {
      zemineCiz(baglam, kaynak, boyut.g, boyut.y);
      const blob = await tuval.convertToBlob({ type: 'image/jpeg', quality: FOTO_ONIZLEME_KALITE });
      return blobDataUrlOku(blob);
    }
  }
  const tuval = tuvalOlustur(boyut.g, boyut.y);
  try {
    const baglam = tuval.getContext('2d');
    if (!baglam) throw new FotoHatasi('bicim');
    zemineCiz(baglam, kaynak, boyut.g, boyut.y);
    return tuval.toDataURL('image/jpeg', FOTO_ONIZLEME_KALITE);
  } finally {
    tuval.width = 0;
    tuval.height = 0;
  }
}

function cozulmusSar(
  kaynak: CanvasImageSource,
  genislik: number,
  yukseklik: number,
  temizle: () => void,
): CozulmusGorsel {
  let kapandi = false;
  return {
    genislik,
    yukseklik,
    kodla: (g, y, kalite) => kaynakKodla(kaynak, g, y, kalite),
    onizle: (kenar) => kaynakOnizle(kaynak, genislik, yukseklik, kenar),
    kapat() {
      if (kapandi) return;
      kapandi = true;
      temizle();
    },
  };
}

/** Tarayıcı canvas ve ImageBitmap tabanlı varsayılan fotoğraf ortamı (blob: URL üretmez). */
export function tarayiciFotoOrtami(): FotoOrtami {
  return {
    async coz(dosya: Blob): Promise<CozulmusGorsel> {
      if (typeof globalThis.createImageBitmap === 'function') {
        const bitmap = await globalThis.createImageBitmap(dosya, { imageOrientation: 'from-image' });
        return cozulmusSar(bitmap, bitmap.width, bitmap.height, () => bitmap.close());
      }
      const gorsel = await gorselYukle(dosya);
      const genislik = gorsel.naturalWidth || gorsel.width;
      const yukseklik = gorsel.naturalHeight || gorsel.height;
      return cozulmusSar(gorsel, genislik, yukseklik, () => {
        gorsel.src = '';
      });
    },
  };
}

function bicimHatasinaCevir(neden: unknown): FotoHatasi {
  return neden instanceof FotoHatasi ? neden : new FotoHatasi('bicim', neden);
}

/** Görseli JPEG'e yeniden kodlar (EXIF düşer), hedef bayta sığdırır ve data: önizleme üretir. */
export async function fotoHazirla(dosya: Blob, dosyaBayt: number, ortam?: FotoOrtami): Promise<HazirFoto> {
  if (dosya.size === 0) throw new FotoHatasi('bos');
  if (dosya.size > FOTO_HAM_EN_COK) throw new FotoHatasi('buyuk');

  const aktifOrtam = ortam ?? tarayiciFotoOrtami();
  let gorsel: CozulmusGorsel;
  try {
    gorsel = await aktifOrtam.coz(dosya);
  } catch (neden) {
    throw bicimHatasinaCevir(neden);
  }

  try {
    if (
      !Number.isFinite(gorsel.genislik) ||
      !Number.isFinite(gorsel.yukseklik) ||
      gorsel.genislik <= 0 ||
      gorsel.yukseklik <= 0
    ) {
      throw new FotoHatasi('bicim');
    }

    const birincil = hedefBoyut(gorsel.genislik, gorsel.yukseklik, FOTO_KENAR);
    const ikincil = hedefBoyut(gorsel.genislik, gorsel.yukseklik, FOTO_YEDEK_KENAR);
    const adimlar: ReadonlyArray<{ g: number; y: number; kalite: number }> = [
      ...KALITE_MERDIVENI.map((kalite) => ({ g: birincil.g, y: birincil.y, kalite })),
      { g: ikincil.g, y: ikincil.y, kalite: YEDEK_KALITE },
    ];

    let secilen: { baytlar: Uint8Array<ArrayBuffer>; genislik: number; yukseklik: number } | null = null;
    for (const adim of adimlar) {
      let blob: Blob;
      try {
        blob = await gorsel.kodla(adim.g, adim.y, adim.kalite);
      } catch (neden) {
        throw bicimHatasinaCevir(neden);
      }
      const baytlar = await blobBaytlari(blob);
      if (!jpegMi(baytlar)) throw new FotoHatasi('bicim');
      if (baytlar.byteLength <= dosyaBayt) {
        secilen = { baytlar, genislik: adim.g, yukseklik: adim.y };
        break;
      }
    }

    if (!secilen) throw new FotoHatasi('buyuk');

    let onizleme: string;
    try {
      onizleme = await gorsel.onizle(FOTO_ONIZLEME_KENAR);
    } catch (neden) {
      throw bicimHatasinaCevir(neden);
    }
    if (!onizleme.startsWith('data:image/jpeg;base64,')) {
      throw new FotoHatasi('bicim');
    }

    return {
      kimlik: kimlikUret(),
      baytlar: secilen.baytlar,
      bayt: secilen.baytlar.byteLength,
      genislik: secilen.genislik,
      yukseklik: secilen.yukseklik,
      onizleme,
    };
  } finally {
    gorsel.kapat();
  }
}
