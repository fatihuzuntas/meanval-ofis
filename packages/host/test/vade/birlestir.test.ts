import { describe, expect, it } from 'vitest';
import type { ShowcaseFinansOzeti } from '@ofis/contracts';
import { finansGorunumuHesapla } from '../../src/finans/hesap.js';
import { uretici } from '../../src/vade/uretici.js';
import { birlestir, type FaturaBagi, type KasaFaturaKaydi } from '../../src/vade/birlestir.js';

function gorunumKur(ozet: ShowcaseFinansOzeti, simdiMs: number) {
  return finansGorunumuHesapla({
    ozet,
    simdiMs,
    sonBasariliYenilemeMs: simdiMs,
    durum: 'guncel',
    elleYenileGerekli: false,
    hatalar: [],
  });
}

describe('vade birlestir() — saf okuma modeli (v4 §27.2)', () => {
  const simdiMs = Date.parse('2026-06-01T09:00:00.000Z'); // İstanbul 2026-06-01 12:00

  it('Showcase yokken bağlı yerel fatura görünür kalır', () => {
    const faturalar: KasaFaturaKaydi[] = [{ id: 'f1', orgId: 'meanval', kind: 'domain', cycle: 'yillik',
      nextDue: '2026-06-07', autoPay: false, active: true, etiket: 'Alan adı', tutarKurus: null, paraBirimi: 'TRY' }];
    const baglar: FaturaBagi[] = [{ billId: 'f1', kaynak: 'customer_service', kaynakId: 's1', iliski: 'ayni', onay: 'onayli' }];
    expect(birlestir({ finans: null, faturalar, baglar, simdiMs }).kalemler).toMatchObject([{ kaynak: 'bill', kaynakId: 'f1' }]);
  });

  it('onaylı bağ finans kesintisinde aynı dönem ve kanal anahtarını kullanır', () => {
    const faturalar: KasaFaturaKaydi[] = [{ id: 'f1', orgId: 'meanval', kind: 'domain', cycle: 'yillik',
      nextDue: '2026-06-09', autoPay: false, active: true, etiket: 'Alan adı', tutarKurus: null, paraBirimi: 'TRY' }];
    const baglar: FaturaBagi[] = [{ billId: 'f1', kaynak: 'customer_service', kaynakId: 's1', iliski: 'ayni', onay: 'onayli' }];
    const finans = gorunumKur({
      as_of: '2026-06-01T09:00:00Z', payments: [],
      services: [{ id: 's1', customer_id: 'c1', customer_name: 'Müşteri', type: 'alan_adi', label: 'Yenileme',
        period_end: '2026-06-07', is_active: true, amount: 0, currency: 'TRY' }],
    }, simdiMs);
    const acik = birlestir({ finans, faturalar, baglar, simdiMs });
    const aday = uretici({ ...acik, simdiMs }).adaylar[0]!;
    expect(aday).toMatchObject({ vadeTarihi: '2026-06-07', pencere: 7,
      dedupeKey: 'vade:customer_service:s1:2026-06-07:7:mac' });
    expect(acik.yetkiliDonemler).toMatchObject([{ sonDonem: { yerel: '2026-06-09', yetkili: '2026-06-07' } }]);
    const kapali = birlestir({ finans: null, faturalar, baglar: acik.yetkiliDonemler, simdiMs });
    const sonraki = uretici({ ...kapali, simdiMs, kanallar: ['telegram', 'mac'],
      mevcutSatirlar: [{ dedupeKey: aday.dedupeKey, status: 'gonderildi' }] });
    expect(sonraki.adaylar).toMatchObject([{ channel: 'telegram', kaynak: 'bill' }]);
    expect(sonraki.adaylar[0]?.dedupeKey).toBe(aday.dedupeKey.replace(':mac', ':telegram'));
    expect(uretici({ ...acik, simdiMs,
      mevcutSatirlar: [{ dedupeKey: aday.dedupeKey, status: 'bekliyor' }] }).gecersizAnahtarlar).toEqual([]);
    const eskiAnahtar = 'vade:customer_service:s1:2026-06-09:30:mac';
    const duzeltme = uretici({ ...acik, simdiMs, mevcutSatirlar: [{ dedupeKey: eskiAnahtar, status: 'bekliyor' }] });
    expect(duzeltme.gecersizAnahtarlar).toEqual([eskiAnahtar]);
    expect(duzeltme.adaylar).toEqual([aday]);
  });

  it('aynı hizmetin period_end ve domain_expiry_date çakışmasını tek kalem + iki tarih + tek uyarı olarak döner (kabul 1)', () => {
    const finans = gorunumKur(
      {
        as_of: '2026-06-01T09:00:00.000Z',
        payments: [
          {
            id: 'pay-1',
            customer_id: 'c1',
            customer_name: 'Ornek A.Ş.',
            label: 'Alan adı tahsilatı',
            due_date: '2026-06-10',
            status: 'bekliyor',
            amount: 1000,
            currency: 'TRY',
            service_id: 'srv-dom',
          },
        ],
        services: [
          {
            id: 'srv-dom',
            customer_id: 'c1',
            customer_name: 'Ornek A.Ş.',
            type: 'alan_adi',
            label: 'ornek.com',
            domain: 'ornek.com',
            domain_owner: 'biz',
            period_end: '2026-06-20',
            is_active: true,
            amount: 20,
            currency: 'USD',
          },
        ],
        domains: [
          {
            customer_id: 'c1',
            customer_name: 'Ornek A.Ş.',
            domain: 'ornek.com',
            domain_owner: 'biz',
            domain_expiry_date: '2026-06-25',
          },
        ],
      },
      simdiMs,
    );

    const sonuc = birlestir({ finans, simdiMs });
    // Bağlı Payment ayrı kalem (tahsil), hizmet+domain birleşik TEK kalem (yenile).
    expect(sonuc.kalemler).toHaveLength(2);
    const taksit = sonuc.kalemler.find((k) => k.kaynak === 'payment');
    const hizmet = sonuc.kalemler.find((k) => k.kaynak === 'customer_service');

    expect(taksit).toMatchObject({
      kaynakId: 'pay-1',
      kurum: 'meanval',
      yon: 'tahsil',
      vade: '2026-06-10',
      grup: 'hizmet:srv-dom',
    });
    expect(hizmet).toMatchObject({
      kaynakId: 'srv-dom',
      kurum: 'meanval',
      yon: 'yenile',
      vade: '2026-06-20',
      ekTarih: '2026-06-25',
    });
    expect(hizmet?.uyari).toContain('2026-06-20');
    expect(hizmet?.uyari).toContain('2026-06-25');

    // domain_owner = "biz" ve eşleşen abonelik yok → ipucu çıkar.
    expect(sonuc.ipuclari.some((i) => i.kod === 'domain_sahibi_biz' && i.kaynakId === 'srv-dom')).toBe(true);
  });

  it('M1b kasa bill arayüzü: ayni+onayli bastırılır, iliskili/aynı FQDN iki tarih ve ortak grup korur', () => {
    const finans = gorunumKur(
      {
        as_of: '2026-06-01T09:00:00.000Z',
        payments: [],
        services: [
          {
            id: 'srv-1',
            customer_id: 'c1',
            customer_name: 'Kuzey',
            type: 'alan_adi',
            label: 'kuzey.com',
            domain: 'kuzey.com',
            domain_owner: 'biz',
            period_end: '2026-06-20',
            is_active: true,
            amount: 25,
            currency: 'USD',
          },
          {
            id: 'srv-2',
            customer_id: 'c2',
            customer_name: 'Güney',
            type: 'sunucu',
            label: 'Hetzner VPS',
            period_end: '2026-06-15',
            is_active: true,
            amount: 10,
            currency: 'EUR',
          },
        ],
      },
      simdiMs,
    );

    const faturalar: KasaFaturaKaydi[] = [
      // İlişkili çift: sağlayıcı ödemesi 3 Haziran, müşteri hizmet bitişi 20 Haziran (v4 §27.2 kabul 2).
      {
        id: 'bill-dom',
        orgId: 'meanval',
        kind: 'domain',
        cycle: 'yillik',
        nextDue: '2026-06-03',
        autoPay: false,
        active: true,
        etiket: 'Cloudflare kuzey.com',
        tutarKurus: 1200,
        paraBirimi: 'USD',
        fqdn: 'kuzey.com',
      },
      // Aynı olgunun onaylı tekrarı: Showcase esastır, bill satırı bastırılır (v4 §27.2 kabul 1).
      {
        id: 'bill-ayni',
        orgId: 'meanval',
        kind: 'sunucu',
        cycle: 'aylik',
        nextDue: '2026-06-15',
        autoPay: true,
        active: true,
        etiket: 'Hetzner VPS kopya',
        tutarKurus: 1000,
        paraBirimi: 'EUR',
      },
      // Ödenmiş kişisel ev faturası sonraki özete girmez.
      {
        id: 'bill-ev-odendi',
        orgId: 'kisisel',
        kind: 'ev',
        cycle: 'aylik',
        nextDue: '2026-06-05',
        autoPay: false,
        active: true,
        etiket: 'Elektrik',
        tutarKurus: 90000,
        paraBirimi: 'TRY',
        olayDurumu: 'odendi',
      },
      // Bekleyen kişisel fatura: sinif 'ozel' alır.
      {
        id: 'bill-ev-acik',
        orgId: 'kisisel',
        kind: 'ev',
        cycle: 'aylik',
        nextDue: '2026-06-08',
        autoPay: false,
        active: true,
        etiket: 'İnternet',
        tutarKurus: 60000,
        paraBirimi: 'TRY',
      },
    ];

    const baglar: FaturaBagi[] = [
      { billId: 'bill-ayni', kaynak: 'customer_service', kaynakId: 'srv-2', iliski: 'ayni', onay: 'onayli' },
    ];

    const sonuc = birlestir({ finans, faturalar, baglar, simdiMs });

    // bill-ayni ve bill-ev-odendi dışlandı; srv-1, srv-2, bill-dom, bill-ev-acik kaldı.
    expect(sonuc.kalemler.map((k) => k.kaynakId)).toEqual(['bill-dom', 'bill-ev-acik', 'srv-2', 'srv-1']);

    const domOde = sonuc.kalemler.find((k) => k.kaynakId === 'bill-dom');
    const domYenile = sonuc.kalemler.find((k) => k.kaynakId === 'srv-1');
    expect(domOde?.vade).toBe('2026-06-03');
    expect(domYenile?.vade).toBe('2026-06-20');
    expect(domOde?.grup).toMatch(/^[\w-]{43}$/);
    expect(domYenile?.grup).toBe(domOde?.grup);

    const kisiselKalem = sonuc.kalemler.find((k) => k.kaynakId === 'bill-ev-acik');
    expect(kisiselKalem?.sinif).toBe('ozel');

    // TRY/USD/EUR ayrı toplanır, kur çevrimi yok.
    expect(sonuc.toplamlar.ode.TRY.toplamKurus).toBe(60000);
    expect(sonuc.toplamlar.ode.USD.toplamKurus).toBe(1200);
    expect(sonuc.toplamlar.ode.EUR.toplamKurus).toBe(0);
    expect(sonuc.toplamlar.yenile.USD.toplamKurus).toBe(2500);
    expect(sonuc.toplamlar.yenile.EUR.toplamKurus).toBe(1000);

    // Kurum süzgeci doğru çalışır.
    const yalnizKisisel = birlestir({ finans, faturalar, baglar, simdiMs, kurumSuzgeci: 'kisisel' });
    expect(yalnizKisisel.kalemler.map((k) => k.kaynakId)).toEqual(['bill-ev-acik']);
  });

  it('UTC kayması altında İstanbul gününü kullanır (kabul 5)', () => {
    // 2026-06-01T21:30Z = İstanbul 2026-06-02 00:30
    const geceYarisiSonrasi = Date.parse('2026-06-01T21:30:00.000Z');
    const finans = gorunumKur(
      {
        as_of: '2026-06-01T21:30:00.000Z',
        payments: [
          {
            id: 'p-utc',
            customer_id: 'c1',
            customer_name: 'Müşteri',
            label: 'Taksit',
            due_date: '2026-06-01',
            status: 'bekliyor',
            amount: 500,
            currency: 'TRY',
          },
        ],
        services: [],
      },
      geceYarisiSonrasi,
    );

    const sonuc = birlestir({ finans, simdiMs: geceYarisiSonrasi });
    expect(sonuc.isGunu).toBe('2026-06-02');
    expect(sonuc.kalemler[0]).toMatchObject({ vade: '2026-06-01', kalanGun: -1, dilim: 'gecikmis' });
  });
});
