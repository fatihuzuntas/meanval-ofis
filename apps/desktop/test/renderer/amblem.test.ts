// Amblem doku modülü testleri: kayıt modu koruması, PNG bayt çözümü ve yedek tabela.
import { CanvasTexture, ClampToEdgeWrapping, SRGBColorSpace } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { amblemDokulariUret, yedekAmblem } from '../../src/renderer/sahne/dom/amblem.js';
import * as amblemVarlik from '../../src/renderer/sahne/varlik/amblem/index.js';
import { AMBLEM_ANAHTARLARI, amblemBaytlari } from '../../src/renderer/sahne/varlik/amblem/index.js';
import { uzakAmblemKaynagiKur } from '../../src/renderer/sahne/dom/amblemYukle.js';
import type { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';

const PNG_IMZASI = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

interface CizimKaydi {
  readonly yazilar: string[];
  readonly cizimler: Array<{ genislik: number; yukseklik: number; x: number; y: number }>;
}

function sahteTuval(): CizimKaydi {
  const kayit: CizimKaydi = { yazilar: [], cizimler: [] };
  const baglam = new Proxy(
    {},
    {
      get: (_hedef, ad) => {
        if (ad === 'fillText' || ad === 'strokeText') {
          return (metin: string) => {
            kayit.yazilar.push(metin);
          };
        }
        if (ad === 'drawImage') {
          return (_gorsel: unknown, x: number, y: number, genislik: number, yukseklik: number) => {
            kayit.cizimler.push({ x, y, genislik, yukseklik });
          };
        }
        return () => undefined;
      },
      set: () => true,
    },
  );
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => baglam }) });
  return kayit;
}

describe('amblem varlıkları ve doku üretimi', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('paketli anahtar yalnız meanval ve baytları PNG imzasıyla başlar', () => {
    expect(AMBLEM_ANAHTARLARI).toEqual(['meanval']);
    for (const anahtar of AMBLEM_ANAHTARLARI) {
      const bayt = amblemBaytlari(anahtar);
      expect(bayt).toBeInstanceOf(Uint8Array);
      expect(Array.from(bayt!.subarray(0, 8))).toEqual(PNG_IMZASI);
    }
  });

  it('bilinmeyen anahtarlar için null döner', () => {
    expect(amblemBaytlari('bilinmeyen')).toBeNull();
    expect(amblemBaytlari('')).toBeNull();
    expect(amblemBaytlari('toString')).toBeNull();
    expect(amblemBaytlari('../meanval')).toBeNull();
    expect(amblemBaytlari('ornek')).toBeNull();
  });

  it('kayıt modunda boş Map döner ve bayt çözücü hiç çağrılmaz', async () => {
    sahteTuval();
    const baytCasusu = vi.spyOn(amblemVarlik, 'amblemBaytlari');
    const sonuc = await amblemDokulariUret(AMBLEM_ANAHTARLARI, true);
    expect(sonuc.size).toBe(0);
    expect(baytCasusu).not.toHaveBeenCalled();
  });

  it('kayıt modu kapalıyken bilinen anahtar için en-boy koruyan CanvasTexture üretir', async () => {
    const kayit = sahteTuval();
    const baytCasusu = vi.spyOn(amblemVarlik, 'amblemBaytlari');
    const kapat = vi.fn();
    const bitmapOlustur = vi.fn(async (kaynak: Blob) => {
      expect(kaynak).toBeInstanceOf(Blob);
      expect(kaynak.type).toBe('image/png');
      return { width: 256, height: 128, close: kapat } as unknown as ImageBitmap;
    });
    vi.stubGlobal('createImageBitmap', bitmapOlustur);

    const sonuc = await amblemDokulariUret(['meanval', 'meanval'], false);
    const doku = sonuc.get('meanval');
    expect(baytCasusu).toHaveBeenCalledTimes(1);
    expect(baytCasusu).toHaveBeenCalledWith('meanval');
    expect(bitmapOlustur).toHaveBeenCalledTimes(1);
    expect(kapat).toHaveBeenCalledTimes(1);
    expect(doku).toBeInstanceOf(CanvasTexture);
    expect(doku?.colorSpace).toBe(SRGBColorSpace);
    expect(doku?.wrapS).toBe(ClampToEdgeWrapping);
    expect(doku?.wrapT).toBe(ClampToEdgeWrapping);
    expect(kayit.cizimler).toHaveLength(1);
    expect(kayit.cizimler[0]).toEqual({ x: 112, y: 184, genislik: 288, yukseklik: 144 });
    expect(kayit.yazilar).toHaveLength(0);
  });

  it('bilinmeyen anahtar ve çözme hatasında yedek amblem dokusuna düşer', async () => {
    const kayit = sahteTuval();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new Error('bozuk gorsel');
      }),
    );

    const sonuc = await amblemDokulariUret(['bilinmeyen', 'meanval'], false);
    expect(sonuc.get('bilinmeyen')).toBeInstanceOf(CanvasTexture);
    expect(sonuc.get('meanval')).toBeInstanceOf(CanvasTexture);
    expect(kayit.cizimler).toHaveLength(0);
    expect(kayit.yazilar).toHaveLength(0);
  });

  it('iptal: bitmap çözülürken sinyal iptal edilirse bitmap kapanır, kalan anahtarlar çözülmez, doku üretilmez', async () => {
    const kayit = sahteTuval();
    const kapat = vi.fn();
    let coz: ((b: ImageBitmap) => void) | undefined;
    const bitmapOlustur = vi.fn(() => new Promise<ImageBitmap>((r) => {
      coz = r;
    }));
    vi.stubGlobal('createImageBitmap', bitmapOlustur);
    const iptal = new AbortController();
    const bekleyen = amblemDokulariUret(['meanval', 'ornek'], false, iptal.signal);
    await new Promise((r) => setTimeout(r, 0));
    iptal.abort();
    coz?.({ width: 10, height: 10, close: kapat } as unknown as ImageBitmap);
    const sonuc = await bekleyen;
    expect(sonuc.size).toBe(0);
    expect(kapat).toHaveBeenCalledTimes(1);
    expect(bitmapOlustur).toHaveBeenCalledTimes(1);
    expect(kayit.cizimler).toHaveLength(0);
  });

  it('iptal edilmiş sinyalle hiçbir bayt çözülmez', async () => {
    sahteTuval();
    const baytCasusu = vi.spyOn(amblemVarlik, 'amblemBaytlari');
    const iptal = new AbortController();
    iptal.abort();
    expect((await amblemDokulariUret(['meanval'], false, iptal.signal)).size).toBe(0);
    expect(baytCasusu).not.toHaveBeenCalled();
  });

  it('paketli olmayan anahtar uzak kaynaktan gelir; kaynak yoksa ya da null dönerse nötr amblem', async () => {
    const kayit = sahteTuval();
    const kapat = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 100, height: 100, close: kapat }) as unknown as ImageBitmap));
    const uzak = vi.fn(async (anahtar: string) => (anahtar === 'ornek' ? new Uint8Array(PNG_IMZASI) : null));
    const sonuc = await amblemDokulariUret(['ornek', 'yok'], false, undefined, uzak);
    expect(uzak.mock.calls.map((c) => c[0])).toEqual(['ornek', 'yok']);
    expect(sonuc.get('ornek')).toBeInstanceOf(CanvasTexture);
    expect(sonuc.get('yok')).toBeInstanceOf(CanvasTexture);
    expect(kayit.cizimler).toHaveLength(1);
    // Paketli anahtar için uzak kaynak çağrılmaz; kayıt modunda hiç çağrılmaz.
    uzak.mockClear();
    await amblemDokulariUret(['meanval'], false, undefined, uzak);
    await amblemDokulariUret(['ornek'], true, undefined, uzak);
    expect(uzak).not.toHaveBeenCalled();
  });

  it('uzak kaynak: başarılı bayt önbelleğe alınır; geçersiz anahtar istenmez; eşzamanlı istek tekilleşir', async () => {
    const cagir = vi.fn(async (_m: string, p: { anahtar: string }) => ({ ok: true, veri: { png: p.anahtar === 'ornek' ? btoa('PNG') : null } }));
    const kaynak = uzakAmblemKaynagiKur({ cagir } as unknown as RpcIstemcisi);
    const [a, b] = await Promise.all([kaynak('ornek'), kaynak('ornek')]);
    expect(Array.from(a!)).toEqual([80, 78, 71]);
    expect(b).toBe(a);
    expect(await kaynak('ornek')).toBe(a);
    expect(await kaynak('../x')).toBeNull();
    expect(cagir.mock.calls.map((c) => [c[0], c[1].anahtar])).toEqual([['sahne.amblem', 'ornek']]);
  });

  it('uzak kaynak: null ve hata önbelleğe alınmaz, sonraki istekte yeniden denenir; yeni kaynak boş önbellekle başlar', async () => {
    let tur = 0;
    const cagir = vi.fn(async () => {
      tur++;
      if (tur === 1) return { ok: true, veri: { png: null } };
      if (tur === 2) throw new Error('kopuk');
      if (tur === 3) return null;
      return { ok: true, veri: { png: btoa('PNG') } };
    });
    const kaynak = uzakAmblemKaynagiKur({ cagir } as unknown as RpcIstemcisi);
    expect(await kaynak('ornek')).toBeNull();
    expect(await kaynak('ornek')).toBeNull();
    expect(await kaynak('ornek')).toBeNull();
    expect(Array.from((await kaynak('ornek'))!)).toEqual([80, 78, 71]);
    expect(cagir).toHaveBeenCalledTimes(4);
    // Bağlantı/mod revizyonunda kurulan yeni kaynak eski başarılı baytı taşımaz: yeniden istenir.
    await uzakAmblemKaynagiKur({ cagir } as unknown as RpcIstemcisi)('ornek');
    expect(cagir).toHaveBeenCalledTimes(5);
  });

  it('yedekAmblem tuval varken nötr doku üretir, tuval yokken null döner', () => {
    expect(yedekAmblem()).toBeNull();

    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });
    expect(yedekAmblem()).toBeNull();

    const kayit = sahteTuval();
    const doku = yedekAmblem();
    expect(doku).toBeInstanceOf(CanvasTexture);
    expect(doku?.colorSpace).toBe(SRGBColorSpace);
    expect(doku?.wrapS).toBe(ClampToEdgeWrapping);
    expect(doku?.wrapT).toBe(ClampToEdgeWrapping);
    expect(kayit.yazilar).toHaveLength(0);
  });
});
