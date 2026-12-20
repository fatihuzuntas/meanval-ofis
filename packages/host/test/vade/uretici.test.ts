import { describe, expect, it } from 'vitest';
import type { VadeKalemi } from '@ofis/contracts';
import { finansGorunumuHesapla } from '../../src/finans/hesap.js';
import { birlestir } from '../../src/vade/birlestir.js';
import {
  uretici,
  vadeAdaylariniGrupla,
  vadeDedupeAnahtari,
  vadeDedupeAnahtariCoz,
  vadeKontrolZamaniGeldiMi,
  type MevcutVadeOutboxSatiri,
} from '../../src/vade/uretici.js';

function kalemYap(ek: Partial<VadeKalemi> & Pick<VadeKalemi, 'kaynak' | 'kaynakId' | 'vade'>): VadeKalemi {
  return {
    kurum: 'meanval',
    tur: ek.kaynak === 'payment' ? 'taksit' : 'alan_adi',
    yon: ek.kaynak === 'payment' ? 'tahsil' : ek.kaynak === 'bill' ? 'ode' : 'yenile',
    kalanGun: 0,
    dilim: ek.vade === null ? 'tarih_eksik' : 'bugun',
    sinif: ek.kurum === 'kisisel' ? 'ozel' : 'is',
    ...ek,
  };
}

describe('vade uretici() — tek üretici, 09:00 kontrolü ve dedupe anahtarı (v4 §27.2)', () => {
  it('anahtar biçimi vade:<kaynak>:<kaynakId>:<vadeTarihi>:<pencere>:<kanal> ve gidiş-dönüş ayrışır', () => {
    const anahtar = vadeDedupeAnahtari({
      kaynak: 'customer_service',
      kaynakId: 'srv:ozel:1',
      vadeTarihi: '2027-01-15',
      pencere: 7,
      kanal: 'telegram',
    });
    expect(anahtar).toBe('vade:customer_service:srv:ozel:1:2027-01-15:7:telegram');
    expect(vadeDedupeAnahtariCoz(anahtar)).toEqual({
      kaynak: 'customer_service',
      kaynakId: 'srv:ozel:1',
      vadeTarihi: '2027-01-15',
      pencere: 7,
      kanal: 'telegram',
    });
    expect(vadeDedupeAnahtariCoz('gecersiz:anahtar')).toBeNull();
  });

  it('09:00 Europe/Istanbul öncesi aday üretmez, 09:00 itibarıyla üretir', () => {
    // 05:59Z = İstanbul 08:59; 06:00Z = İstanbul 09:00
    const erkenMs = Date.parse('2026-11-22T05:59:00.000Z');
    const tamDokuzMs = Date.parse('2026-11-22T06:00:00.000Z');
    expect(vadeKontrolZamaniGeldiMi(erkenMs)).toBe(false);
    expect(vadeKontrolZamaniGeldiMi(tamDokuzMs)).toBe(true);

    const kalemler = [kalemYap({ kaynak: 'payment', kaynakId: 'p1', vade: '2026-11-29' })];
    const erkenSonuc = uretici({ kalemler, simdiMs: erkenMs });
    expect(erkenSonuc.erken).toBe(true);
    expect(erkenSonuc.adaylar).toHaveLength(0);
    const odenmis = uretici({ kalemler: [], simdiMs: erkenMs, etkinKaynaklar: ['payment'],
      mevcutSatirlar: [{ dedupeKey: 'vade:payment:p1:2026-11-29:7:mac', status: 'bekliyor' }] });
    expect(odenmis.gecersizAnahtarlar).toEqual(['vade:payment:p1:2026-11-29:7:mac']);

    const dokuzSonuc = uretici({ kalemler, simdiMs: tamDokuzMs });
    expect(dokuzSonuc.erken).toBe(false);
    expect(dokuzSonuc.adaylar).toHaveLength(1);
    expect(uretici({ kalemler, simdiMs: tamDokuzMs, mevcutSatirlar: [
      { dedupeKey: 'vade:payment:p1:2026-11-29:7:mac', status: 'gecersiz' },
    ] }).adaylar).toHaveLength(1);
    expect(dokuzSonuc.adaylar[0]).toMatchObject({
      dedupeKey: 'vade:payment:p1:2026-11-29:7:mac',
      topic: 'payment_due',
      pencere: 7,
      kalanGun: 7,
    });
  });

  it('varsayılan Mac eski Telegram bekleyenini kaldırır ve bildirim yükünü nötr tutar', () => {
    const tarih = '2026-11-29';
    const eski = `vade:payment:p1:${tarih}:7:telegram`;
    const sonuc = uretici({
      kalemler: [kalemYap({ kaynak: 'payment', kaynakId: 'p1', vade: tarih, etiket: 'Özel', tutar: { kurus: 123, paraBirimi: 'TRY' } })],
      simdiMs: Date.parse('2026-11-22T06:00:00Z'), mevcutSatirlar: [{ dedupeKey: eski, status: 'bekliyor' }],
    });
    expect(sonuc.gecersizAnahtarlar).toEqual([eski]);
    expect(sonuc.adaylar).toMatchObject([{ channel: 'mac', payload: {} }]);
    expect(sonuc.adaylar[0]?.payload).toEqual({});
  });

  it('aynı hizmetin iki kaynaktan okunan yenilemesi tek kalem ve kanal başına tek outbox kaydı üretir (kabul 1)', () => {
    const simdiMs = Date.parse('2026-12-08T06:00:00.000Z'); // İstanbul 2026-12-08 09:00
    const finans = finansGorunumuHesapla({
      ozet: {
        as_of: '2026-12-08T06:00:00.000Z',
        payments: [],
        services: [
          {
            id: 'srv-dom',
            customer_id: 'c1',
            customer_name: 'Alfa',
            type: 'alan_adi',
            label: 'alfa.com',
            domain: 'alfa.com',
            period_end: '2026-12-15',
            is_active: true,
            amount: 15,
            currency: 'USD',
          },
        ],
        // Uyuşmazlık olsa bile tek yenileme kalemi ve tek bildirim!
        domains: [
          {
            customer_id: 'c1',
            customer_name: 'Alfa',
            domain: 'alfa.com',
            domain_expiry_date: '2026-12-20',
          },
        ],
      },
      simdiMs,
      sonBasariliYenilemeMs: simdiMs,
      durum: 'guncel',
      elleYenileGerekli: false,
      hatalar: [],
    });

    const birlesik = birlestir({ finans, simdiMs });
    expect(birlesik.kalemler).toHaveLength(1);

    const sonuc = uretici({
      kalemler: birlesik.kalemler,
      simdiMs,
      kanallar: ['telegram', 'mac'],
    });
    expect(sonuc.adaylar.map((a) => a.dedupeKey)).toEqual([
      'vade:customer_service:srv-dom:2026-12-15:7:telegram',
      'vade:customer_service:srv-dom:2026-12-15:7:mac',
    ]);
    expect(sonuc.adaylar[0]?.topic).toBe('service_expiring');
  });

  it('ardışık iki dönem (ocak/şubat) ayrı teslim üretir; tarih düzeltmesi eskiyi geçersizler, M1a→M1b bekleyeni korur (kabul 3)', () => {
    const pencereGun = [30, 7, 0];
    const mevcut: MevcutVadeOutboxSatiri[] = [];

    // Ocak dönemi (2027-01-15): 30g, 7g, 0g
    const ocakKalemi = [kalemYap({ kaynak: 'customer_service', kaynakId: 'srv-1', vade: '2027-01-15' })];
    for (const tarih of ['2026-12-16', '2027-01-08', '2027-01-15']) {
      const s = uretici({
        kalemler: ocakKalemi,
        simdiMs: Date.parse(`${tarih}T06:00:00.000Z`),
        pencereGun,
        mevcutSatirlar: mevcut,
      });
      expect(s.adaylar).toHaveLength(1);
      mevcut.push({ dedupeKey: s.adaylar[0]!.dedupeKey, status: 'gonderildi' });
    }

    // Şubat dönemi (2027-02-15): aynı kaynakId ama farklı vadeTarihi → her pencerede 1 teslim!
    const subatKalemi = [kalemYap({ kaynak: 'customer_service', kaynakId: 'srv-1', vade: '2027-02-15' })];
    const subatAnahtarlar: string[] = [];
    for (const tarih of ['2027-01-16', '2027-02-08', '2027-02-15']) {
      const s = uretici({
        kalemler: subatKalemi,
        simdiMs: Date.parse(`${tarih}T06:00:00.000Z`),
        pencereGun,
        mevcutSatirlar: mevcut,
      });
      expect(s.adaylar).toHaveLength(1);
      subatAnahtarlar.push(s.adaylar[0]!.dedupeKey);
      mevcut.push({ dedupeKey: s.adaylar[0]!.dedupeKey, status: 'gonderildi' });
    }
    expect(subatAnahtarlar).toEqual([
      'vade:customer_service:srv-1:2027-02-15:30:mac',
      'vade:customer_service:srv-1:2027-02-15:7:mac',
      'vade:customer_service:srv-1:2027-02-15:0:mac',
    ]);

    // Tarih düzeltmesi: bekleyen 2027-03-10 satırı vade 2027-03-20'ye alınınca eskisi geçersiz olur, yenisinden 1 aday çıkar.
    const duzeltmeGunuMs = Date.parse('2027-03-03T06:00:00.000Z'); // İstanbul 2027-03-03 09:00
    const eskiBekleyen: MevcutVadeOutboxSatiri[] = [
      { dedupeKey: 'vade:payment:pay-9:2027-03-10:7:mac', status: 'bekliyor' },
    ];
    const duzeltilmis = uretici({
      kalemler: [kalemYap({ kaynak: 'payment', kaynakId: 'pay-9', vade: '2027-03-20' })],
      simdiMs: duzeltmeGunuMs,
      pencereGun,
      mevcutSatirlar: eskiBekleyen,
    });
    expect(duzeltilmis.gecersizAnahtarlar).toEqual(['vade:payment:pay-9:2027-03-10:7:mac']);
    expect(duzeltilmis.adaylar.map((a) => a.dedupeKey)).toEqual([
      'vade:payment:pay-9:2027-03-20:30:mac',
    ]);

    // M1a'dan kalan bekleyen satır, M1b (bill) eklendiğinde 1 teslim olarak kalır (ikinci kayıt üretilmez).
    const m1aBekleyen: MevcutVadeOutboxSatiri[] = [
      { dedupeKey: 'vade:payment:pay-9:2027-03-20:30:mac', status: 'bekliyor' },
    ];
    const m1bSonuc = uretici({
      kalemler: [
        kalemYap({ kaynak: 'payment', kaynakId: 'pay-9', vade: '2027-03-20' }),
        kalemYap({ kaynak: 'bill', kaynakId: 'bill-1', kurum: 'kisisel', vade: '2027-03-10', etiket: 'Gizli Ev Faturası', tutar: { kurus: 45000, paraBirimi: 'TRY' } }),
      ],
      simdiMs: duzeltmeGunuMs,
      pencereGun,
      mevcutSatirlar: m1aBekleyen,
    });
    expect(m1bSonuc.gecersizAnahtarlar).toEqual([]);
    expect(m1bSonuc.adaylar.map((a) => a.dedupeKey)).toEqual(['vade:bill:bill-1:2027-03-10:7:mac']);
    // Kişisel (ozel) faturanın outbox yükünde etiket ve tutar ASLA yer almaz (v4 §27.0, §27.2).
    expect(m1bSonuc.adaylar[0]?.sensitivity).toBe('ozel');
    expect(m1bSonuc.adaylar[0]?.payload).toEqual({ kimlik: 'bill-1' });
  });

  it('eksik tarihli kalemi atlar, aynı gruptaki adayları tek mesaj grubunda birleştirir ve ödenen kalemi geçersizler', () => {
    const simdiMs = Date.parse('2026-06-03T06:00:00.000Z'); // İstanbul 2026-06-03 09:00
    const sonuc = uretici({
      kalemler: [
        kalemYap({ kaynak: 'customer_service', kaynakId: 's-eksik', vade: null }),
        kalemYap({ kaynak: 'bill', kaynakId: 'b-1', vade: '2026-06-03', grup: 'fqdn:kuzey.com' }),
        kalemYap({ kaynak: 'customer_service', kaynakId: 's-1', vade: '2026-06-10', grup: 'fqdn:kuzey.com' }),
      ],
      simdiMs,
      mevcutSatirlar: [
        { dedupeKey: 'vade:payment:pay-odendi:2026-06-05:7:mac', status: 'bekliyor' },
      ],
      etkinKaynaklar: ['payment', 'customer_service', 'bill'],
    });

    expect(sonuc.atlananEksikTarih).toEqual(['s-eksik']);
    expect(sonuc.gecersizAnahtarlar).toEqual(['vade:payment:pay-odendi:2026-06-05:7:mac']);
    expect(sonuc.adaylar).toHaveLength(2);

    const gruplar = vadeAdaylariniGrupla(sonuc.adaylar);
    expect(gruplar).toHaveLength(1);
    expect(gruplar[0]?.map((a) => a.kaynakId)).toEqual(['b-1', 's-1']);
  });
});
