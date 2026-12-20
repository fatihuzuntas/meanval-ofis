import { randomBytes } from 'node:crypto';
import {
  b64e, EK_TEL_ADET, EK_TEL_DOSYA_BAYT, EK_TEL_PARCA_BAYT, EK_TEL_PARCA_EN_COK,
  IsEkleriSemasi, IsEkYukuSemasi, IsGonderYukuSemasi, kimlikUret, MacYukSemasi, TelYukSemasi,
  TUR_SINIFI, ucAnahtariUret, ZARF_EN_BUYUK_VARSAYILAN, zarfAc, zarfBitisi, zarfBoyutu, zarfOlustur,
} from '@ofis/mobil-protokol';
import { describe, expect, it } from 'vitest';

const islemId = kimlikUret();
const ekId = kimlikUret();
const parca = { tur: 'is.ek', islemId, ekId, sira: 0, toplam: 1, veri: 'AAAA' } as const;

describe('is.ek fotoğraf parçası', () => {
  it('yalnız telefon yükü olarak kabul edilir ve iş sınıfındadır', () => {
    expect(IsEkYukuSemasi.parse(parca)).toEqual(parca);
    expect(TelYukSemasi.parse(parca)).toEqual(parca);
    expect(MacYukSemasi.safeParse(parca).success).toBe(false);
    expect(TUR_SINIFI['is.ek']).toBe('is');
  });

  it.each([
    ['sıra toplama eşit', { sira: 1 }],
    ['sıra toplamı aşıyor', { sira: 2 }],
    ['toplam 9', { toplam: 9 }],
    ['veri 262.145 karakter', { veri: 'A'.repeat(262_145) }],
    ['veride artı', { veri: 'AAA+' }],
    ['veride dolgu', { veri: 'AAA=' }],
    ['fazla alan', { fazla: true }],
  ])('%s ise reddedilir', (_ad, degisiklik) => {
    expect(TelYukSemasi.safeParse({ ...parca, ...degisiklik }).success).toBe(false);
  });

  it('en büyük parça zarf sınırları içinde gidip açılır', async () => {
    expect(EK_TEL_PARCA_BAYT).toBe(196_608);
    expect(EK_TEL_PARCA_EN_COK).toBe(8);
    expect(EK_TEL_DOSYA_BAYT).toBe(1_572_864);
    const yuk = { ...parca, sira: 7, toplam: 8, veri: b64e(randomBytes(EK_TEL_PARCA_BAYT)) };
    const [mac, tel] = await Promise.all([ucAnahtariUret('X25519'), ucAnahtariUret('Ed25519')]);
    const simdi = 1_800_000_000_000;
    const zarf = await zarfOlustur({
      yon: 'tm', gonderen: kimlikUret(), alici: 'mac', sira: 1, zaman: simdi, bitis: zarfBitisi('tm', simdi),
      birlesim: null, canli: false, yuk, gonderenEd: tel.gizli, aliciX: mac.acik,
    });
    const boyut = zarfBoyutu(zarf);
    expect(boyut).toBeLessThan(400_000);
    expect(boyut).toBeLessThanOrEqual(ZARF_EN_BUYUK_VARSAYILAN);
    const acilan = await zarfAc(zarf, {
      aliciXGizli: mac.gizli, aliciXAcik: mac.acik, gonderenEdAcik: tel.acik, simdi,
    });
    expect(acilan.yuk).toEqual(yuk);
  });
});

describe('telefon işinin ekleri', () => {
  const gonder = { tur: 'is.gonder', islemId, metin: 'Fotoğrafı incele', kaynak: 'elle' } as const;
  const yanit = { tur: 'is.yanitla', islemId, gorevId: 'g1', metin: 'Fotoğrafı incele' } as const;
  const ekler = Array.from({ length: 6 }, () => kimlikUret());

  it('paket girişindeki şemalar altı farklı eki kabul eder', () => {
    expect(EK_TEL_ADET).toBe(6);
    expect(IsEkleriSemasi.parse(ekler)).toEqual(ekler);
    expect(IsGonderYukuSemasi.parse({ ...gonder, ekler })).toEqual({ ...gonder, ekler });
  });

  it('is.gonder kisiselKonu kabul eder; boş ya da 121 karakter reddeder', () => {
    expect(IsGonderYukuSemasi.parse({ ...gonder, kisiselKonu: ' Sağlık ' }).kisiselKonu).toBe('Sağlık');
    expect(IsGonderYukuSemasi.safeParse({ ...gonder, kisiselKonu: '  ' }).success).toBe(false);
    expect(IsGonderYukuSemasi.safeParse({ ...gonder, kisiselKonu: 'a'.repeat(121) }).success).toBe(false);
  });

  it.each([gonder, yanit])('$tur ekli ve eksiz kabul edilir', (yuk) => {
    expect(TelYukSemasi.parse(yuk)).toEqual(yuk);
    expect(TelYukSemasi.parse({ ...yuk, ekler })).toEqual({ ...yuk, ekler });
  });

  it.each([
    ['boş liste', []],
    ['yedi ek', [...ekler, ekId]],
    ['yinelenen kimlik', [ekId, ekId]],
  ])('%s iki yükte de reddedilir', (_ad, gecersizEkler) => {
    expect(TelYukSemasi.safeParse({ ...gonder, ekler: gecersizEkler }).success).toBe(false);
    expect(TelYukSemasi.safeParse({ ...yanit, ekler: gecersizEkler }).success).toBe(false);
  });
});
