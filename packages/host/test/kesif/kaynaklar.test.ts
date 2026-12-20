import { OfisYamlSemasi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { adaylariTopla } from '../../src/kesif/kaynaklar.js';

const AYAR = OfisYamlSemasi.parse({
  surum: 4,
  ofis: { ad: 'Ofis' },
  kurumlar: { meanval: { ad: 'Meanval' }, musteri: { ad: 'Müşteri' }, kisisel: { ad: 'Kişisel' } },
  hesaplar: [{ id: 'c1', saglayici: 'claude', home: '/tmp/c1' }],
  projeler: {
    lig: { kurum: 'meanval', canli: { url: 'https://lig.ornek.com/', demo: 'https://demo.ornek.com.tr' } },
    vitrin: { kurum: 'musteri', canli: { url: 'https://ornek.com' } },
    bos: { kurum: 'meanval' },
  },
});

describe('adaylariTopla', () => {
  it('kayıtlı alana göre gruplar, kaynakları tekilleştirir ve kurumları birleştirir', () => {
    const adaylar = adaylariTopla({
      etkin: AYAR,
      coolify: [{ kurumId: 'meanval', uygulamalar: [{ fqdn: ['api.ornek.com', 'x.1-2-3-4.sslip.io'] }, { fqdn: ['api.ornek.com'] }] }],
      showcase: [
        { alanAdi: 'Ornek.com', domainBitisTarihi: '2027-01-10' },
        { alanAdi: 'www.ornek.com', domainBitisTarihi: '2026-12-20' },
        { alanAdi: null, domainBitisTarihi: '2026-01-01' },
      ],
      elle: ['ornek.com', 'atlas.com'],
    });
    expect(adaylar.map((a) => a.alan)).toEqual(['atlas.com', 'ornek.com', 'ornek.com.tr']);
    const ornek = adaylar[1];
    expect(ornek).toEqual({
      alan: 'ornek.com',
      fqdnler: ['ornek.com', 'api.ornek.com', 'lig.ornek.com', 'www.ornek.com'],
      kaynaklar: ['elle', 'proje', 'coolify', 'showcase'],
      kurumIdler: ['meanval', 'musteri'],
      kayitBitisGun: '2026-12-20',
    });
    expect(adaylar[0]).toMatchObject({ kaynaklar: ['elle'], kurumIdler: [], fqdnler: ['atlas.com'] });
    expect(adaylar[2]).toMatchObject({ kaynaklar: ['proje'], kurumIdler: ['meanval'], fqdnler: ['ornek.com.tr', 'demo.ornek.com.tr'] });
  });

  it('500 sınırında elle izlenen alan otomatik kaynaklara karşı korunur; çıktı alfabetik', () => {
    const fqdn = Array.from({ length: 500 }, (_, i) => `a${String(i).padStart(3, '0')}.com`);
    const adaylar = adaylariTopla({ etkin: null, coolify: [{ kurumId: 'meanval', uygulamalar: [{ fqdn }] }], elle: ['zzz.com'] });
    expect(adaylar).toHaveLength(500);
    expect(adaylar.at(-1)).toMatchObject({ alan: 'zzz.com', kaynaklar: ['elle'] });
    expect(adaylar.map((a) => a.alan)).toEqual([...adaylar.map((a) => a.alan)].sort());
  });

  it('kaynak yoksa boş; alan başına en çok 32 FQDN', () => {
    expect(adaylariTopla({ etkin: null, coolify: [], elle: [] })).toEqual([]);
    const fqdn = Array.from({ length: 40 }, (_, i) => `a${i}.ornek.com`);
    const [aday] = adaylariTopla({ etkin: null, coolify: [{ kurumId: 'meanval', uygulamalar: [{ fqdn }] }], elle: [] });
    expect(aday?.fqdnler).toHaveLength(32);
    expect(aday?.fqdnler[0]).toBe('ornek.com');
  });
});
