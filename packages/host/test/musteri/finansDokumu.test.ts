import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MusteriFinansDokumuSonucuSemasi } from '@ofis/contracts';
import type { Db } from '../../src/db.js';
import { dokumuSigdir } from '../../src/musteri/butce.js';
import { MusteriDepo } from '../../src/musteri/depo.js';
import { finansDokumuGovdesi } from '../../src/musteri/finansDokumu.js';
import { faturaHaritasi } from '../../src/musteri/gorunum.js';
import { ShowcaseKesitSemasi } from '../../src/showcase/kesitSemasi.js';
import { dbKur, kesitTuret, sahteShowcase, servisKur, type HamKesit } from './ortak.js';

const BUGUN = '2026-11-25';
const MUSTERI = '11111111-1111-4111-8111-111111111111';
const ARSIVLI = '22222222-2222-4222-8222-222222222222';
const kimlik = (on: string, n: number): string => `${on}0000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const GECIKMIS = kimlik('a', 1);
const UZAK = kimlik('a', 2);
const YAKIN = kimlik('a', 3);
const ESKI_TAHSILAT = kimlik('a', 4);
const YENI_TAHSILAT = kimlik('a', 5);
const SILINECEK = kimlik('a', 6);
const PASIF = kimlik('c', 1);

type Odeme = HamKesit['payments'][number];
type OdemeDegisimi = Partial<Pick<Odeme, 'customer_id' | 'status' | 'due_date' | 'paid_date' | 'amount_minor' | 'currency'>>;
/** Fixture'daki ilk ödemeyi taban alıp alan değiştirir (sürüm alanları fixture'dan gelir). */
function odemeYapici(k: HamKesit): (id: string, d: OdemeDegisimi) => Odeme {
  const taban = k.payments[0];
  if (taban === undefined) throw new Error('fixture ödemesiz');
  return (id, d) => ({
    ...taban, id, customer_id: MUSTERI, service_id: null, description: `Ödeme ${id.slice(-1)}`, status: 'bekliyor',
    due_date: BUGUN, paid_date: null, amount_minor: 1000, currency: 'TRY', ...d,
  });
}

function ornekKesit(): HamKesit {
  return kesitTuret((k) => {
    const odeme = odemeYapici(k);
    k.payments = [
      odeme(UZAK, { due_date: '2027-06-13', amount_minor: 5000, currency: 'USD' }),
      odeme(YAKIN, { due_date: '2026-12-10', amount_minor: 2000, customer_id: ARSIVLI }),
      odeme(GECIKMIS, { due_date: '2026-10-01', amount_minor: 1000 }),
      odeme(ESKI_TAHSILAT, { status: 'odendi', due_date: '2026-02-01', paid_date: '2026-03-01' }),
      odeme(YENI_TAHSILAT, { status: 'odendi', due_date: '2026-08-01', paid_date: '2026-09-01' }),
      odeme(SILINECEK, { due_date: '2026-09-01' }),
    ];
    const ilk = k.services[0];
    if (ilk !== undefined) k.services.push({ ...ilk, id: PASIF, period_end: '2026-12-01', is_active: false });
  });
}

let db: Db;
beforeEach(() => { db = dbKur(); });
afterEach(() => { db.kapat(); });

function uygula(k: HamKesit): MusteriDepo {
  const depo = new MusteriDepo(db);
  depo.kesitUygula(ShowcaseKesitSemasi.parse(k), 'https://a.test', 1000);
  return depo;
}

describe('finans dökümü (saf)', () => {
  it('gecikmiş önce, uzak vade listede; ödenmiş yalnız tahsilatta, silinen hiçbir yerde yok', () => {
    const depo = uygula(ornekKesit());
    const odemeler = depo.odemeler().map((o) => (o.id === SILINECEK ? { ...o, silindi_at: 2000 } : o));
    const g = finansDokumuGovdesi(depo.musteriler(), depo.hizmetler(), odemeler, BUGUN);
    expect(g.alacaklar.map((o) => o.id)).toEqual([GECIKMIS, YAKIN, UZAK]);
    expect(g.alacaklar[0]).toMatchObject({ gecikmis: true, musteriId: MUSTERI, musteriAd: 'Ornek Musteri', musteriArsivli: false });
    expect(g.alacaklar[1]).toMatchObject({ musteriAd: 'Ic Marka', musteriArsivli: true });
    expect(g.alacaklar[2]).toMatchObject({ kalanGun: 200, gecikmis: false, tutar: { kurus: 5000, paraBirimi: 'USD' } });
    expect(g.tahsilatlar.map((o) => o.id)).toEqual([YENI_TAHSILAT, ESKI_TAHSILAT]);
    const hepsi = JSON.stringify(g);
    expect(hepsi).not.toContain(SILINECEK);
    expect(g).toMatchObject({ alacakToplamAdedi: 3, gecikmisAdedi: 1, tahsilatToplamAdedi: 2 });
    expect(g.kirpildi).toBeUndefined();
  });

  it('para birimleri ayrı toplanır; pasif hizmet yenilemelerde yok, bitiş artan', () => {
    const depo = uygula(ornekKesit());
    const g = finansDokumuGovdesi(depo.musteriler(), depo.hizmetler(), depo.odemeler(), BUGUN);
    expect(g.acikToplam).toMatchObject({
      TRY: { toplamKurus: 4000, adet: 3 }, USD: { toplamKurus: 5000, adet: 1 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0,
    });
    expect(g.gecikmisToplam).toMatchObject({ TRY: { toplamKurus: 2000, adet: 2 }, USD: { toplamKurus: 0, adet: 0 } });
    expect(g.yenilemeler.map((h) => h.id)).not.toContain(PASIF);
    expect(g.yenilemeler.map((h) => h.donemBitis)).toEqual(['2027-01-15', '2027-03-01']);
    expect(g.yenilemeler[0]).toMatchObject({ musteriAd: 'Ornek Musteri', tur: 'bakim', kalanGun: 51 });
    expect(g.yenilemeToplamAdedi).toBe(2);
  });

  it('v6 TL tahsilatı ödenmiş döviz satırında görünür', () => {
    const ham: unknown = JSON.parse(readFileSync(new URL('./fixtures/kesit-ornek-v6.json', import.meta.url), 'utf8'));
    const depo = new MusteriDepo(db);
    depo.kesitUygula(ShowcaseKesitSemasi.parse(ham), 'https://a.test', 1000);
    const g = finansDokumuGovdesi(depo.musteriler(), depo.hizmetler(), depo.odemeler(), BUGUN, faturaHaritasi(depo.faturalar()));
    const odenen = g.tahsilatlar.find((o) => o.id === 'f0000000-0000-4000-8000-000000000001');
    expect(odenen).toMatchObject({
      durum: 'odendi', tutar: { kurus: 10000, paraBirimi: 'USD' },
      tahsilat: { tutarKurus: 500000, paraBirimi: 'TRY', kurE4: 500000, kurGunu: '2026-11-23', kaynak: 'tcmb' },
    });
    expect(g.alacaklar.some((o) => o.id === 'f0000000-0000-4000-8000-000000000002')).toBe(true);
  });

  it('ödeme tarihi bilinmeyen tahsilat tarihlilerden sonra gelir', () => {
    const k = kesitTuret((h) => {
      const odeme = odemeYapici(h);
      h.payments = [
        odeme(ESKI_TAHSILAT, { status: 'odendi', due_date: '2026-11-01', paid_date: null }),
        odeme(YENI_TAHSILAT, { status: 'odendi', due_date: '2026-01-01', paid_date: '2026-02-01' }),
      ];
    });
    const depo = uygula(k);
    const g = finansDokumuGovdesi(depo.musteriler(), depo.hizmetler(), depo.odemeler(), BUGUN);
    expect(g.tahsilatlar.map((o) => [o.id, o.odemeTarihi])).toEqual([[YENI_TAHSILAT, '2026-02-01'], [ESKI_TAHSILAT, null]]);
  });

  it('azami aşımı: ilk 500 satır, toplam adet ve para toplamı tüm satırlardan', () => {
    const k = kesitTuret((h) => {
      const odeme = odemeYapici(h);
      h.payments = Array.from({ length: 501 }, (_, i) => odeme(kimlik('b', i + 1), { due_date: '2027-02-01', amount_minor: 100 }));
    });
    const depo = uygula(k);
    const g = finansDokumuGovdesi(depo.musteriler(), depo.hizmetler(), depo.odemeler(), BUGUN);
    expect(g.alacaklar).toHaveLength(500);
    expect(g).toMatchObject({ alacakToplamAdedi: 501, kirpildi: true, acikToplam: { TRY: { toplamKurus: 50100, adet: 501 } } });
  });
});

describe('finans dökümü (servis)', () => {
  it('bütçe aşımında önce tahsilat kırpılır, toplamlar değişmez', () => {
    const k = kesitTuret((h) => {
      const odeme = odemeYapici(h);
      h.payments = Array.from({ length: 400 }, (_, i) => odeme(kimlik('b', i + 1), {
        status: i < 200 ? 'odendi' : 'bekliyor', paid_date: i < 200 ? '2026-05-01' : null, due_date: '2027-02-01',
      }));
    });
    const { servis } = servisKur(db);
    servis.depo.kesitUygula(ShowcaseKesitSemasi.parse(k), 'https://a.test', 1000);
    const tam = servis.finansDokumu();
    const kucuk = dokumuSigdir(tam, 60_000);
    expect(kucuk.kirpildi).toBe(true);
    expect(kucuk.tahsilatlar.length).toBeLessThan(kucuk.alacaklar.length);
    expect(kucuk.acikToplam).toEqual(tam.acikToplam);
    expect(Buffer.byteLength(JSON.stringify(kucuk), 'utf8')).toBeLessThanOrEqual(60_000);
    // Sıra: tahsilat ve yenileme tükenmeden alacaktan satır atılmaz.
    expect(kucuk.alacaklar.length).toBeLessThan(tam.alacaklar.length);
    expect(kucuk).toMatchObject({ tahsilatlar: [], yenilemeler: [] });
    for (const butce of [100_000, 120_000, 150_000]) {
      const s = dokumuSigdir(tam, butce);
      if (s.tahsilatlar.length > 0) expect(s.alacaklar).toHaveLength(tam.alacaklar.length);
      expect(Buffer.byteLength(JSON.stringify(s), 'utf8')).toBeLessThanOrEqual(butce);
    }
  });

  it('hiç eşitlenmemiş yansıma: erisim_yok, nesil 0, boş listeler', () => {
    const { servis } = servisKur(db);
    const s = MusteriFinansDokumuSonucuSemasi.parse(servis.finansDokumu());
    expect(s).toMatchObject({
      gizli: false, durum: 'erisim_yok', nesil: 0, alacaklar: [], yenilemeler: [], tahsilatlar: [],
      alacakToplamAdedi: 0, yenilemeToplamAdedi: 0, tahsilatToplamAdedi: 0,
    });
  });

  it('eşitlemeden sonra 30 günden uzak alacak dökümde ve sonuç şemadan geçer', async () => {
    const sahte = sahteShowcase();
    sahte.yanit({ govde: ornekKesit() });
    const { servis } = servisKur(db, sahte);
    await servis.esitle();
    const s = MusteriFinansDokumuSonucuSemasi.parse(servis.finansDokumu());
    expect(s).toMatchObject({ gizli: false, durum: 'guncel', nesil: 1 });
    expect(s.alacaklar.map((o) => o.id)).toContain(UZAK);
  });
});
