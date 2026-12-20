import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { SHOWCASE_OKUMA_ANAHTARI, SHOWCASE_YAZMA_ANAHTARI } from '../../src/showcase/anahtar.js';
import { ShowcaseIstemcisi } from '../../src/showcase/istemci.js';
import type { ShowcaseIntake } from '../../src/showcase/intakeSemasi.js';

const HEDEF = 'https://showcase.example';
const istekId = randomUUID();
const toplam = { TRY: 0, USD: 0, EUR: 0, missing_amount: 0, other_currency: 0, items: 0 };
const teklif: ShowcaseIntake = {
  mutation_key: 'oturum-1:1', revision: 1, intent: 'teklif_hazirla',
  customer: { mode: 'existing', id: randomUUID() },
  proposal: {
    title: 'Site', description: null, publish: false, total_price: null,
    currency: 'TRY', valid_until: null, sections: [], examples: [],
  },
  payments: [], services: [], project: null,
};

describe('S7 Showcase istemcisi', () => {
  it('GET ve POST için ayrı Keychain adları, Bearer sırları ve gerçek gövde biçimleri kullanır', async () => {
    const fetchFn = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({
        request_id: istekId, schema_version: 1, as_of: '2026-11-22T10:00:00.000Z',
        timezone: 'Europe/Istanbul', business_date: '2026-11-22', windows: ['gecikmis', 'bugun', '1_7', '8_30'],
        payments: [{
          source: 'payment', source_id: 'odeme', customer_id: 'musteri', customer_name: 'Sentetik müşteri',
          label: 'Taksit', service_type: null, due_date: '2026-11-22', days_left: 0, window: 'bugun',
          status: 'bekliyor', stored_status: 'bekliyor', amount: 500, currency: 'TRY', service_id: null,
          linked_payment_ids: [], in_totals: true, domain_expiry_date: null,
        }],
        services: [], warnings: [], totals: { gecikmis: toplam, bugun: toplam, '1_7': toplam, '8_30': toplam },
      }))
      .mockResolvedValueOnce(Response.json({
        request_id: istekId, receipt_id: randomUUID(), mutation_key: teklif.mutation_key, replay: false,
        created_at: '2026-11-22T10:00:00.000Z', result: {
          customer_id: 'id' in teklif.customer ? teklif.customer.id : null, customer_created: false, proposal_id: randomUUID(),
          project_detail_id: null, section_ids: [], example_ids: [], payments: [], services: [],
        },
      }, { status: 201 }));
    const oku = vi.fn((ad: string) => ad === SHOWCASE_OKUMA_ANAHTARI ? 'okuma-token-sahte' : 'yazma-token-sahte');
    const istemci = new ShowcaseIstemcisi({ ag: new FetchSarmal({ showcaseUrl: HEDEF, fetchFn }), anahtarlar: { oku } });
    await expect(istemci.finansGetir()).resolves.toMatchObject({ ok: true, veri: { business_date: '2026-11-22' } });
    await expect(istemci.intakeYaz(teklif, () => true)).resolves.toMatchObject({ ok: true, veri: { replay: false } });
    expect(oku.mock.calls).toEqual([[SHOWCASE_OKUMA_ANAHTARI], [SHOWCASE_YAZMA_ANAHTARI]]);
    const [get, post] = fetchFn.mock.calls;
    expect(get?.[0]).toBe(HEDEF + '/api/office/v1/finance-summary');
    expect(post?.[0]).toBe(HEDEF + '/api/office/v1/intakes');
    expect(get?.[1]).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(new Headers(get?.[1]?.headers).get('authorization')).toBe('Bearer okuma-token-sahte');
    expect(post?.[1]).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(new Headers(post?.[1]?.headers).get('authorization')).toBe('Bearer yazma-token-sahte');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual(teklif);
  });

  it('HTTP kodlarını ve Retry-After değerini taşır, hata gövdesindeki serbest metni taşımaz', async () => {
    const token = 'yazma-token-gizli';
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      code: 'rate_limited', request_id: istekId, message: token,
    }, { status: 429, headers: { 'Retry-After': '30' } }));
    const istemci = new ShowcaseIstemcisi({
      ag: new FetchSarmal({ showcaseUrl: HEDEF, fetchFn }), anahtarlar: { oku: () => token },
    });
    const sonuc = await istemci.intakeYaz(teklif, () => true);
    expect(sonuc).toMatchObject({ ok: false, kod: 'rate_limited', httpDurum: 429, istekId, tekrarSonraSn: 30 });
    expect(JSON.stringify(sonuc)).not.toContain(token);
  });

  it('anahtar beklerken doğruluğu bozulan onay POST açmaz', async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const istemci = new ShowcaseIstemcisi({
      ag: new FetchSarmal({ showcaseUrl: HEDEF, fetchFn }), anahtarlar: { oku: async () => 'yazma-token-sahte' },
    });
    let gecerli = true;
    const istek = istemci.intakeYaz(teklif, () => gecerli);
    gecerli = false;
    await expect(istek).resolves.toMatchObject({ ok: false, kod: 'onizleme_bayat' });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
