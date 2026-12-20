import { describe, expect, it } from 'vitest';
import type { FaturaKuyrukGirdisi } from '../../src/fatura/kuyruk.js';
import { faturaPlani, kesimAnahtari, taslakAnahtari } from '../../src/fatura/plan.js';
import { C1, faturaKur, O, yeniOdeme } from './ortak.js';

const E1 = 'e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1';
const E2 = 'e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2';
const E3 = 'e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3';

function girdi(): FaturaKuyrukGirdisi {
  const k = faturaKur();
  try {
    return k.fatura.girdi();
  } finally {
    k.db.kapat();
  }
}
const anahtarlar = (g: FaturaKuyrukGirdisi, baslangic = '2026-11-25', elle: string[] = []) =>
  faturaPlani(g, baslangic, new Set(elle)).map((k) => k.dedupeKey).sort();

describe('fatura kart planı', () => {
  it('başlangıç gününden önce ödenen alacağa kart açılmaz; taslak fatura kesim kartı açar', () => {
    const g = girdi();
    expect(anahtarlar(g)).toEqual([kesimAnahtari(C1)]);
    const [kesim] = faturaPlani(g, '2026-11-25', new Set());
    expect(kesim?.veri).toMatchObject({ tur: 'fatura_kesim', eylemler: ['showcase_fatura_kesildi', 'showcase_fatura_iptal'],
      tutarKurus: 3000000, odemeIdleri: [O.ara, O.tasarim].sort() });
    expect(anahtarlar(g, '2026-01-01')).toEqual([kesimAnahtari(C1), taslakAnahtari(O.pesinat)].sort());
  });

  it('açık alacakta 30 gün penceresi; birleşebilir yalnız aynı müşteri ve para biriminde', () => {
    const g = girdi();
    g.odemeler = [...g.odemeler, yeniOdeme(g, E1, { vade: '2026-12-25' }), yeniOdeme(g, E2, { vade: '2026-12-26' }),
      yeniOdeme(g, E3, { vade: '2026-12-01', para_birimi: 'USD' })];
    expect(anahtarlar(g)).toEqual([kesimAnahtari(C1), taslakAnahtari(E1), taslakAnahtari(E3)].sort());
    const kart = faturaPlani(g, '2026-11-25', new Set()).find((k) => k.dedupeKey === taslakAnahtari(E1));
    expect(kart?.veri).toMatchObject({ tur: 'fatura_taslagi', eylemler: ['showcase_fatura_taslak', 'showcase_fatura_gerekmez'],
      elle: false, muaf: false, birlesebilir: [expect.objectContaining({ odemeId: O.pesinat, tutarKurus: 3000000 })] });
    // Pencere kayınca 31 gün ilerideki alacak da birleşebilir olur; USD alacak hiç girmez.
    const sonra = { ...g, bugun: '2026-11-27' };
    const kart2 = faturaPlani(sonra, '2026-11-25', new Set()).find((k) => k.dedupeKey === taslakAnahtari(E1));
    expect(kart2?.veri).toMatchObject({ birlesebilir: [expect.objectContaining({ odemeId: O.pesinat }), expect.objectContaining({ odemeId: E2 })] });
  });

  it('ortak müşteride kendiliğinden kart yok, elle açılır; elle muaf kart yalnız kaldırma sunar', () => {
    const g = girdi();
    g.musteriler = g.musteriler.map((m) => ({ ...m, iliski: 'ortak_uzerinden' }));
    g.odemeler = [...g.odemeler, yeniOdeme(g, E1, { vade: '2026-12-01' })];
    expect(anahtarlar(g)).toEqual([kesimAnahtari(C1)]);
    expect(anahtarlar(g, '2026-11-25', [E1])).toContain(taslakAnahtari(E1));
    const muaf = faturaPlani(girdi(), '2026-11-25', new Set([O.bagis])).find((k) => k.dedupeKey === taslakAnahtari(O.bagis));
    expect(muaf?.veri).toMatchObject({ eylemler: ['showcase_fatura_gerekmez_kaldir'], elle: true, muaf: true, birlesebilir: [] });
    // Sahiplik belirsizliği elle de açılmaz.
    expect(anahtarlar(girdi(), '2026-11-25', [O.hosting])).not.toContain(taslakAnahtari(O.hosting));
  });
});
