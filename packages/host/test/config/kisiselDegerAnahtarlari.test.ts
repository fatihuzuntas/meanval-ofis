// Koddan ofis.yaml'a taşınan anahtarlar (`ofis.sahip`, `kurumlar.*.projeTohumlari`, `fiyat.kalibrasyonOnDolgu`):
// eski fixture değişmeden geçerli, yeni anahtarlı YAML geçerli, çift tohum hata; onay bandı bunları serbest sınıflar.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { ofisYamlCozumle } from '../../src/config/cozumleyici.js';
import { farkSiniflandir } from '../../src/config/onayBandi.js';

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'config', 'gecerli-v4.yaml');
const fixture = readFileSync(FIXTURE, 'utf8');

const KURUM_EKI = '  ornek-kurum:\n    ad: "Örnek Kurum"\n    amblem: ornek-kurum\n    projeTohumlari: [acme-site, ornek-web]\n';
const FIYAT = 'fiyat:\n  kalibrasyonOnDolgu:\n    paraBirimi: TRY\n    saatlikKurus: 150000\n    yuvarlamaYonu: yukari\n';

/** Fixture'a `ofis.sahip`, kurum (tohumlu) ve kök düzeyde `fiyat` bloğu ekler. */
function yeniAnahtarli(kurumEki = KURUM_EKI): string {
  return fixture
    .replace(/^ofis:\n/m, 'ofis:\n  sahip:\n    ad: "Örnek Kişi"\n')
    .replace(/^kurumlar:\n/m, `kurumlar:\n${kurumEki}`) + `\n${FIYAT}`;
}

describe('ofis.yaml kişisel değer anahtarları', () => {
  it('gecerli-v4.yaml değişmeden geçerli', () => {
    expect(ofisYamlCozumle(fixture).durum).toBe('gecerli');
  });

  it('yeni anahtarlı YAML geçerli', () => {
    const sonuc = ofisYamlCozumle(yeniAnahtarli());
    expect(sonuc.durum).toBe('gecerli');
    if (sonuc.durum !== 'gecerli') return;
    expect(sonuc.veri.ofis.sahip).toEqual({ ad: 'Örnek Kişi' });
    expect(sonuc.veri.kurumlar['ornek-kurum']?.projeTohumlari).toEqual(['acme-site', 'ornek-web']);
    expect(sonuc.veri.fiyat?.kalibrasyonOnDolgu).toEqual({ paraBirimi: 'TRY', saatlikKurus: 150000, yuvarlamaYonu: 'yukari' });
  });

  it('aynı proje iki kurumun tohumundaysa hata', () => {
    const ek = '  ornek-kurum:\n    ad: "Örnek"\n    projeTohumlari: [acme-site]\n  acme:\n    ad: "Acme"\n    projeTohumlari: [acme-site]\n';
    const sonuc = ofisYamlCozumle(yeniAnahtarli(ek));
    expect(sonuc.durum).toBe('gecersiz');
    if (sonuc.durum !== 'gecersiz') return;
    expect(sonuc.hatalar.map((h) => h.yol)).toEqual(['kurumlar.acme.projeTohumlari.0']);
  });
});

describe('onay bandı: yeni anahtarlar açıkça serbest', () => {
  const eski = (): OfisYaml => OfisYamlSemasi.parse({
    surum: 4, ofis: { ad: 'T' },
    kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' }, 'ornek-kurum': { ad: 'Örnek' } },
  });

  it('sahip adı, amblem, proje tohumu ve ön dolgu onay istemez', () => {
    const e = eski();
    const y = OfisYamlSemasi.parse({
      ...e, ofis: { ad: 'T', sahip: { ad: 'Örnek Kişi' } },
      kurumlar: { ...e.kurumlar, 'ornek-kurum': { ad: 'Örnek', amblem: 'ornek-kurum', projeTohumlari: ['acme-site'] } },
      fiyat: { kalibrasyonOnDolgu: { saatlikKurus: 100 } },
    });
    const { serbest, onayGerekli } = farkSiniflandir(e, y);
    expect(onayGerekli).toEqual([]);
    expect(serbest.map((d) => [d.yol.join('.'), d.aciklama])).toEqual([
      ['ofis.sahip.ad', 'Ofis sahibinin görünen adı değiştirildi'],
      ['kurumlar.ornek-kurum.amblem', 'Kurum amblemi değiştirildi: ornek-kurum'],
      ['kurumlar.ornek-kurum.projeTohumlari', 'Kurum proje tohumları değiştirildi: ornek-kurum'],
      ['fiyat.kalibrasyonOnDolgu.saatlikKurus', 'Kalibrasyon ön dolgusu değiştirildi'],
    ]);
  });
});
