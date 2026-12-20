// `musteri.yerel*`: backend işareti ve ödeyecek etiketi yalnız yerel; kayıt modunda gizli/kapalı; yazım bakım
// taramasını tetikler. Etiket kişi adıdır; sonuç sözleşmesi ad içerir ve mod geçişinde geç yanıt reddedilir.
import { describe, expect, it, vi } from 'vitest';
import type { IstekBaglami, Isleyici, MetotSecenekleri } from '../../src/ipc/tipler.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { MusteriYerelServisi, musteriYerelMetotlariKaydet } from '../../src/musteri/yerelRpc.js';
import { bakimKesiti, HEDEF } from '../bakim/ortak.js';
import { dbKur, H1, H2, M1 } from '../oneri/ortak.js';

function kur() {
  const db = dbKur();
  const musteri = new MusteriDepo(db);
  musteri.kesitUygula(bakimKesiti(), HEDEF, 1);
  const sonra = vi.fn();
  const servis = new MusteriYerelServisi(musteri, sonra, () => 7);
  const kayitlar = new Map<string, { isle: Isleyici; secenek: MetotSecenekleri | undefined }>();
  const kayitModu = { acik: false };
  musteriYerelMetotlariKaydet({ kayitModu, metotKaydet: (ad, isle, secenek) => { kayitlar.set(ad, { isle, secenek }); } }, servis);
  const cagir = async (ad: string, p: unknown): Promise<unknown> => {
    const k = kayitlar.get(ad);
    if (k?.secenek?.sonuc === undefined) throw new Error('kayıt yok');
    return k.secenek.sonuc.sema.parse(await k.isle(p, {} as IstekBaglami));
  };
  return { db, servis, sonra, kayitModu, kayitlar, cagir };
}

async function kod(f: () => Promise<unknown>): Promise<string> {
  try {
    await f();
    return 'basarili';
  } catch (h) {
    return (h as { kod?: string }).kod ?? 'bilinmeyen';
  }
}

describe('müşteri yerel bilgisi', () => {
  it('backend bilinmiyor başlar; işaret yazılır, silinir; ödeyecek etiketi yalnız o müşterinin hizmetine', async () => {
    const k = kur();
    try {
      expect(await k.cagir('musteri.yerel', { musteriId: M1 })).toEqual({ gizli: false, backend: 'bilinmiyor', backendKaynagi: 'yok', odeyecekler: [] });
      expect(await k.cagir('musteri.yerelKaydet', { musteriId: M1, backend: 'var' })).toMatchObject({ backend: 'var', backendKaynagi: 'elle' });
      expect(k.sonra).toHaveBeenCalledTimes(1);
      const hizmet = k.db.get<{ id: string }>('SELECT id FROM hizmet_yansima WHERE musteri_id = ? AND id <> ? LIMIT 1', M1, H2)?.id ?? H1;
      expect(await k.cagir('musteri.yerelKaydet', { musteriId: M1, hizmetId: hizmet, odeyecek: 'Ahmet Usta' }))
        .toMatchObject({ odeyecekler: [{ hizmetId: hizmet, etiket: 'Ahmet Usta' }] });
      const baska = k.db.get<{ id: string }>('SELECT id FROM hizmet_yansima WHERE musteri_id <> ? LIMIT 1', M1)?.id;
      if (baska !== undefined) {
        expect(await kod(() => k.cagir('musteri.yerelKaydet', { musteriId: M1, hizmetId: baska, odeyecek: 'X' }))).toBe('girdi_gecersiz');
      }
      expect(await k.cagir('musteri.yerelKaydet', { musteriId: M1, hizmetId: hizmet, odeyecek: null })).toMatchObject({ odeyecekler: [] });
      expect(await k.cagir('musteri.yerelKaydet', { musteriId: M1, backend: 'bilinmiyor' })).toMatchObject({ backend: 'bilinmiyor' });
      expect(await kod(() => k.cagir('musteri.yerel', { musteriId: '99999999-9999-4999-8999-999999999999' }))).toBe('musteri_yok');
      expect(await kod(() => k.cagir('musteri.yerelKaydet', { musteriId: M1, backend: 'belki' }))).toBe('gecersiz_istek');
      expect(await kod(() => k.cagir('musteri.yerelKaydet', { musteriId: M1, hizmetId: hizmet, odeyecek: 'x'.repeat(121) })))
        .toBe('gecersiz_istek');
    } finally {
      k.db.kapat();
    }
  });

  it('kayıt modunda okuma gizli, yazım kayit_modu; sözleşme ad içerir ve mod geçişinde reddeder', async () => {
    const k = kur();
    try {
      k.kayitModu.acik = true;
      expect(await k.cagir('musteri.yerel', { musteriId: M1 })).toMatchObject({ gizli: true, odeyecekler: [] });
      expect(await kod(() => k.cagir('musteri.yerelKaydet', { musteriId: M1, backend: 'var' }))).toBe('kayit_modu');
      expect(k.sonra).not.toHaveBeenCalled();
      expect(k.kayitlar.get('musteri.yerel')?.secenek).toMatchObject({ roller: ['ui'], sonuc: { adIcermez: false, modGecisindeRet: true } });
    } finally {
      k.db.kapat();
    }
  });
});
