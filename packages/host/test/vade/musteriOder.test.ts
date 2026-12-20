// Müşterinin ya da üçüncü kişinin ödeyeceği hizmet (Showcase `in_totals: false`) toplama girmez ama kullanıcıya yine
// hatırlatılır: bitişe 30 ve 7 gün kala Mac adayı üretilir (Kullanıcının 25 Kas cevabı; vade kodu değişmedi).
import type { ShowcaseFinansOzeti } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { finansGorunumuHesapla } from '../../src/finans/hesap.js';
import { birlestir } from '../../src/vade/birlestir.js';
import { uretici } from '../../src/vade/uretici.js';

const an = (gun: string): number => Date.parse(`${gun}T06:00:00.000Z`);

function finans(simdiMs: number) {
  const ozet: ShowcaseFinansOzeti = {
    as_of: new Date(simdiMs).toISOString(),
    payments: [],
    services: [{
      id: 'srv-mo', customer_id: 'c1', customer_name: 'Ornek', type: 'alan_adi', label: 'ornek.com', domain: 'ornek.com',
      domain_owner: 'musteri', period_end: '2026-12-18', is_active: true, amount: null, currency: 'TRY', in_totals: false,
    }],
    domains: [],
  };
  return finansGorunumuHesapla({ ozet, simdiMs, sonBasariliYenilemeMs: simdiMs, durum: 'guncel', elleYenileGerekli: false, hatalar: [] });
}

describe('müşteri öder hizmet hatırlatması', () => {
  it('toplamaya girmez ama 30 ve 7 gün kala Mac adayı üretir', () => {
    const anahtarlar: string[] = [];
    for (const gun of ['2026-11-18', '2026-12-11']) {
      const simdiMs = an(gun);
      const { kalemler } = birlestir({ finans: finans(simdiMs), simdiMs });
      expect(kalemler).toMatchObject([{ kaynak: 'customer_service', kaynakId: 'srv-mo', vade: '2026-12-18' }]);
      const s = uretici({ kalemler, simdiMs, kanallar: ['mac'] });
      expect(s.adaylar).toHaveLength(1);
      anahtarlar.push(s.adaylar[0]?.dedupeKey ?? '');
    }
    expect(anahtarlar).toEqual(['vade:customer_service:srv-mo:2026-12-18:30:mac', 'vade:customer_service:srv-mo:2026-12-18:7:mac']);
  });
});
