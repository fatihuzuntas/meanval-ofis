import { describe, expect, it } from 'vitest';
import {
  ilanAyariCoz, sirketKaynagiCoz,
  VARSAYILAN_ARALIK_GUN, VARSAYILAN_EN_COK_BASVURU, VARSAYILAN_ESIK_PUAN,
  VARSAYILAN_HAZIR_KAYNAKLAR, VARSAYILAN_ILAN_KONU,
} from '../../../src/kisisel/ilan/ayar.js';
import { kaynakDenetle } from '../../../src/kisisel/ilan/uyum.js';

describe('ilanAyariCoz', () => {
  it('ayar verilmezse ya da yalnız etkin:false verilirse varsayılanları uygular', () => {
    const bos = ilanAyariCoz();
    expect(bos).toEqual({
      etkin: false,
      hesap: null,
      konu: VARSAYILAN_ILAN_KONU,
      aralikGun: VARSAYILAN_ARALIK_GUN,
      kaynaklar: [...VARSAYILAN_HAZIR_KAYNAKLAR],
      sirketler: [],
      anahtarKelimeler: [],
      konumlar: [],
      olcutler: [],
      esikPuan: VARSAYILAN_ESIK_PUAN,
      enCokBasvuru: VARSAYILAN_EN_COK_BASVURU,
    });
    expect(ilanAyariCoz({ etkin: false })).toEqual(bos);
  });

  it('şirket adreslerini anaMakine ve yolOneki biçimine çevirir; kaynakDenetle ile uyumludur', () => {
    const coz = ilanAyariCoz({
      etkin: true,
      hesap: 'kisisel-claude',
      konu: 'kariyer-2026',
      aralikGun: 5,
      kaynaklar: ['kariyer_net'],
      sirketler: [
        { id: 'ornek', ad: 'Örnek A.Ş.', adres: 'https://www.ornek-sirket.com.tr/kariyer/' },
        { id: 'kok', ad: 'Açık A.Ş.', adres: 'https://ACIK-SIRKET.COM./' },
      ],
      arama: { anahtarKelimeler: ['TypeScript', 'TypeScript', 'Node.js'], konumlar: ['İstanbul'] },
      olcutler: ['TypeScript', 'React'],
      esikPuan: 70,
      enCokBasvuru: 2,
    });

    expect(coz.hesap).toBe('kisisel-claude');
    expect(coz.konu).toBe('kariyer-2026');
    expect(coz.aralikGun).toBe(5);
    expect(coz.kaynaklar).toEqual(['kariyer_net']);
    expect(coz.anahtarKelimeler).toEqual(['TypeScript', 'Node.js']);
    expect(coz.konumlar).toEqual(['İstanbul']);
    expect(coz.olcutler).toEqual(['TypeScript', 'React']);
    expect(coz.esikPuan).toBe(70);
    expect(coz.enCokBasvuru).toBe(2);
    expect(coz.sirketler).toEqual([
      {
        id: 'ornek',
        ad: 'Örnek A.Ş.',
        adres: 'https://www.ornek-sirket.com.tr/kariyer/',
        anaMakine: 'ornek-sirket.com.tr',
        yolOneki: '/kariyer',
      },
      {
        id: 'kok',
        ad: 'Açık A.Ş.',
        adres: 'https://ACIK-SIRKET.COM./',
        anaMakine: 'acik-sirket.com',
      },
    ]);

    // `www.` önekli adres çözüldükten sonra hem yalın hem `www.` ilanları kabul eder.
    expect(kaynakDenetle('https://ornek-sirket.com.tr/kariyer/ilan/1', coz.sirketler)).toMatchObject({
      gecerli: true, kaynak: 'sirket', sirketId: 'ornek',
    });
    expect(kaynakDenetle('https://www.ornek-sirket.com.tr/kariyer/ilan/1', coz.sirketler)).toMatchObject({
      gecerli: true, kaynak: 'sirket', sirketId: 'ornek',
    });
    expect(kaynakDenetle('https://ornek-sirket.com.tr/blog/1', coz.sirketler)).toEqual({
      gecerli: false, neden: 'yol_kapsam_disi',
    });
    expect(kaynakDenetle('https://acik-sirket.com/herhangi/yol', coz.sirketler)).toMatchObject({
      gecerli: true, kaynak: 'sirket', sirketId: 'kok',
    });
  });

  it('açıkça boş verilen kaynaklar dizisini korur', () => {
    const coz = ilanAyariCoz({ etkin: false, kaynaklar: [] });
    expect(coz.kaynaklar).toEqual([]);
  });

  it('http, kimlik bilgili ve geçersiz şirket adreslerini eler; LinkedIn adresi kabul edilir', () => {
    const coz = ilanAyariCoz({
      etkin: false,
      sirketler: [
        { id: 'li', ad: 'LI', adres: 'https://www.linkedin.com/jobs' },
        { id: 'lnkd', ad: 'Kısa', adres: 'https://lnkd.in/abc' },
        { id: 'http', ad: 'Güvensiz', adres: 'http://ornek-sirket.com/kariyer' },
        { id: 'kimlik', ad: 'Kimlik', adres: 'https://user:pass@ornek-sirket.com/kariyer' },
        { id: 'bozuk', ad: 'Bozuk', adres: 'gecersiz-adres' },
        { id: 'gecerli', ad: 'Geçerli', adres: 'https://gecerli-sirket.com/is' },
        { id: 'gecerli', ad: 'Yinelenen', adres: 'https://baska.com/is' },
      ],
    });
    expect(coz.sirketler.map(s => s.id)).toEqual(['li', 'lnkd', 'gecerli']);
    expect(sirketKaynagiCoz({ id: 'li', ad: 'LI', adres: 'https://tr.linkedin.cn/jobs' })).toMatchObject({ anaMakine: 'tr.linkedin.cn' });
  });
});
