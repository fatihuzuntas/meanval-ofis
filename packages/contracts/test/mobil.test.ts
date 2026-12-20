import { describe, expect, it } from 'vitest';
import {
  MOBIL_HATA_KODLARI, MOBIL_KAYIT_MODUNDA_ACIK, MOBIL_METOTLARI, MOBIL_SEMALARI, MobilDurumSonucuSemasi,
  MobilEslemeDurumSonucuSemasi, MobilEslemeOnaylaParamsSemasi, MobilYamlSemasi, OfisYamlSemasi, roleKoku,
} from '../src/index.js';

const temel = { surum: 4, ofis: { ad: 'Meanval Ofis' }, kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } } };

describe('ofis.yaml mobil bölümü', () => {
  it('opsiyonel: mevcut yapılandırma etkilenmez', () => {
    const sonuc = OfisYamlSemasi.safeParse(temel);
    if (!sonuc.success) throw new Error(sonuc.error.message);
    expect(sonuc.data.mobil).toBeUndefined();
  });

  it('geçerli bölüm kabul edilir', () => {
    const mobil = { etkin: true, roleUrl: 'https://cep.ornek.example', isTtlSaat: 72, pushUfukGun: 7, push: { ilac: true, vade: false } };
    expect(MobilYamlSemasi.safeParse(mobil).success).toBe(true);
    expect(OfisYamlSemasi.safeParse({ ...temel, mobil }).success).toBe(true);
  });

  it.each([
    'https://cep.ornek.example',
    'https://cep.ornek.example/',
    'https://cep.ornek.example:8443',
    'http://127.0.0.1:8787',
    'http://localhost:8787/',
    'http://[::1]:8787',
  ])('roleUrl kabul: %s', (roleUrl) => {
    expect(MobilYamlSemasi.safeParse({ etkin: true, roleUrl }).success).toBe(true);
  });

  it.each([
    'http://cep.ornek.example',
    'http://192.168.1.5:8787',
    'https://cep.ornek.example/yol',
    'https://cep.ornek.example/?a=1',
    'https://cep.ornek.example?',
    'https://cep.ornek.example/#x',
    'https://kul:sifre@cep.ornek.example',
    'ws://127.0.0.1:8787',
    'cep.ornek.example',
    '',
  ])('roleUrl red: %s', (roleUrl) => {
    expect(MobilYamlSemasi.safeParse({ etkin: true, roleUrl }).success).toBe(false);
  });

  it('sınırlar ve sıkı nesne', () => {
    const t = { etkin: true, roleUrl: 'https://a.com' };
    for (const ek of [{ isTtlSaat: 0 }, { isTtlSaat: 169 }, { isTtlSaat: 1.5 }, { pushUfukGun: 0 }, { pushUfukGun: 8 }, { fazla: 1 }, { push: { sms: true } }]) {
      expect(MobilYamlSemasi.safeParse({ ...t, ...ek }).success, JSON.stringify(ek)).toBe(false);
    }
    for (const ek of [{ isTtlSaat: 1 }, { isTtlSaat: 168 }, { pushUfukGun: 1 }]) {
      expect(MobilYamlSemasi.safeParse({ ...t, ...ek }).success).toBe(true);
    }
    expect(MobilYamlSemasi.safeParse({ roleUrl: 'https://a.com' }).success).toBe(false);
  });

  it('push.is ve push.onay isteğe bağlı boolean', () => {
    const t = { etkin: true, roleUrl: 'https://a.com' };
    expect(MobilYamlSemasi.safeParse({ ...t, push: { is: false, onay: true, vade: true } }).success).toBe(true);
    expect(MobilYamlSemasi.safeParse({ ...t, push: { is: 'evet' } }).success).toBe(false);
    expect(MobilYamlSemasi.safeParse({ ...t, push: { onay: 1 } }).success).toBe(false);
  });

  it('roleKoku sondaki / içermez', () => {
    expect(roleKoku('https://cep.ornek.example/')).toBe('https://cep.ornek.example');
    expect(roleKoku('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787');
  });
});

describe('mobil RPC sözleşmesi', () => {
  it('her metodun param ve sonuç şeması var', () => {
    expect(Object.keys(MOBIL_SEMALARI)).toEqual([...MOBIL_METOTLARI]);
    expect(MOBIL_HATA_KODLARI).toContain('sas_uyusmuyor');
    expect([...MOBIL_KAYIT_MODUNDA_ACIK].sort()).toEqual(['mobil.cihazIptal', 'mobil.durum']);
  });

  it('mobil.durum sonucu', () => {
    const durum = {
      etkin: true, roleUrl: 'https://cep.ornek.example', kopru: 'canli', macAnahtari: 'A'.repeat(43),
      cihaz: { kimlikKisa: 'abcdefgh', durum: 'etkin', eslendi: 1, pushVar: true }, bekleyenGiden: 0, sonBaglanti: 5,
    };
    expect(MobilDurumSonucuSemasi.safeParse(durum).success).toBe(true);
    expect(MobilDurumSonucuSemasi.safeParse({ ...durum, cihaz: null, macAnahtari: null, roleUrl: null }).success).toBe(true);
    expect(MobilDurumSonucuSemasi.safeParse({ ...durum, kopru: 'uyku' }).success).toBe(false);
    expect(MobilDurumSonucuSemasi.safeParse({ ...durum, cihaz: { ...durum.cihaz, kimlikKisa: 'abcdefghi' } }).success).toBe(false);
  });

  it('eşleme durum ve onay parametreleri', () => {
    const id = 'a'.repeat(22);
    expect(MobilEslemeDurumSonucuSemasi.safeParse({ durum: 'sas', sas: '012345', bitis: 1 }).success).toBe(true);
    expect(MobilEslemeDurumSonucuSemasi.safeParse({ durum: 'sas', sas: '12345', bitis: 1 }).success).toBe(false);
    expect(MobilEslemeOnaylaParamsSemasi.safeParse({ eslemeId: id, sas: '000000' }).success).toBe(true);
    expect(MobilEslemeOnaylaParamsSemasi.safeParse({ eslemeId: 'kisa', sas: '000000' }).success).toBe(false);
    expect(MOBIL_SEMALARI['mobil.eslemeIptal'].params.safeParse({ eslemeId: id }).success).toBe(true);
    expect(MOBIL_SEMALARI['mobil.cihazIptal'].params.safeParse({ x: 1 }).success).toBe(false);
  });
});
