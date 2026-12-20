import { describe, expect, it } from 'vitest';
import type { ShowcaseFinansOzeti, ShowcaseHizmet } from '@ofis/contracts';
import { finansGorunumuHesapla } from '../../src/finans/hesap.js';
import { finansYanitiniDonustur, ShowcaseFinansYanitSemasi } from '../../src/showcase/finansSemasi.js';
import { birlestir, type KasaFaturaKaydi } from '../../src/vade/birlestir.js';

// Office v1 hizmetinde alan adı alanı yok; alan_adi hizmetinin etiketinden güvenle çıkarılır (canlı 1).
const simdiMs = Date.parse('2026-06-01T09:00:00.000Z');
const toplam = { TRY: 0, USD: 0, EUR: 0, missing_amount: 0, other_currency: 0, items: 0 };

function v1Yanit(etiket: string, tur = 'alan_adi') {
  return ShowcaseFinansYanitSemasi.parse({
    request_id: '7d0f0a52-5a43-4f0e-9a51-1f1f6c1d2a11', schema_version: 1, as_of: '2026-06-01T09:00:00.000Z',
    timezone: 'Europe/Istanbul', business_date: '2026-06-01', windows: ['gecikmis', 'bugun', '1_7', '8_30'],
    payments: [],
    services: [{
      source: 'service', source_id: 's1', customer_id: 'c1', customer_name: 'Sentetik müşteri', label: etiket,
      service_type: tur, due_date: '2026-06-20', days_left: 19, window: '8_30', status: 'aktif', stored_status: null,
      amount: 500, currency: 'TRY', service_id: 's1', linked_payment_ids: [], in_totals: true,
      domain_expiry_date: '2026-06-20',
    }],
    warnings: [], totals: { gecikmis: toplam, bugun: toplam, '1_7': toplam, '8_30': toplam },
  });
}

function gorunum(ozet: ShowcaseFinansOzeti | null) {
  return finansGorunumuHesapla({
    ozet, simdiMs, sonBasariliYenilemeMs: simdiMs, durum: 'guncel', elleYenileGerekli: false, hatalar: [],
  });
}

const fatura: KasaFaturaKaydi = {
  id: 'f1', orgId: 'meanval', kind: 'domain', cycle: 'yillik', nextDue: '2026-06-05', autoPay: false,
  active: true, etiket: 'Alan adı', tutarKurus: 1200, paraBirimi: 'USD', fqdn: 'Kanarya-AlanAdi.com.tr',
};

function hizmet(label: string | null, type: ShowcaseHizmet['type'] = 'alan_adi'): ShowcaseHizmet {
  return { id: 's1', customer_id: 'c1', customer_name: 'M', type, label, period_end: '2026-06-20', is_active: true,
    amount: 1, currency: 'TRY' };
}

describe('office v1 alan adı: hizmet etiketinden güvenli çıkarım', () => {
  it('"<alan adı> yenileme" etiketli alan_adi hizmeti aynı FQDN faturasıyla otomatik grup ve öneri kurar', () => {
    const finans = gorunum(finansYanitiniDonustur(v1Yanit('kanarya-alanadi.com.tr yenileme')));
    expect(finans.hizmetler[0]).toMatchObject({ alanAdi: 'kanarya-alanadi.com.tr', etiket: 'kanarya-alanadi.com.tr yenileme' });
    const sonuc = birlestir({ finans, faturalar: [fatura], simdiMs });
    const hizmetKalemi = sonuc.kalemler.find(k => k.kaynak === 'customer_service');
    const faturaKalemi = sonuc.kalemler.find(k => k.kaynak === 'bill');
    expect(hizmetKalemi?.grup).toBeDefined();
    expect(hizmetKalemi?.grup).toBe(faturaKalemi?.grup);
    expect(hizmetKalemi?.bagDurumu).toBe('oneri');
    expect(sonuc.ipuclari).toMatchObject([{ kod: 'iliskili_fatura_onerisi', kaynakId: 's1', alanAdi: 'kanarya-alanadi.com.tr' }]);
  });

  it.each([
    ['Kanarya-AlanAdi.com.tr', 'kanarya-alanadi.com.tr'],
    ['Yenileme: https://kanarya-alanadi.com.tr/ (yıllık)', 'kanarya-alanadi.com.tr'],
    ['kanarya-alanadi.com.tr.', 'kanarya-alanadi.com.tr'],
    ['çiçekçi.com.tr yenileme', 'çiçekçi.com.tr'],
  ])('%s → %s', (etiket, beklenen) => {
    expect(gorunum({ as_of: '2026-06-01T09:00:00Z', payments: [], services: [hizmet(etiket)] }).hizmetler[0]?.alanAdi)
      .toBe(beklenen);
  });

  it.each([
    ['iki farklı alan adı', 'a.com ve b.com.tr yenileme', 'alan_adi'],
    ['alan adı yok', 'Yıllık yenileme 1.500 TL', 'alan_adi'],
    ['sürüm numarası', 'Paket v2.5 yenileme', 'alan_adi'],
    ['e-posta adresi', 'fatura@kanarya-alanadi.com.tr', 'alan_adi'],
    ['e-postanın kullanıcı kısmı', 'ornek.com+fatura@posta.example yenileme', 'alan_adi'],
    ['kullanıcı kısmı alan adına benzeyen e-posta', 'Fatura: ornek.com.tr@posta.example', 'alan_adi'],
    ['alan adı dışı hizmet', 'kanarya-alanadi.com.tr sunucu', 'sunucu'],
  ] as const)('%s: çıkarım yapılmaz', (_ad, etiket, tur) => {
    expect(gorunum({ as_of: '2026-06-01T09:00:00Z', payments: [], services: [hizmet(etiket, tur)] }).hizmetler[0]?.alanAdi)
      .toBeNull();
  });

  it('etiketteki e-postanın kullanıcı kısmı aynı adlı faturayla grup oluşturmaz (bulgu 10)', () => {
    const finans = gorunum(finansYanitiniDonustur(v1Yanit('kanarya-alanadi.com.tr+fatura@posta.example yenileme')));
    expect(finans.hizmetler[0]?.alanAdi).toBeNull();
    const sonuc = birlestir({ finans, faturalar: [fatura], simdiMs });
    const hizmetKalemi = sonuc.kalemler.find(k => k.kaynak === 'customer_service');
    const faturaKalemi = sonuc.kalemler.find(k => k.kaynak === 'bill');
    expect(hizmetKalemi?.grup === undefined || hizmetKalemi.grup !== faturaKalemi?.grup).toBe(true);
    expect(sonuc.ipuclari).toEqual([]);
  });

  it('açık domain alanı etiketten önce gelir', () => {
    const s = { ...hizmet('eski-alan.com yenileme'), domain: 'yeni-alan.com' };
    expect(gorunum({ as_of: '2026-06-01T09:00:00Z', payments: [], services: [s] }).hizmetler[0]?.alanAdi).toBe('yeni-alan.com');
  });
});
