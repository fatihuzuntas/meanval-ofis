// Saf birim testleri: telefonda fotoğraf yeniden kodlama (sahte FotoOrtami, gerçek canvas yok).
import { describe, expect, it, vi } from 'vitest';
import { KIMLIK22_DESENI } from '@ofis/mobil-protokol';
import {
  FOTO_HAM_EN_COK,
  FOTO_HATA_METNI,
  FOTO_KENAR,
  FotoHatasi,
  fotoHazirla,
  hedefBoyut,
  type CozulmusGorsel,
  type FotoOrtami,
} from '../src/cekirdek/foto.js';

const ORNEK_ONIZLEME = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

function jpegBlob(bayt: number): Blob {
  const veri = new Uint8Array(Math.max(3, bayt));
  veri[0] = 0xff;
  veri[1] = 0xd8;
  veri[2] = 0xff;
  return new Blob([veri], { type: 'image/jpeg' });
}

function hamDosya(bayt = 128): Blob {
  return new Blob([new Uint8Array(bayt)], { type: 'image/jpeg' });
}

function sahteOrtam(secenek: {
  genislik?: number;
  yukseklik?: number;
  kodla?: (g: number, y: number, kalite: number) => Promise<Blob>;
  onizle?: (kenar: number) => Promise<string>;
}) {
  const kapat = vi.fn<() => void>();
  const kodla = vi.fn<(g: number, y: number, kalite: number) => Promise<Blob>>(
    secenek.kodla ?? (async () => jpegBlob(10_000)),
  );
  const onizle = vi.fn<(kenar: number) => Promise<string>>(
    secenek.onizle ?? (async () => ORNEK_ONIZLEME),
  );
  const gorsel: CozulmusGorsel = {
    genislik: secenek.genislik ?? 4000,
    yukseklik: secenek.yukseklik ?? 3000,
    kodla,
    onizle,
    kapat,
  };
  const coz = vi.fn<(dosya: Blob) => Promise<CozulmusGorsel>>(async () => gorsel);
  const ortam: FotoOrtami = { coz };
  return { ortam, coz, kodla, onizle, kapat };
}

describe('hedefBoyut', () => {
  it('yatay büyük görseli en uzun kenara oran koruyarak küçültür', () => {
    expect(hedefBoyut(4000, 3000, FOTO_KENAR)).toEqual({ g: 1600, y: 1200 });
  });

  it('sınırdan küçük görseli büyütmez', () => {
    expect(hedefBoyut(800, 600, FOTO_KENAR)).toEqual({ g: 800, y: 600 });
  });

  it('dikey büyük görseli en uzun kenara oran koruyarak küçültür', () => {
    expect(hedefBoyut(3000, 4000, FOTO_KENAR)).toEqual({ g: 1200, y: 1600 });
  });

  it('aşırı dar oranda en az 1 piksel tam sayı döner', () => {
    expect(hedefBoyut(10000, 1, FOTO_KENAR)).toEqual({ g: 1600, y: 1 });
  });
});

describe('fotoHazirla', () => {
  it('ilk kalite sığarsa tek kodla çağrısıyla döner ve alanları doldurur', async () => {
    const { ortam, kodla, onizle, kapat } = sahteOrtam({
      genislik: 4000,
      yukseklik: 3000,
      kodla: async () => jpegBlob(42_000),
    });

    const sonuc = await fotoHazirla(hamDosya(), 100_000, ortam);

    expect(kodla).toHaveBeenCalledTimes(1);
    expect(kodla).toHaveBeenCalledWith(1600, 1200, 0.82);
    expect(onizle).toHaveBeenCalledTimes(1);
    expect(onizle).toHaveBeenCalledWith(160);
    expect(kapat).toHaveBeenCalledTimes(1);
    expect(sonuc.kimlik).toMatch(KIMLIK22_DESENI);
    expect(sonuc.bayt).toBe(42_000);
    expect(sonuc.baytlar.length).toBe(sonuc.bayt);
    expect(sonuc.genislik).toBe(1600);
    expect(sonuc.yukseklik).toBe(1200);
    expect(sonuc.onizleme).toBe(ORNEK_ONIZLEME);
  });

  it('sığmazsa 0.82 → 0.7 → 0.55 merdivenini izler ve 1280 kenara düşer', async () => {
    const boyutlar = [200_000, 150_000, 110_000, 90_000];
    let i = 0;
    const { ortam, kodla, kapat } = sahteOrtam({
      genislik: 4000,
      yukseklik: 3000,
      kodla: async () => jpegBlob(boyutlar[i++] ?? 90_000),
    });

    const sonuc = await fotoHazirla(hamDosya(), 100_000, ortam);

    expect(kodla.mock.calls).toEqual([
      [1600, 1200, 0.82],
      [1600, 1200, 0.7],
      [1600, 1200, 0.55],
      [1280, 960, 0.6],
    ]);
    expect(sonuc.genislik).toBe(1280);
    expect(sonuc.yukseklik).toBe(960);
    expect(sonuc.bayt).toBe(90_000);
    expect(sonuc.baytlar.length).toBe(sonuc.bayt);
    expect(kapat).toHaveBeenCalledTimes(1);
  });

  it('ara kalitede tam sınıra sığarsa durur ve 1280 adımına inmez', async () => {
    const boyutlar = [120_000, 100_000];
    let i = 0;
    const { ortam, kodla } = sahteOrtam({
      genislik: 4000,
      yukseklik: 3000,
      kodla: async () => jpegBlob(boyutlar[i++] ?? 100_000),
    });

    const sonuc = await fotoHazirla(hamDosya(), 100_000, ortam);

    expect(kodla.mock.calls).toEqual([
      [1600, 1200, 0.82],
      [1600, 1200, 0.7],
    ]);
    expect(sonuc.bayt).toBe(100_000);
    expect(sonuc.genislik).toBe(1600);
    expect(sonuc.yukseklik).toBe(1200);
  });

  it('1280 adımında da sığmazsa buyuk hatası verir ve kapat çağrılır', async () => {
    const { ortam, kodla, onizle, kapat } = sahteOrtam({
      kodla: async () => jpegBlob(150_000),
    });

    await expect(fotoHazirla(hamDosya(), 100_000, ortam)).rejects.toSatisfy(
      (hata: unknown) => hata instanceof FotoHatasi && hata.kod === 'buyuk' && hata.message === FOTO_HATA_METNI.buyuk,
    );
    expect(kodla).toHaveBeenCalledTimes(4);
    expect(onizle).not.toHaveBeenCalled();
    expect(kapat).toHaveBeenCalledTimes(1);
  });

  it('boş dosyada bos hatası verir ve ortam.coz çağırmaz', async () => {
    const { ortam, coz } = sahteOrtam({});
    const bos = new Blob([]);

    await expect(fotoHazirla(bos, 100_000, ortam)).rejects.toSatisfy(
      (hata: unknown) => hata instanceof FotoHatasi && hata.kod === 'bos' && hata.message === FOTO_HATA_METNI.bos,
    );
    expect(coz).not.toHaveBeenCalled();
  });

  it('ham dosya üst sınırını aşarsa buyuk hatası verir ve ortam.coz çağırmaz', async () => {
    const { ortam, coz } = sahteOrtam({});
    const dev = new Blob(['x']);
    Object.defineProperty(dev, 'size', { value: FOTO_HAM_EN_COK + 1 });

    await expect(fotoHazirla(dev, 100_000, ortam)).rejects.toSatisfy(
      (hata: unknown) => hata instanceof FotoHatasi && hata.kod === 'buyuk',
    );
    expect(coz).not.toHaveBeenCalled();
  });

  it('coz reddederse bicim hatası verir', async () => {
    const ortam: FotoOrtami = {
      coz: async () => {
        throw new Error('HEIC desteklenmiyor');
      },
    };

    await expect(fotoHazirla(hamDosya(), 100_000, ortam)).rejects.toSatisfy(
      (hata: unknown) => hata instanceof FotoHatasi && hata.kod === 'bicim' && hata.message === FOTO_HATA_METNI.bicim,
    );
  });

  it('JPEG imzası (FF D8 FF) olmayan çıktıda bicim hatası verir ve kapat çağrılır', async () => {
    const pngBayt = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const { ortam, onizle, kapat } = sahteOrtam({
      kodla: async () => new Blob([pngBayt], { type: 'image/png' }),
    });

    await expect(fotoHazirla(hamDosya(), 100_000, ortam)).rejects.toSatisfy(
      (hata: unknown) => hata instanceof FotoHatasi && hata.kod === 'bicim',
    );
    expect(onizle).not.toHaveBeenCalled();
    expect(kapat).toHaveBeenCalledTimes(1);
  });

  it('kodla ya da onizle hata atsa da kapat çağrılır', async () => {
    const ilk = sahteOrtam({
      kodla: async () => {
        throw new Error('tuval hatası');
      },
    });
    await expect(fotoHazirla(hamDosya(), 100_000, ilk.ortam)).rejects.toSatisfy(
      (hata: unknown) => hata instanceof FotoHatasi && hata.kod === 'bicim',
    );
    expect(ilk.kapat).toHaveBeenCalledTimes(1);

    const ikinci = sahteOrtam({
      onizle: async () => {
        throw new Error('onizleme hatası');
      },
    });
    await expect(fotoHazirla(hamDosya(), 100_000, ikinci.ortam)).rejects.toSatisfy(
      (hata: unknown) => hata instanceof FotoHatasi && hata.kod === 'bicim',
    );
    expect(ikinci.kapat).toHaveBeenCalledTimes(1);
  });

  it('blob: URL dönen önizlemeyi reddeder ve kapat çağrılır', async () => {
    const { ortam, kapat } = sahteOrtam({
      onizle: async () => 'blob:https://cep.local/1234',
    });

    await expect(fotoHazirla(hamDosya(), 100_000, ortam)).rejects.toSatisfy(
      (hata: unknown) => hata instanceof FotoHatasi && hata.kod === 'bicim',
    );
    expect(kapat).toHaveBeenCalledTimes(1);
  });
});
