import { describe, expect, it } from 'vitest';
import { INTAKE_ALAN_ADLARI, IntakeTaslagiSemasi, IntakeTaslakGorunumuSemasi } from '../src/intake.js';
import { CIKIS_MATRISI, cikisaIzinVarMi, SinifliAlanSemasi, sunum } from '../src/sunum.js';
import type { Cikis, GizlilikSinifi } from '../src/sunum.js';

const secenek = {
  kayitModu: true,
  takmaAdlar: {
    YİLDİZ: 'Dernek A',
    'Işık İleri': 'Kişi B',
    Selvi: 'Proje C',
    'Şirin Site': 'Proje D',
    lig: 'Proje E',
    ekin: 'Proje F',
    ark: 'Kurum G',
    Meanval: 'Kurum H',
  },
};

describe('çıkış matrisi', () => {
  const cikislar: Cikis[] = ['aiPrompt', 'telegram', 'macBildirim', 'log', 'panel', 'kayitModuPanel', 'mobil', 'mobilBildirim'];
  const siniflar: GizlilikSinifi[] = ['is', 'ozel', 'finans', 'saglik'];

  it('her sınıf ve çıkış için ham alan iznini tanımlar', () => {
    expect(Object.keys(CIKIS_MATRISI)).toEqual(siniflar);
    for (const sinif of siniflar) {
      expect(Object.keys(CIKIS_MATRISI[sinif])).toEqual(cikislar);
      for (const cikis of cikislar) {
        // mobil = panel satırı; mobilBildirim (kilit ekranı) yalnız iş sınıfına açık.
        const izin = sinif === 'is' || cikis === 'panel' || cikis === 'mobil';
        expect(CIKIS_MATRISI[sinif][cikis]).toBe(izin);
        expect(cikisaIzinVarMi(sinif, cikis)).toBe(izin);
      }
    }
  });

  it.each(['SAGLIK', 'saglık', 'IS', 'bilinmiyor', ['is'], undefined, null])(
    'geçersiz %j sınıfını bütün çıkışlarda reddeder',
    sinif => {
      for (const cikis of cikislar) {
        expect(cikisaIzinVarMi(sinif, cikis)).toBe(false);
      }
    },
  );

  it('kişisel alan etiketi ve değeri birlikte doğrular', () => {
    expect(SinifliAlanSemasi.parse({ sinif: 'saglik', deger: { saat: 8 } }))
      .toEqual({ sinif: 'saglik', deger: { saat: 8 } });
    expect(SinifliAlanSemasi.safeParse({ deger: 8 }).success).toBe(false);
    expect(SinifliAlanSemasi.safeParse({ sinif: 'saglik' }).success).toBe(false);
    expect(SinifliAlanSemasi.safeParse({ sinif: 'bilinmiyor', deger: 8 }).success).toBe(false);
  });
});

describe('sunum', () => {
  it('Türkçe İ/i, I/ı ve ayrışık Unicode adlarını eşler', () => {
    const metin = 'YİLDİZ, yildiz, YI\u0307LDI\u0307Z; IŞIK İLERİ, ışık ileri, Işık İleri';
    expect(sunum(metin, secenek)).toBe('Dernek A, Dernek A, Dernek A; Kişi B, Kişi B, Kişi B');
  });

  it('çakışan Türkçe adlarda tam eşleşen takma adı seçer', () => {
    const takmaAdlar = { İpek: 'Kişi A', Ipek: 'Kişi B' };
    expect(sunum('İPEK, ipek, IPEK, ıpek', { kayitModu: true, takmaAdlar }))
      .toBe('Kişi A, Kişi A, Kişi B, Kişi B');
  });

  it('slug çeşitlerini ve apostroflu eki işler, uzun adı yolun içinde gizler', () => {
    const metin = "Şirin Site, sirin-site, şirin_site, SirinSite, Selvi'un /yildiz/yildizlar";
    expect(sunum(metin, secenek)).toBe("Proje D, Proje D, Proje D, Proje D, Proje C'un /Dernek A/Dernek Alar");
  });

  it('camelCase adından boşluklu, tireli, alt çizgili ve bitişik yazımları türetir', () => {
    const takmaAdlar = { SelviPark: 'Proje C' };
    expect(sunum('SelviPark, selvi park, SELVI-PARK, selvi_park, selvipark', { kayitModu: true, takmaAdlar }))
      .toBe('Proje C, Proje C, Proje C, Proje C, Proje C');
  });

  it('uzun adları dört Türkçe i biçiminde ve kelime içinde eşler', () => {
    expect(sunum('YİLDİZlar yıldızlar YILDIZlar yildizlar Meanvalde meanval2 Selviun selviweb', secenek))
      .toBe('Dernek Alar Dernek Alar Dernek Alar Dernek Alar Kurum Hde Kurum H2 Proje Cun Proje Cweb');
  });

  it('dört karaktere kadar olan adlarda kelime ve yol sınırını korur', () => {
    expect(sunum('config align esamlik lig2 magda arkler /lig.txt /EKIN/ /ARK/', secenek))
      .toBe('config align esamlik lig2 magda arkler /Proje E.txt /Proje F/ /Kurum G/');
  });

  it.each(['SAGLIK', 'saglık', 'IS', 'bilinmiyor', ['is'], undefined, null])(
    'kayıt modunda geçersiz %j sınıfıyla etiketli kökü, alanı ve liste öğesini gizler',
    sinif => {
      const alan = { sinif, deger: 'gizli sağlık notu' };
      expect(sunum(alan, secenek)).toBeUndefined();
      expect(sunum({ alan, liste: [alan, { sinif: 'is', deger: 'YİLDİZ' }] }, secenek))
        .toEqual({ liste: [{ sinif: 'is', deger: 'Dernek A' }] });
    },
  );

  it('uzun adı önce eşler, takma adı tekrar değiştirmez ve regex işaretlerini kaçırır', () => {
    const takmaAdlar = { 'Kurum': 'Kurum X', 'Kurum Merkezi': 'Bina', 'a+b.test': '$& takma' };
    expect(sunum('Kurum Merkezi, Kurum, a+b.test, abxtest', { kayitModu: true, takmaAdlar }))
      .toBe('Bina, Kurum X, $& takma, abxtest');
  });

  it('iç içe alanları ve kişisel satırları gizler, iş alanlarını sunar', () => {
    const veri = {
      ad: 'YİLDİZ',
      not: { sinif: 'ozel', deger: 'özel not' },
      kasa: { bakiye: { sinif: 'finans', deger: 1000 } },
      liste: [
        { sinif: 'saglik', ad: 'ilaç', doz: 2 },
        { sinif: 'is', deger: 'Şirin Site' },
      ],
      tablo: { yildiz: 'Selvi' },
    };
    expect(sunum(veri, secenek)).toEqual({
      ad: 'Dernek A',
      kasa: {},
      liste: [{ sinif: 'is', deger: 'Proje D' }],
      tablo: { 'Dernek A': 'Proje C' },
    });
    expect(sunum(veri.not, secenek)).toBeUndefined();
    expect(veri.liste).toHaveLength(2);
    expect(veri.ad).toBe('YİLDİZ');
  });

  it('kayıt modu kapalıyken veriyi olduğu gibi döndürür', () => {
    const veri = { proje: 'YİLDİZ', not: { sinif: 'ozel', deger: 'örnek' } };
    expect(sunum(veri, { ...secenek, kayitModu: false })).toBe(veri);
  });

  it('takma adları çakışan anahtarların değerlerini ve sınıf etiketini korur', () => {
    const takmaAdlar = { YİLDİZ: 'Dernek A', yildiz: 'Dernek A', is: 'Firma', sinif: 'Grup' };
    const veri = { sinif: 'is', YİLDİZ: 1, yildiz: 2, etiket: undefined };
    expect(sunum(veri, { kayitModu: true, takmaAdlar })).toStrictEqual({
      sinif: 'is', 'Dernek A': 1, 'Dernek A (2)': 2, etiket: undefined,
    });
  });
});

// Canlı tur 3: kayıt modunda dolu ama gizli intake alanı yalnız yanıt görünümünde `gizli: true` taşıyabilir.
describe('intake taslak görünümü', () => {
  const bos = () => Object.fromEntries(INTAKE_ALAN_ADLARI.map((ad) => [ad, { deger: null, kaynak: 'cikarim', durum: 'bilinmiyor' }]));
  it('gizli dolu alan görünümde geçer, saklanan taslakta ve tutarsız biçimde reddedilir', () => {
    const gizli = { ...bos(), baslangic: { deger: null, kaynak: 'kullanici', durum: 'dolu', gizli: true } };
    expect(IntakeTaslakGorunumuSemasi.safeParse(gizli).success).toBe(true);
    expect(IntakeTaslagiSemasi.safeParse(gizli).success).toBe(false);
    for (const kotu of [
      { deger: '2027-01-15', kaynak: 'kullanici', durum: 'dolu', gizli: true },
      { deger: null, kaynak: 'kullanici', durum: 'bilinmiyor', gizli: true },
      { deger: null, kaynak: 'kullanici', durum: 'dolu' },
    ]) expect(IntakeTaslakGorunumuSemasi.safeParse({ ...bos(), baslangic: kotu }).success).toBe(false);
  });
});

