import { afterEach, describe, expect, it } from 'vitest';
import { IKI_SAYFA, kod, kur, MUSTERI, rpcKur, type EkIsKurulumu } from './ortak.js';

let k: EkIsKurulumu | undefined;
afterEach(() => { k?.db.kapat(); k = undefined; });

describe('ekIs RPC', () => {
  it('yalnız ui; kayıt modunda iki yöntem de kayit_modu, karar yazılmaz', async () => {
    k = kur();
    const mod = { acik: true };
    const { kayitlar, cagir } = rpcKur(k.servis, mod);
    expect([...kayitlar.keys()].sort()).toEqual(['ekIs.kapsam', 'ekIs.kartAc']);
    for (const { secenek } of kayitlar.values()) expect(secenek?.roller).toEqual(['ui']);
    expect(kayitlar.get('ekIs.kartAc')?.secenek?.sonuc?.adIcermez).toBe(true);
    expect(await kod(cagir('ekIs.kapsam', { musteriId: MUSTERI, metin: 'Yeni sayfa' }))).toBe('kayit_modu');
    expect(await kod(cagir('ekIs.kartAc', { musteriId: MUSTERI, ustTeklifId: null, kaynak: 'form', kalemler: IKI_SAYFA, acil: false })))
      .toBe('kayit_modu');
    expect(k.db.get('SELECT COUNT(*) AS n FROM fiyat_karari')).toEqual({ n: 0 });
  });

  it('geçersiz parametre ve modelden gelen fiyat alanı reddedilir', async () => {
    k = kur();
    const { cagir } = rpcKur(k.servis);
    expect(await kod(cagir('ekIs.kapsam', { musteriId: MUSTERI, metin: '' }))).toBe('gecersiz_istek');
    expect(await kod(cagir('ekIs.kartAc', { musteriId: MUSTERI, ustTeklifId: null, kaynak: 'form', acil: false,
      kalemler: [{ ...IKI_SAYFA[0], birimKurus: 1 }] }))).toBe('gecersiz_istek');
    expect(await cagir('ekIs.kartAc', { musteriId: MUSTERI, ustTeklifId: null, kaynak: 'form', kalemler: IKI_SAYFA, acil: false }))
      .toMatchObject({ tur: 'kart' });
  });
});
