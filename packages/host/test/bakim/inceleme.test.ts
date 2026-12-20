// Dalga 3 inceleme regresyonları: kartta müşteri, kök hizalama, girdi-ihlal bağı, Y1 önizlemesi, kartın geri dönüşü.
import type { OneriGirdisi, OneriVerisi } from '@ofis/contracts';
import { expect, it } from 'vitest';
import { bakimOnizle } from '../../src/bakim/onizleme.js';
import type { ShowcaseKesit } from '../../src/showcase/kesitSemasi.js';
import { H2, M1 } from '../oneri/ortak.js';
import { bakimKesiti, bekciKur, gunAni, HEDEF, ODEME } from './ortak.js';

const bag = () => ({ hedef: HEDEF, ozet: 'ozet' });

function koksuzKesit(): ShowcaseKesit {
  const kesit = bakimKesiti();
  const h = kesit.services.find((s) => s.id === H2);
  if (h === undefined) throw new Error('Bakım satırı eksik');
  Object.assign(h, { anchor_date: null, included_until: null, period_start: '2024-03-01', period_end: '2026-03-01', period_years: 2 });
  return kesit;
}

function kurVeOnizle(k: ReturnType<typeof bekciKur>, onek: string, girdi: OneriGirdisi) {
  k.bakim.tara();
  const s = k.db.get<{ id: number }>('SELECT id FROM musteri_oneri WHERE substr(dedupe_key, 1, ?) = ?', onek.length, onek);
  const satir = s === undefined ? null : k.oneri.servis.satir(s.id);
  if (satir === null) throw new Error(`Kart eksik: ${onek}`);
  return () => bakimOnizle(k.bakim, satir, girdi, bag);
}

it('bakım kartı müşteri adını taşır; eski dönemsiz ödeme kanıtta söylenir', () => {
  const kesit = koksuzKesit();
  kesit.payments.push({
    id: ODEME, customer_id: M1, service_id: H2, description: 'Eski yenileme', status: 'odendi', paid_date: '2025-03-02',
    created_at: null, amount_minor: 1500050, currency: 'TRY', due_date: '2025-03-01', kind: 'hizmet', period_start: null,
    period_end: null, revision: 1, split_from_id: null, collection_ref: null,
  });
  kesit.counts.payments = 1;
  const k = bekciKur('2026-11-25', kesit);
  try {
    k.bakim.tara();
    const kart = k.oneri.servis.liste().kartlar.find((c) => c.veri.tur === 'yillik_ucret_ihlali');
    expect(kart?.varlik).toBe(k.musteri.musteri(M1)?.ad);
    expect(kart?.kanitOzeti).toMatch(/dönemsiz eski ödeme/);
    expect(kart?.veri).toMatchObject({ kod: 'kok_eksik', paraBirimi: 'TRY' });
  } finally {
    k.db.kapat();
  }
});

it('kök atama çok yıllı dönemi kökten bir yıla hizalar ve dahil bitişi birlikte yazar', () => {
  const k = bekciKur('2026-11-25', koksuzKesit());
  try {
    const onizle = kurVeOnizle(k, `bekci:${M1}:kok_eksik:`, { eylem: 'showcase_bakim_duzelt', kok: '2024-03-01', dahilBitis: '2026-03-01' });
    const { istek, degisiklik } = onizle();
    expect(istek).toMatchObject({ tur: 'bakim_duzelt', govde: { set: {
      anchor_date: '2024-03-01', included_until: '2026-03-01', period_start: '2024-03-01', period_end: '2025-03-01', period_years: 1,
    } } });
    expect(degisiklik.alanlar.map((a) => a.alan)).toContain('included_until');
  } finally {
    k.db.kapat();
  }
});

it('kök eksik kartı yalnız tutarla uygulanamaz', () => {
  const k = bekciKur('2026-11-25', koksuzKesit());
  try {
    const onizle = kurVeOnizle(k, `bekci:${M1}:kok_eksik:`, { eylem: 'showcase_bakim_duzelt', tutar: 100 });
    expect(onizle).toThrow(expect.objectContaining({ kod: 'girdi_gecersiz' }));
  } finally {
    k.db.kapat();
  }
});

it('Y1 önizlemesi satır tutarı ve dönem ilerlemesini ayrıca gösterir', () => {
  const k = bekciKur('2026-12-06');
  try {
    const onizle = kurVeOnizle(k, `yenileme:${H2}:`, { eylem: 'showcase_bakim_alacagi', tutar: 2000000 });
    expect(onizle().degisiklik.alanlar).toEqual(expect.arrayContaining([
      { alan: 'service.amount_minor', onceki: '1500050', yeni: '2000000' },
      { alan: 'service.period_start', onceki: '2026-01-05', yeni: '2027-01-05' },
      { alan: 'service.period_end', onceki: '2027-01-05', yeni: '2028-01-05' },
    ]));
  } finally {
    k.db.kapat();
  }
});

it('uygulanmış kartın koşulu yazımdan sonraki kesitte sürerse kart geri açılır', () => {
  const k = bekciKur('2026-11-25', koksuzKesit());
  try {
    k.bakim.tara();
    const onek = `bekci:${M1}:kok_eksik:`;
    const id = k.db.get<{ id: number }>('SELECT id FROM musteri_oneri WHERE substr(dedupe_key, 1, ?) = ?', onek.length, onek)?.id ?? 0;
    const karar = gunAni('2026-11-25') + 1_000;
    k.db.run("UPDATE musteri_oneri SET durum = 'uygulandi', karar_at = ? WHERE id = ?", karar, id);
    const yeni = koksuzKesit();
    yeni.content_hash = 'f'.repeat(64);
    k.musteri.kesitUygula(yeni, HEDEF, karar - 500);
    k.bakim.tara();
    expect(k.oneri.servis.kart(id).durum).toBe('uygulandi');
    yeni.content_hash = 'e'.repeat(64);
    k.musteri.kesitUygula(yeni, HEDEF, karar + 500);
    k.bakim.tara();
    expect(k.oneri.servis.kart(id).durum).toBe('acik');
  } finally {
    k.db.kapat();
  }
});

it('kaçan gün yalnız yapılmış telafi taramasında bildirilir', () => {
  const k = bekciKur();
  try {
    k.bakim.tara();
    k.durum.simdi = gunAni('2026-12-15');
    k.durum.guncel = false;
    expect(k.bakim.durum().kacanGun).toBe(0);
  } finally {
    k.db.kapat();
  }
});

it('tahsilat kartı reddedilemez; açık listede bakım kartı sınırda kesilmez', () => {
  const k = bekciKur();
  try {
    const veri: OneriVerisi = { tur: 'tahsilat', eylem: 'showcase_odendi', eylemler: ['showcase_odendi'], odemeId: ODEME,
      donemBaslangic: '2027-01-05', donemBitis: '2028-01-05', tutarKurus: 100, paraBirimi: 'TRY', vade: '2027-01-05' };
    const depo = k.oneri.servis.depo;
    depo.ekle({ dedupeKey: `tahsilat:${ODEME}`, musteriId: M1, hizmetId: H2, varlik: null, veri, kanitOzeti: 'x' }, 1);
    for (let i = 0; i < 501; i += 1) {
      const dolgu = { tur: 'bag_onerisi', sinyal: 's' } as unknown as OneriVerisi;
      depo.ekle({ dedupeKey: `dolgu:${i}`, musteriId: M1, hizmetId: null, varlik: null, veri: dolgu, kanitOzeti: 'x' }, 10 + i);
    }
    const ilk = depo.liste({ kapsam: 'acik' })[0];
    expect(ilk?.dedupe_key).toBe(`tahsilat:${ODEME}`);
    expect(() => k.oneri.servis.reddet({ oneriId: ilk?.id ?? 0 })).toThrow(expect.objectContaining({ kod: 'reddedilemez' }));
  } finally {
    k.db.kapat();
  }
});
