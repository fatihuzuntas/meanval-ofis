// İş ilanı onay bandı (S4): şirket adresi, kaynak genişletme, hesap ve konu değişiklikleri onay gerektirir.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { OfisYamlSemasi, type IlanAyari, type OfisYaml } from '@ofis/contracts';
import { ilkKurulumMaskele, onayliIleMaskele } from '../../src/config/etkinDeger.js';
import { farkSiniflandir, ilkKurulumRiskleriniBul, yolMetni } from '../../src/config/onayBandi.js';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { kurulumOnayla } from './kurulum.js';

const geciciDizinler: string[] = [];

afterEach(async () => {
  await Promise.all(geciciDizinler.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

function yapilandirma(ilan?: IlanAyari): OfisYaml {
  return OfisYamlSemasi.parse({
    surum: 4,
    ofis: { ad: 'Meanval Ofis', saatDilimi: 'Europe/Istanbul' },
    kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
    hesaplar: [
      { id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' },
      { id: 'claude-kisisel', saglayici: 'claude', home: 'varsayilan' },
    ],
    odalar: [{ id: 'beyin', ad: 'Beyin' }],
    kisisel: ilan ? { ilan } : {},
  });
}

function etkinIlan(ek: Partial<IlanAyari> = {}): IlanAyari {
  return {
    etkin: true,
    hesap: 'claude-ana',
    konu: 'is-arama',
    kaynaklar: ['kariyer_net'],
    sirketler: [{ id: 'acme', ad: 'Acme', adres: 'https://jobs.lever.co/acme' }],
    arama: { anahtarKelimeler: ['TypeScript'] },
    ...ek,
  };
}

function onayYollari(eski: OfisYaml, yeni: OfisYaml): string[] {
  return farkSiniflandir(eski, yeni).onayGerekli.map((d) => yolMetni(d.yol)).sort();
}

describe('iş ilanı onay bandı (S4)', () => {
  it('şirket ekleme, adres değiştirme, kaynak genişletme, hesap ve konu değişimi onay gerektirir', () => {
    const eski = yapilandirma(etkinIlan());

    // Yeni şirket ekleme
    const yeniSirket = yapilandirma(etkinIlan({
      sirketler: [
        { id: 'acme', ad: 'Acme', adres: 'https://jobs.lever.co/acme' },
        { id: 'beta', ad: 'Beta', adres: 'https://boards.greenhouse.io/beta' },
      ],
    }));
    expect(farkSiniflandir(eski, yeniSirket).onayGerekli).toEqual([
      expect.objectContaining({ yol: ['kisisel', 'ilan', 'sirketler', 'beta', 'adres'], kategori: 'kalkan_gevsetme' }),
    ]);

    // Var olan şirketin adresini değiştirme (yol önekini kaldırma dahil)
    const adresDegisti = yapilandirma(etkinIlan({
      sirketler: [{ id: 'acme', ad: 'Acme', adres: 'https://jobs.lever.co' }],
    }));
    expect(farkSiniflandir(eski, adresDegisti).onayGerekli).toEqual([
      expect.objectContaining({ yol: ['kisisel', 'ilan', 'sirketler', 'acme', 'adres'], kategori: 'kalkan_gevsetme' }),
    ]);

    // Kaynak genişletme (açık ekleme ve anahtarı silerek 3 varsayılana açma)
    const kaynakEklendi = yapilandirma(etkinIlan({ kaynaklar: ['kariyer_net', 'iskur'] }));
    expect(farkSiniflandir(eski, kaynakEklendi).onayGerekli).toEqual([
      expect.objectContaining({ yol: ['kisisel', 'ilan', 'kaynaklar'], kategori: 'kalkan_gevsetme' }),
    ]);
    const kaynakSilindi = yapilandirma(etkinIlan({ kaynaklar: undefined }));
    expect(farkSiniflandir(eski, kaynakSilindi).onayGerekli).toEqual([
      expect.objectContaining({ yol: ['kisisel', 'ilan', 'kaynaklar'], kategori: 'kalkan_gevsetme' }),
    ]);

    // Hesap değiştirme ve silme (farklı varsayılan hesaba düşer)
    const hesapDegisti = yapilandirma(etkinIlan({ hesap: 'claude-kisisel' }));
    expect(farkSiniflandir(eski, hesapDegisti).onayGerekli).toEqual([
      expect.objectContaining({ yol: ['kisisel', 'ilan', 'hesap'], kategori: 'yetki_genisletme' }),
    ]);
    const hesapSilindi = yapilandirma(etkinIlan({ hesap: undefined }));
    expect(farkSiniflandir(hesapDegisti, hesapSilindi).onayGerekli).toEqual([
      expect.objectContaining({ yol: ['kisisel', 'ilan', 'hesap'], kategori: 'yetki_genisletme' }),
    ]);
    // Silinen hesap zaten varsayılan çözümse tarama hesabı değişmez.
    expect(farkSiniflandir(eski, hesapSilindi).onayGerekli).toEqual([]);

    // Konu değiştirme ve özel konudan varsayılana dönme
    const konuDegisti = yapilandirma(etkinIlan({ konu: 'ozel-konu' }));
    expect(farkSiniflandir(eski, konuDegisti).onayGerekli).toEqual([
      expect.objectContaining({ yol: ['kisisel', 'ilan', 'konu'], kategori: 'yetki_genisletme' }),
    ]);
    const konuVarsayilana = yapilandirma(etkinIlan({ konu: undefined }));
    expect(onayYollari(konuDegisti, konuVarsayilana)).toEqual(['kisisel.ilan.konu']);
  });

  it('daraltma, yalnızca şirket adı/arama ayarı değişimi ve kapatma serbesttir', () => {
    const eski = yapilandirma(etkinIlan({
      kaynaklar: ['kariyer_net', 'iskur'],
      sirketler: [
        { id: 'acme', ad: 'Acme', adres: 'https://jobs.lever.co/acme' },
        { id: 'beta', ad: 'Beta', adres: 'https://boards.greenhouse.io/beta' },
      ],
    }));
    const daraltilmis = yapilandirma(etkinIlan({
      kaynaklar: ['kariyer_net'],
      sirketler: [{ id: 'acme', ad: 'Acme A.Ş.', adres: 'https://jobs.lever.co/acme' }],
      aralikGun: 5,
      esikPuan: 75,
      enCokBasvuru: 2,
      arama: { anahtarKelimeler: ['TypeScript', 'Node.js'] },
    }));
    expect(farkSiniflandir(eski, daraltilmis).onayGerekli).toEqual([]);

    // Sıralama değişikliği serbest
    const sirali = yapilandirma(etkinIlan({
      kaynaklar: ['iskur', 'kariyer_net'],
      sirketler: eski.kisisel?.ilan?.sirketler,
    }));
    expect(farkSiniflandir(eski, sirali).onayGerekli).toEqual([]);

    // Modülü kapatma ya da bloğu silme serbest
    expect(farkSiniflandir(eski, yapilandirma({ etkin: false })).onayGerekli).toEqual([]);
    expect(farkSiniflandir(eski, yapilandirma(undefined)).onayGerekli).toEqual([]);
    // Kapalıyken açıkça şirket/kaynak eklemek yine onay ister (iki adımlı atlatma engeli)
    expect(onayYollari(
      yapilandirma({ etkin: false, kaynaklar: ['kariyer_net'] }),
      yapilandirma({ etkin: false, kaynaklar: ['kariyer_net', 'iskur'], sirketler: [{ id: 'x', ad: 'X', adres: 'https://x.example.com/jobs' }] }),
    )).toEqual(['kisisel.ilan.kaynaklar', 'kisisel.ilan.sirketler.x.adres']);
  });

  it('ConfigYukleyici onay kartı kabul edilene kadar önceki değerleri korur, serbest alanları sıcak yükler', async () => {
    const dizin = await mkdtemp(join(tmpdir(), 'ofis-ilan-onay-'));
    geciciDizinler.push(dizin);
    const yol = join(dizin, 'ofis.yaml');
    const ilk = yapilandirma(etkinIlan());
    await writeFile(yol, stringify(ilk), 'utf8');

    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);

    // Dış düzenleme: şirket ekle, mevcut adresi değiştir, kaynak genişlet, hesap ve konu değiştir + serbest aralikGun
    const yeni = yapilandirma(etkinIlan({
      hesap: 'claude-kisisel',
      konu: 'baska-konu',
      kaynaklar: ['kariyer_net', 'iskur'],
      sirketler: [
        { id: 'acme', ad: 'Acme', adres: 'https://jobs.lever.co/baska' },
        { id: 'saldirgan', ad: 'Saldırgan', adres: 'https://evil.example.com/jobs' },
      ],
      aralikGun: 7,
    }));
    await writeFile(yol, stringify(yeni), 'utf8');

    const sonuc = await yukleyici.yukle('izleyici');
    expect(sonuc.durum).toBe('onay_bekliyor');

    // Onay öncesi etkin yapılandırmada önceki izinler korunur; serbest aralikGun sıcak yüklenir
    const etkin = yukleyici.etkinYapilandirma()?.kisisel?.ilan;
    expect(etkin?.hesap).toBe('claude-ana');
    expect(etkin?.konu).toBe('is-arama');
    expect(etkin?.kaynaklar).toEqual(['kariyer_net']);
    expect(etkin?.sirketler).toEqual([{ id: 'acme', ad: 'Acme', adres: 'https://jobs.lever.co/acme' }]);
    expect(etkin?.aralikGun).toBe(7);

    // Onay sonrası yeni değerler yürürlüğe girer
    if (sonuc.durum === 'onay_bekliyor') {
      expect(yukleyici.bekleyenOnayiKabulEt(sonuc.bekleyen.ozet)).toBe(true);
    }
    const onaySonrasi = yukleyici.etkinYapilandirma()?.kisisel?.ilan;
    expect(onaySonrasi?.hesap).toBe('claude-kisisel');
    expect(onaySonrasi?.konu).toBe('baska-konu');
    expect(onaySonrasi?.kaynaklar).toEqual(['kariyer_net', 'iskur']);
    expect(onaySonrasi?.sirketler).toHaveLength(2);
  });

  it('yazılmamış hesapta Chrome eşi ya da hesap sırası değişince örtük tarama hesabı onay ister ve maskede kalır', () => {
    const kur = (hesaplar: OfisYaml['hesaplar']): OfisYaml => OfisYamlSemasi.parse({
      ...yapilandirma(etkinIlan({ hesap: undefined })), hesaplar,
    });
    const a = { id: 'claude-ana', saglayici: 'claude', home: 'varsayilan', chromeCihazi: 'chrome-1' } as const;
    const b = { id: 'claude-kisisel', saglayici: 'claude', home: 'varsayilan', chromeCihazi: 'chrome-2' } as const;
    const onayli = kur([a, b]);
    const chromesuz = kur([{ id: a.id, saglayici: 'claude', home: 'varsayilan' }, b]);
    expect(onayYollari(onayli, chromesuz)).toContain('kisisel.ilan.hesap');
    const yerDegisti = kur([b, a]);
    const fark = farkSiniflandir(onayli, yerDegisti);
    expect(fark.onayGerekli.map((d) => yolMetni(d.yol))).toEqual(['kisisel.ilan.hesap']);
    const maskeli = onayliIleMaskele(onayli, yerDegisti, fark.onayGerekli);
    expect(maskeli.kisisel?.ilan?.hesap).toBe('claude-ana');
    expect(farkSiniflandir(onayli, maskeli).onayGerekli).toEqual([]);
  });

  it('kaynaklar anahtarı silinerek genişletildiğinde maskeleme önceki dar listeyi korur', () => {
    const onayli = yapilandirma(etkinIlan({ kaynaklar: ['kariyer_net'] }));
    const yeni = yapilandirma(etkinIlan({ kaynaklar: undefined }));
    const fark = farkSiniflandir(onayli, yeni);
    expect(fark.onayGerekli.map((d) => yolMetni(d.yol))).toEqual(['kisisel.ilan.kaynaklar']);
    const maskeli = onayliIleMaskele(onayli, yeni, fark.onayGerekli);
    expect(maskeli.kisisel?.ilan?.kaynaklar).toEqual(['kariyer_net']);
    expect(farkSiniflandir(onayli, maskeli).onayGerekli).toEqual([]);
  });

  it('ilk kurulumda kapalı ilan risksizdir; etkin ve şirketli ilan riskleri maskelenir', () => {
    expect(ilkKurulumRiskleriniBul(yapilandirma({ etkin: false }))).toEqual([]);

    const riskli = yapilandirma(etkinIlan({ konu: 'ozel' }));
    const riskler = ilkKurulumRiskleriniBul(riskli);
    expect(riskler.map((d) => yolMetni(d.yol)).sort()).toEqual([
      'kisisel.ilan.etkin',
      'kisisel.ilan.hesap',
      'kisisel.ilan.konu',
      'kisisel.ilan.sirketler.acme.adres',
    ]);
    const maskeli = ilkKurulumMaskele(riskli, riskler);
    expect(maskeli).not.toBeNull();
    expect(maskeli?.kisisel?.ilan?.etkin).toBe(false);
    expect(maskeli?.kisisel?.ilan?.hesap).toBeUndefined();
    expect(maskeli?.kisisel?.ilan?.konu).toBeUndefined();
    expect(maskeli?.kisisel?.ilan?.sirketler).toEqual([]);
  });
});
