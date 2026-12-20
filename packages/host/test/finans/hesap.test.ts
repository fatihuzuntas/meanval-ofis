import { describe, expect, it } from 'vitest';
import type { ShowcaseFinansOzeti } from '@ofis/contracts';
import {
  finansGorunumuHesapla,
  gunFarki,
  istanbulGunu,
  TARIH_EKSIK_ETIKETI,
  tarihOnlyNormalize,
  vadeDilimiBelirle,
} from '../../src/finans/index.js';

function temelOzet(ek: Partial<ShowcaseFinansOzeti> = {}): ShowcaseFinansOzeti {
  return {
    as_of: '2026-11-22T09:00:00.000Z',
    business_date: '2026-11-22',
    payments: [],
    services: [],
    ...ek,
  };
}

describe('finans tarih ve UTC kayması (Europe/Istanbul)', () => {
  it('gece yarısı UTC kaymasında İstanbul gün başlangıcını esas alır', () => {
    // 2026-11-22T20:59:59Z = İstanbul 2026-11-22 23:59:59
    const geceOnce = Date.parse('2026-11-22T20:59:59.000Z');
    // 2026-11-22T21:00:00Z = İstanbul 2026-11-23 00:00:00 (UTC hâlâ 22 Kasım!)
    const geceSonra = Date.parse('2026-11-22T21:00:00.000Z');
    // 2026-11-22T22:30:00Z = İstanbul 2026-11-23 01:30:00
    const sabahaKarsi = Date.parse('2026-11-22T22:30:00.000Z');

    expect(istanbulGunu(geceOnce)).toBe('2026-11-22');
    expect(istanbulGunu(geceSonra)).toBe('2026-11-23');
    expect(istanbulGunu(sabahaKarsi)).toBe('2026-11-23');

    const ozet = temelOzet({
      payments: [
        {
          id: 'p1',
          customer_id: 'c1',
          customer_name: 'Kuzey A.Ş.',
          label: 'Peşinat',
          due_date: '2026-11-22',
          status: 'bekliyor',
          amount: 1000,
          currency: 'TRY',
        },
        {
          id: 'p2',
          customer_id: 'c1',
          customer_name: 'Kuzey A.Ş.',
          label: 'Teslim',
          due_date: '2026-11-23T00:00:00.000Z',
          status: 'bekliyor',
          amount: 500,
          currency: 'TRY',
        },
      ],
    });

    const once = finansGorunumuHesapla({
      ozet,
      simdiMs: geceOnce,
      sonBasariliYenilemeMs: geceOnce,
      durum: 'guncel',
      elleYenileGerekli: false,
      hatalar: [],
    });
    expect(once.isGunu).toBe('2026-11-22');
    expect(once.taksitler[0]).toMatchObject({ id: 'p1', kalanGun: 0, dilim: 'bugun', etkinDurum: 'bekliyor' });
    expect(once.taksitler[1]).toMatchObject({ id: 'p2', kalanGun: 1, dilim: 'gun_1_7', etkinDurum: 'bekliyor' });

    const sonra = finansGorunumuHesapla({
      ozet,
      simdiMs: geceSonra,
      sonBasariliYenilemeMs: geceSonra,
      durum: 'guncel',
      elleYenileGerekli: false,
      hatalar: [],
    });
    expect(sonra.isGunu).toBe('2026-11-23');
    // Geçmiş vadeli 'bekliyor' satırı DB'ye yazmadan etkin olarak 'gecikti' görünür (S7 §3, §7 test 7).
    expect(sonra.taksitler[0]).toMatchObject({
      id: 'p1',
      kalanGun: -1,
      dilim: 'gecikmis',
      saklananDurum: 'bekliyor',
      etkinDurum: 'gecikti',
    });
    expect(sonra.taksitler[1]).toMatchObject({ id: 'p2', kalanGun: 0, dilim: 'bugun', etkinDurum: 'bekliyor' });
  });

  it('geçersiz takvim tarihini reddeder ve gün farkını tam hesaplar', () => {
    expect(tarihOnlyNormalize('2026-02-29')).toBeNull();
    expect(tarihOnlyNormalize('2028-02-29')).toBe('2028-02-29');
    expect(gunFarki('2026-11-29', '2026-11-22')).toBe(7);
    expect(gunFarki('2026-11-21', '2026-11-22')).toBe(-1);
    expect(vadeDilimiBelirle(-1)).toBe('gecikmis');
    expect(vadeDilimiBelirle(0)).toBe('bugun');
    expect(vadeDilimiBelirle(1)).toBe('gun_1_7');
    expect(vadeDilimiBelirle(7)).toBe('gun_1_7');
    expect(vadeDilimiBelirle(8)).toBe('gun_8_30');
    expect(vadeDilimiBelirle(30)).toBe('gun_8_30');
    expect(vadeDilimiBelirle(31)).toBe('ileri');
    expect(vadeDilimiBelirle(null)).toBe('tarih_eksik');
  });
});

describe('finans görünümü hesapları (TRY/USD/EUR, dilimler, period_end, domain)', () => {
  const simdiMs = Date.parse('2026-11-22T09:00:00.000Z'); // İstanbul 2026-11-22 12:00

  it('TRY/USD/EUR ayrı toplanır, kur uydurulmaz, null tutar eksik sayılır ve dilimler çift sayılmaz', () => {
    const ozet = temelOzet({
      payments: [
        { id: 'p-gec', customer_id: 'c1', customer_name: 'Alfa', label: 'T1', due_date: '2026-11-21', status: 'gecikti', amount: 100.1, currency: 'TRY' },
        { id: 'p-bug', customer_id: 'c1', customer_name: 'Alfa', label: 'T2', due_date: '2026-11-22', status: 'bekliyor', amount: 200.2, currency: 'TRY' },
        { id: 'p-7g', customer_id: 'c2', customer_name: 'Beta', label: 'T3', due_date: '2026-11-29', status: 'bekliyor', amount: 50, currency: 'USD', service_id: 's-1' },
        { id: 'p-8g', customer_id: 'c2', customer_name: 'Beta', label: 'T4', due_date: '2026-11-30', status: 'bekliyor', amount: 75.5, currency: 'EUR' },
        { id: 'p-30g', customer_id: 'c3', customer_name: 'Gama', label: 'T5', due_date: '2026-12-22', status: 'bekliyor', amount: null, currency: 'TRY' },
        { id: 'p-31g', customer_id: 'c3', customer_name: 'Gama', label: 'T6', due_date: '2026-12-23', status: 'bekliyor', amount: 10, currency: 'USD' },
        // Ödenmiş taksit tahsilata girmez!
        { id: 'p-odendi', customer_id: 'c1', customer_name: 'Alfa', label: 'Ödendi', due_date: '2026-11-22', status: 'odendi', amount: 9999, currency: 'TRY' },
      ],
      services: [
        // p-7g bu hizmete bağlı: tahsilat toplamına bir kez girer, hizmet yenilemesi ayrı toplanır.
        { id: 's-1', customer_id: 'c2', customer_name: 'Beta', type: 'sunucu', label: 'VPS', period_end: '2026-11-29', is_active: true, amount: 50, currency: 'USD' },
        // Pasif hizmet dışlanır!
        { id: 's-pasif', customer_id: 'c2', customer_name: 'Beta', type: 'mail', label: 'Eski Mail', period_end: '2026-11-25', is_active: false, amount: 400, currency: 'TRY' },
      ],
    });

    const g = finansGorunumuHesapla({
      ozet,
      simdiMs,
      sonBasariliYenilemeMs: simdiMs,
      durum: 'guncel',
      elleYenileGerekli: false,
      hatalar: [],
    });

    expect(g.taksitler.map((t) => t.id)).not.toContain('p-odendi');
    expect(g.hizmetler.map((h) => h.id)).toEqual(['s-1']);
    expect(g.hizmetler[0]?.bagliTaksitIdleri).toEqual(['p-7g']);

    // 7 günlük kalem (p-7g) yalnız gun_1_7'de; gun_8_30'da iki kez sayılmaz!
    expect(g.dilimler.gecikmis.taksitAdedi).toBe(1);
    expect(g.dilimler.bugun.taksitAdedi).toBe(1);
    expect(g.dilimler.gun_1_7.taksitAdedi).toBe(1);
    expect(g.dilimler.gun_1_7.tahsilat.USD.toplamKurus).toBe(5000);
    expect(g.dilimler.gun_8_30.taksitAdedi).toBe(2); // p-8g + p-30g
    expect(g.dilimler.gun_8_30.tahsilat.USD.toplamKurus).toBe(0);
    expect(g.dilimler.gun_8_30.tahsilat.EUR.toplamKurus).toBe(7550);
    expect(g.dilimler.gun_8_30.tahsilat.eksikTutarAdedi).toBe(1);
    expect(g.dilimler.ileri.taksitAdedi).toBe(1);

    // Kuruş hassasiyeti: 100.1 + 200.2 = 30030 kuruş (float sapması yok), TRY/USD/EUR ayrı.
    expect(g.tahsilatToplami).toEqual({
      TRY: { toplamKurus: 30030, adet: 2 },
      USD: { toplamKurus: 6000, adet: 2 },
      EUR: { toplamKurus: 7550, adet: 1 },
      eksikTutarAdedi: 1,
    });
    expect(g.yenilemeToplami).toEqual({
      TRY: { toplamKurus: 0, adet: 0 },
      USD: { toplamKurus: 5000, adet: 1 },
      EUR: { toplamKurus: 0, adet: 0 },
      eksikTutarAdedi: 0,
    });
  });

  it('period_end eksikse "tarih eksik" işaretler; domain_expiry_date uyuşmazlığında iki tarih + tek uyarı üretir', () => {
    const ozet = temelOzet({
      services: [
        {
          id: 's-eksik',
          customer_id: 'c1',
          customer_name: 'Alfa',
          type: 'bakim',
          label: 'Bakım',
          period_end: null,
          is_active: true,
          amount: 1500,
          currency: 'TRY',
        },
        {
          id: 's-dom-esit',
          customer_id: 'c2',
          customer_name: 'Beta',
          type: 'alan_adi',
          label: 'beta.com',
          domain: 'beta.com',
          period_end: '2026-12-10',
          is_active: true,
          amount: 15,
          currency: 'USD',
        },
        {
          id: 's-dom-farkli',
          customer_id: 'c3',
          customer_name: 'Gama',
          type: 'alan_adi',
          label: 'gama.com',
          domain: 'gama.com',
          period_end: '2026-12-15',
          is_active: true,
          amount: 20,
          currency: 'USD',
        },
      ],
      domains: [
        { customer_id: 'c2', customer_name: 'Beta', domain: 'beta.com', domain_owner: 'biz', domain_expiry_date: '2026-12-10' },
        { customer_id: 'c3', customer_name: 'Gama', domain: 'gama.com', domain_owner: 'biz', domain_expiry_date: '2026-12-28' },
      ],
    });

    const g = finansGorunumuHesapla({
      ozet,
      simdiMs,
      sonBasariliYenilemeMs: simdiMs,
      durum: 'guncel',
      elleYenileGerekli: false,
      hatalar: [],
    });

    expect(g.hizmetler).toHaveLength(3);

    const eksik = g.hizmetler.find((h) => h.id === 's-eksik');
    expect(eksik).toMatchObject({
      vadeTarihi: null,
      kalanGun: null,
      dilim: 'tarih_eksik',
      tarihEksik: true,
      vadeDurumEtiketi: TARIH_EKSIK_ETIKETI,
    });
    expect(g.dilimler.tarih_eksik.hizmetAdedi).toBe(1);

    // Eşit domain tarihi: tek yenileme, uyuşmazlık yok.
    const esit = g.hizmetler.find((h) => h.id === 's-dom-esit');
    expect(esit?.domainUyusmazligi).toBeNull();
    expect(esit?.vadeTarihi).toBe('2026-12-10');

    // Çelişen domain tarihi: tek hizmet satırı (esas period_end), iki tarih + tek uyarı!
    const farkli = g.hizmetler.find((h) => h.id === 's-dom-farkli');
    expect(farkli?.vadeTarihi).toBe('2026-12-15');
    expect(farkli?.domainBitisTarihi).toBe('2026-12-28');
    expect(farkli?.domainUyusmazligi).toMatchObject({
      hizmetBitisTarihi: '2026-12-15',
      domainBitisTarihi: '2026-12-28',
    });

    const uyusmazlikUyarilari = g.uyarilar.filter((u) => u.kod === 'domain_tarih_uyusmazligi');
    expect(uyusmazlikUyarilari).toHaveLength(1);
    expect(uyusmazlikUyarilari[0]).toMatchObject({
      kaynakId: 's-dom-farkli',
      hizmetBitisTarihi: '2026-12-15',
      domainBitisTarihi: '2026-12-28',
    });
  });

  it('aynı müşteride birden fazla alan_adi hizmeti varsa eşleşmeyen ProjectDetail kör birleştirilmez', () => {
    const ozet = temelOzet({
      services: [
        { id: 's-a', customer_id: 'c1', customer_name: 'Delta', type: 'alan_adi', label: 'a.com', domain: 'a.com', period_end: '2026-12-01', is_active: true, amount: 15, currency: 'USD' },
        { id: 's-b', customer_id: 'c1', customer_name: 'Delta', type: 'alan_adi', label: 'b.com', domain: 'b.com', period_end: '2026-12-05', is_active: true, amount: 15, currency: 'USD' },
      ],
      domains: [
        { customer_id: 'c1', customer_name: 'Delta', domain: 'c.com', domain_owner: 'biz', domain_expiry_date: '2026-12-20' },
      ],
    });

    const g = finansGorunumuHesapla({
      ozet,
      simdiMs,
      sonBasariliYenilemeMs: simdiMs,
      durum: 'guncel',
      elleYenileGerekli: false,
      hatalar: [],
    });

    const eslesmeyen = g.hizmetler.find((h) => h.kaynak === 'project_domain');
    expect(eslesmeyen).toMatchObject({ alanAdi: 'c.com', eslestirmeGerekli: true });
    expect(g.uyarilar.some((u) => u.kod === 'eslestirme_gerekli')).toBe(true);
  });
});
