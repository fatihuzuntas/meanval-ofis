// @vitest-environment jsdom
// Takvim çakışma işareti: saf yardımcı + haftalık liste + Bugün kartı (JSDOM).
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { TakvimListeSonucu } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BugunTakvim } from '../../src/renderer/sekmeler/Kisisel/BugunTakvim.js';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { bugunTakvimOzeti, cakisanOlaylar, gunlereAyir } from '../../src/renderer/sekmeler/Kisisel/takvimGosterim.js';
import { ofisIle, sahteKopru } from './yardimci.js';

vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => false, ilacAcik: () => false }));
afterEach(() => { vi.useRealTimers(); cleanup(); Reflect.deleteProperty(window, 'ofis'); });

type Olay = TakvimListeSonucu['olaylar'][number];
const K1 = '11111111-1111-4111-8111-111111111111';
const sa = (g: number, s: number, d = 0) => Date.UTC(2026, 10, g, s, d); // UTC
const ol = (baslik: string, baslangic: number, bitis: number, ek: Partial<Olay> = {}): Olay => ({
  kaynakId: K1, baslangic, bitis, tumGun: false, baslangicGun: null, bitisGun: null, rozet: 'mac',
  baslik: { sinif: 'ozel', deger: baslik }, ...ek,
});
const adlar = (k: Set<Olay>) => [...k].map((o) => o.baslik.deger).sort();

describe('cakisanOlaylar', () => {
  it('kısmi örtüşme ikisini işaretler', () => {
    expect(adlar(cakisanOlaylar([ol('A', sa(24, 9), sa(24, 10)), ol('B', sa(24, 9, 30), sa(24, 11))]))).toEqual(['A', 'B']);
  });
  it('iç içe aralıkta hepsi işaretlenir, ayrık olan işaretlenmez', () => {
    const k = cakisanOlaylar([ol('DIS', sa(24, 8), sa(24, 12)), ol('IC', sa(24, 9), sa(24, 10)), ol('SONRA', sa(24, 13), sa(24, 14))]);
    expect(adlar(k)).toEqual(['DIS', 'IC']);
  });
  it('uç uca randevu çakışma değildir', () => {
    expect(cakisanOlaylar([ol('A', sa(24, 9), sa(24, 10)), ol('B', sa(24, 10), sa(24, 11))]).size).toBe(0);
  });
  it('tüm gün ve sıfır süreli kayıt işaretlenmez ama saatli olayı da işaretletmez', () => {
    const k = cakisanOlaylar([
      ol('TG', sa(23, 21), sa(24, 21), { tumGun: true, baslangicGun: '2026-11-24', bitisGun: '2026-11-25' }),
      ol('SIFIR', sa(24, 9, 30), sa(24, 9, 30)), ol('A', sa(24, 9), sa(24, 10)),
    ]);
    expect(k.size).toBe(0);
  });
  it('aynı başlık, kaynak ve başlangıçlı iki ayrı randevu yine de çakışır (nesne kimliği)', () => {
    const a = ol('AYNI', sa(24, 9), sa(24, 10));
    const b = ol('AYNI', sa(24, 9), sa(24, 10));
    const k = cakisanOlaylar([a, b]);
    expect(k.has(a) && k.has(b)).toBe(true);
  });
  it('İstanbul gece yarısını aşan çift: iki satır kendi başlangıç günü grubunda işaretli', () => {
    // A: 24 Kasım 23:30 İst (20:30Z) - 25 Kasım 00:30 İst; B: 25 Kasım 00:15 İst (21:15Z) - 01:00 İst
    const a = ol('GECE-A', sa(24, 20, 30), sa(24, 21, 30));
    const b = ol('GECE-B', sa(24, 21, 15), sa(24, 22));
    const k = cakisanOlaylar([a, b]);
    const gruplar = gunlereAyir([a, b]);
    expect(gruplar.map((g) => g.gun)).toEqual(['2026-11-24', '2026-11-25']);
    for (const g of gruplar) expect(g.olaylar.every((o) => k.has(o))).toBe(true);
  });
});

describe('Bugün özeti', () => {
  it('sıradaki çakışıyorsa işaretlenir', () => {
    const a = ol('A', sa(24, 9), sa(24, 10));
    const b = ol('B', sa(24, 9, 30), sa(24, 11));
    expect(bugunTakvimOzeti([a, b], [], sa(24, 8)).siradakiCakisiyor).toBe(true);
    expect(bugunTakvimOzeti([a], [], sa(24, 8)).siradakiCakisiyor).toBe(false);
  });

  it('bitmiş etkinlikle örtüşme sıradakini çakışık yapmaz; gece yarısını aşan çakışma sayılır', () => {
    const a = ol('A', sa(24, 6), sa(24, 7));
    const b = ol('B', sa(24, 6, 30), sa(24, 7, 30));
    const o = bugunTakvimOzeti([a, b], [], sa(24, 7, 5));
    expect(o.siradaki?.baslik.deger).toBe('B');
    expect(o.siradakiCakisiyor).toBe(false);
    // İstanbul 23.30–00.30 ve ertesi gün 00.15–01.00 (UTC+3); saat 23.00.
    const gece = ol('Gece', sa(24, 20, 30), sa(24, 21, 30));
    const yarin = ol('Yarın', sa(24, 21, 15), sa(24, 22));
    const g = bugunTakvimOzeti([gece, yarin], [], sa(24, 20));
    expect(g.kalan).toBe(1);
    expect(g.siradakiCakisiyor).toBe(true);
  });
});

function veri(olaylar: Olay[]): TakvimListeSonucu {
  return {
    kaynaklar: [], olaylar, gorevler: [], eski: false, sonYenileme: 1_700_000_000_000,
    mac: { takvim: 'tamam', animsatici: 'tamam' }, google: { istemci: 'hazir', akis: 'yok', baglantilar: [] },
  };
}

describe('görünüm', () => {
  it('Bugün kartı Şimdi/Sıradaki olay çakışıyorsa rozet gösterir, yoksa göstermez', () => {
    const cakis = veri([ol('A', sa(24, 9), sa(24, 10)), ol('B', sa(24, 9, 30), sa(24, 11))]);
    const { unmount } = ofisIle(createElement(BugunTakvim, { veri: cakis, hata: null, simdi: sa(24, 9, 15), takvimeGit: () => {} }), { kopru: sahteKopru({}) });
    expect(within(screen.getByLabelText('Sıradaki etkinlik')).getByText('Çakışıyor')).toBeTruthy();
    unmount();
    ofisIle(createElement(BugunTakvim, { veri: veri([ol('A', sa(24, 9), sa(24, 10))]), hata: null, simdi: sa(24, 9, 15), takvimeGit: () => {} }), { kopru: sahteKopru({}) });
    expect(screen.queryByText('Çakışıyor')).toBeNull();
  });

  it('haftalık listede iki satıra da rozet konur', async () => {
    const t = veri([ol('SATIR-A', sa(25, 9), sa(25, 10)), ol('SATIR-B', sa(25, 9, 30), sa(25, 11)), ol('SATIR-C', sa(25, 12), sa(25, 13))]);
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru: sahteKopru({
      'hatirlatma.liste': () => ({ hatirlatmalar: [] }), 'takvim.liste': () => t,
    }), kayitModu: false });
    fireEvent.click(await screen.findByRole('tab', { name: 'Takvim' }));
    for (const ad of ['SATIR-A', 'SATIR-B']) {
      expect(within((await screen.findByText(ad)).closest('li')!).getByText('Çakışıyor')).toBeTruthy();
    }
    expect(within(screen.getByText('SATIR-C').closest('li')!).queryByText('Çakışıyor')).toBeNull();
  });
});
