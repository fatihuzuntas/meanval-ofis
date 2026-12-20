// @vitest-environment jsdom
// Ödendi sonrası tek tık "Gidere yaz": parametre kurucu ve bileşen akışı.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { VadeKalemi } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { giderParametreleri } from '../../src/renderer/sekmeler/Kisisel/abonelikGider.js';
import { vadeDilimiBelirle } from '../../../../packages/host/src/finans/tarih.js';
import { dilimBelirle, haftaOzeti, KisiselAbonelikler } from '../../src/renderer/sekmeler/Kisisel/KisiselAbonelikler.js';
import { paraMetni, tarihMetni } from '../../src/renderer/ortak/bicim.js';
import { istanbulGunu } from '../../src/renderer/sekmeler/Kisisel/takvimGosterim.js';
import { ofisIle, sahteKopru, SahteHata, type Isleyici } from './yardimci.js';

afterEach(cleanup);

const BILL = '22222222-2222-4222-8222-222222222222';
const fatura = (ek: Record<string, unknown> = {}) => ({
  kaynak: 'bill', kaynakId: BILL, kurum: 'kisisel', tur: 'abonelik', yon: 'ode', vade: '2026-12-01', kalanGun: 9,
  dilim: 'gun_8_30', tutar: { kurus: 12000, paraBirimi: 'TRY' }, etiket: 'X', sinif: 'kisisel', ...ek,
}) as unknown as VadeKalemi;
const gAd = (ad: string, vade = '2026-12-01', kurus = 12000) => `Gidere yaz · ${ad} · ${paraMetni(kurus, 'TRY')} · ${tarihMetni(vade)}`;
const say = (k: { cagrilar: { method: string }[] }, m: string) => k.cagrilar.filter(c => c.method === m).length;
const kur = (kalem: VadeKalemi, ek: Record<string, Isleyici> = {}) => {
  const kopru = sahteKopru({
    'abonelik.odendi': () => ({ sinif: 'is', deger: { id: BILL } }),
    'kfinans.kaydet': () => ({ sinif: 'finans', deger: { id: BILL } }),
    ...ek,
  });
  ofisIle(createElement(KisiselAbonelikler, { kalemler: [kalem], yenile: () => undefined }), { kopru });
  return kopru;
};

const kurCok = (kalemler: VadeKalemi[], ek: Record<string, Isleyici> = {}) => {
  const kopru = sahteKopru({
    'abonelik.odendi': () => ({ sinif: 'is', deger: { id: BILL } }),
    'kfinans.kaydet': () => ({ sinif: 'finans', deger: { id: BILL } }),
    ...ek,
  });
  ofisIle(createElement(KisiselAbonelikler, { kalemler, yenile: () => undefined }), { kopru });
  return kopru;
};
const kaydetler = (k: { cagrilar: { method: string; params: unknown }[] }) =>
  k.cagrilar.filter(c => c.method === 'kfinans.kaydet').map(c => c.params as { karsiTaraf: string; tarih: string; billId: string | null });

describe('giderParametreleri', () => {
  it('kaynakId UUID değilse billId null', () => {
    expect(giderParametreleri(fatura({ kaynakId: 'srv-9' }), 'X', '2026-11-24')?.billId).toBeNull();
  });
  it('tutarsız kalemde null', () => {
    expect(giderParametreleri(fatura({ tutar: undefined }), 'X', '2026-11-24')).toBeNull();
  });
  it('odeyenKurum 160 karakteri aşarsa null', () => {
    expect(giderParametreleri(fatura({ kurum: 'k'.repeat(161) }), 'X', '2026-11-24')).toBeNull();
  });
  it('ad 200 karaktere kırpılır', () => {
    expect(giderParametreleri(fatura(), 'a'.repeat(300), '2026-11-24')?.karsiTaraf).toHaveLength(200);
  });
});

describe('KisiselAbonelikler Gidere yaz', () => {
  it('Ödendi sonrası tek tıkla birebir parametreyle yazar', async () => {
    const kopru = kur(fatura());
    expect(screen.queryByRole('button', { name: gAd('X') })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ödendi · X' }));
    fireEvent.click(await screen.findByRole('button', { name: gAd('X') }));
    await waitFor(() => expect(screen.getByText("Gider Kişisel Finans'a yazıldı.")).toBeTruthy());
    expect(kopru.cagrilar.filter(c => c.method === 'kfinans.kaydet').map(c => c.params)).toEqual([{
      tarih: istanbulGunu(Date.now()), yon: 'gider', tutarKurus: 12000, paraBirimi: 'TRY', kategori: 'Abonelik',
      odeyenKurum: 'kisisel', karsiTaraf: 'X', not: null, billId: BILL,
    }]);
    expect(screen.queryByRole('button', { name: gAd('X') })).toBeNull();
  });

  it('çift tık tek kfinans.kaydet üretir', async () => {
    const kopru = kur(fatura());
    fireEvent.click(screen.getByRole('button', { name: 'Ödendi · X' }));
    const d = await screen.findByRole('button', { name: gAd('X') });
    fireEvent.click(d);
    fireEvent.click(d);
    await waitFor(() => expect(screen.getByText("Gider Kişisel Finans'a yazıldı.")).toBeTruthy());
    expect(say(kopru, 'kfinans.kaydet')).toBe(1);
  });

  it('tutarsız kalemde düğme çıkmaz', async () => {
    const kopru = kur(fatura({ tutar: undefined }));
    fireEvent.click(screen.getByRole('button', { name: 'Ödendi · X' }));
    await waitFor(() => expect(screen.getByText('Dönem ödendi olarak işaretlendi.')).toBeTruthy());
    expect(screen.queryByRole('button', { name: gAd('X') })).toBeNull();
    expect(say(kopru, 'kfinans.kaydet')).toBe(0);
  });

  it('finans_kapali hatası görünür, ödendi geri alınmaz, düğme kalır', async () => {
    const kopru = kur(fatura(), { 'kfinans.kaydet': () => { throw new SahteHata('finans_kapali', 'Kişisel Finans kapalı'); } });
    fireEvent.click(screen.getByRole('button', { name: 'Ödendi · X' }));
    fireEvent.click(await screen.findByRole('button', { name: gAd('X') }));
    expect((await screen.findByRole('alert')).textContent).toContain('Kişisel Finans kapalı');
    expect(say(kopru, 'abonelik.odendi')).toBe(1);
    expect(screen.getByRole('button', { name: gAd('X') })).toBeTruthy();
  });

  it('iki ayrı fatura: iki ayrı düğme, her biri kendi adayını yazar ve kaldırır', async () => {
    const B2 = '33333333-3333-4333-8333-333333333333';
    const kopru = kurCok([fatura(), fatura({ kaynakId: B2, etiket: 'Y', tutar: { kurus: 500, paraBirimi: 'TRY' } })]);
    fireEvent.click(screen.getByRole('button', { name: 'Ödendi · X' }));
    await screen.findByRole('button', { name: gAd('X') });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Ödendi · Y' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Ödendi · Y' }));
    fireEvent.click(await screen.findByRole('button', { name: gAd('Y', '2026-12-01', 500) }));
    await waitFor(() => expect(screen.queryByRole('button', { name: gAd('Y', '2026-12-01', 500) })).toBeNull());
    expect(screen.getByRole('button', { name: gAd('X') })).toBeTruthy();
    expect(kaydetler(kopru).map(p => [p.karsiTaraf, p.billId])).toEqual([['Y', B2]]);
  });

  it('aynı etiket ve vadeli farklı tutarlı iki ödemenin düğmeleri tutarla ayrışır', async () => {
    const B2 = '33333333-3333-4333-8333-333333333333';
    const kopru = kurCok([
      fatura({ etiket: 'İnternet', tutar: { kurus: 40000, paraBirimi: 'TRY' } }),
      fatura({ kaynakId: B2, etiket: 'İnternet', tutar: { kurus: 90000, paraBirimi: 'TRY' } }),
    ]);
    const odendiler = screen.getAllByRole('button', { name: 'Ödendi · İnternet' });
    fireEvent.click(odendiler[0]!);
    await screen.findByRole('button', { name: gAd('İnternet', '2026-12-01', 40000) });
    await waitFor(() => expect((odendiler[1] as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(odendiler[1]!);
    fireEvent.click(await screen.findByRole('button', { name: gAd('İnternet', '2026-12-01', 40000) }));
    await waitFor(() => expect(say(kopru, 'kfinans.kaydet')).toBe(1));
    expect(kopru.cagrilar.filter(c => c.method === 'kfinans.kaydet').map(c => (c.params as { tutarKurus: number }).tutarKurus)).toEqual([40000]);
    expect(screen.getByRole('button', { name: gAd('İnternet', '2026-12-01', 90000) })).toBeTruthy();
  });

  it('aynı faturanın iki dönemi ayrı düğme olur', async () => {
    const kopru = kurCok([fatura(), fatura({ vade: '2027-01-01' })]);
    const odendiler = screen.getAllByRole('button', { name: 'Ödendi · X' });
    fireEvent.click(odendiler[0]!);
    await screen.findByRole('button', { name: gAd('X', '2026-12-01') });
    await waitFor(() => expect((odendiler[1] as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(odendiler[1]!);
    await screen.findByRole('button', { name: gAd('X', '2027-01-01') });
    fireEvent.click(screen.getByRole('button', { name: gAd('X', '2026-12-01') }));
    await waitFor(() => expect(screen.queryByRole('button', { name: gAd('X', '2026-12-01') })).toBeNull());
    expect(screen.getByRole('button', { name: gAd('X', '2027-01-01') })).toBeTruthy();
    expect(say(kopru, 'kfinans.kaydet')).toBe(1);
  });

  it('ikinci ödemenin reddi ilk adayı silmez', async () => {
    let n = 0;
    kurCok([fatura(), fatura({ vade: '2027-01-01' })], {
      'abonelik.odendi': () => { n += 1; if (n === 2) throw new SahteHata('hata', 'Reddedildi'); return { sinif: 'is', deger: { id: BILL } }; },
    });
    const odendiler = screen.getAllByRole('button', { name: 'Ödendi · X' });
    fireEvent.click(odendiler[0]!);
    await screen.findByRole('button', { name: gAd('X', '2026-12-01') });
    await waitFor(() => expect((odendiler[1] as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(odendiler[1]!);
    expect((await screen.findByRole('alert')).textContent).toContain('Reddedildi');
    expect(screen.getByRole('button', { name: gAd('X', '2026-12-01') })).toBeTruthy();
    expect(screen.queryByRole('button', { name: gAd('X', '2027-01-01') })).toBeNull();
  });

  it('gece yarısından sonra gider önceki ödeme günüyle yazılır', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.parse('2026-11-23T23:59:00+03:00'));
      const kopru = kur(fatura());
      fireEvent.click(screen.getByRole('button', { name: 'Ödendi · X' }));
      const d = await screen.findByRole('button', { name: gAd('X') });
      vi.setSystemTime(Date.parse('2026-11-24T00:05:00+03:00'));
      fireEvent.click(d);
      await waitFor(() => expect(say(kopru, 'kfinans.kaydet')).toBe(1));
      expect(kaydetler(kopru)[0]?.tarih).toBe('2026-11-23');
    } finally {
      vi.useRealTimers();
    }
  });

  it('Ödendi başarısızsa düğme çıkmaz', async () => {
    kur(fatura(), { 'abonelik.odendi': () => { throw new SahteHata('hata', 'Olmadı'); } });
    fireEvent.click(screen.getByRole('button', { name: 'Ödendi · X' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Olmadı');
    expect(screen.queryByRole('button', { name: gAd('X') })).toBeNull();
  });
});

// Bugünden n gün sonrası (İstanbul, YYYY-MM-DD).
const gunSonra = (n: number, simdi = Date.now()): string =>
  new Date(Date.parse(`${istanbulGunu(simdi)}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe('haftaOzeti', () => {
  // Bileşen kalan günü vadeden yeniden hesaplar: vade, kalanGun ile tutarlı kurulur.
  const k = (kalanGun: number | null, ek: Record<string, unknown> = {}) =>
    fatura({ kalanGun, vade: kalanGun === null ? null : gunSonra(kalanGun), ...ek });
  const kurOzet = (kalemler: VadeKalemi[]) => {
    const kopru = sahteKopru({});
    ofisIle(createElement(KisiselAbonelikler, { kalemler, yenile: () => undefined }), { kopru });
    return kopru;
  };

  it('bugün ve 6. gün dahil, 7. gün ve gecikmiş hariç; tahsilat sayılmaz', () => {
    const o = haftaOzeti([
      k(0), k(6), k(7), k(-1), k(3, { yon: 'tahsil' }), k(null),
    ]);
    expect(o).toEqual({ toplamlar: [['TRY', 24000]], tutarsiz: 0, adet: 2 });
  });
  it('TRY birleşir, USD ayrı kalır', () => {
    const o = haftaOzeti([k(1), k(2), k(3, { tutar: { kurus: 500, paraBirimi: 'USD' } })]);
    expect(o.toplamlar).toEqual([['TRY', 24000], ['USD', 500]]);
  });
  it('tutarsız kalem ayrı sayılır', () => {
    const o = haftaOzeti([k(1), k(2, { tutar: undefined })]);
    expect(o).toEqual({ toplamlar: [['TRY', 12000]], tutarsiz: 1, adet: 2 });
  });
  it('işte yalnız tutarsızsa toplam yok, sıfır gösterilmez', () => {
    kurOzet([k(1, { tutar: undefined })]);
    const metin = screen.getByRole('status', { name: 'Önümüzdeki 7 gün ödeme özeti' }).textContent ?? '';
    expect(metin).toContain('1 ödemenin tutarı eksik');
    expect(metin).not.toMatch(/0,00/);
  });
  it('özet metni para birimlerini gösterir ve ek RPC üretmez', () => {
    // Taban: özetsiz kalemle yalnız ekleme formunun kendi açılış çağrısı olur.
    const taban = kurOzet([k(7)]).cagrilar.map(c => c.method);
    cleanup();
    const kopru = kurOzet([k(0), k(6, { kaynakId: 'b2' }), k(3, { kaynakId: 'b3', tutar: { kurus: 500, paraBirimi: 'USD' } }), k(7, { kaynakId: 'b4' })]);
    const metin = screen.getByRole('status', { name: 'Önümüzdeki 7 gün ödeme özeti' }).textContent ?? '';
    expect(metin).toContain('240,00');
    expect(metin).toContain('$5,00');
    expect(kopru.cagrilar.map(c => c.method)).toEqual(taban);
  });
  it('uygun kalem yoksa özet çizilmez', () => {
    kurOzet([k(7)]);
    expect(screen.queryByRole('status', { name: 'Önümüzdeki 7 gün ödeme özeti' })).toBeNull();
  });

  it('bugun verilince kalan gün vadeden hesaplanır; dünkü yanıtın kalanGun değeri kullanılmaz', () => {
    // Pazartesi yanıtı: pazartesi vadeli 100 TL (0 gün), sonraki pazartesi 500 TL (7 gün); bugün salı.
    const kalemler = [
      fatura({ vade: '2026-11-23', kalanGun: 0, tutar: { kurus: 10000, paraBirimi: 'TRY' } }),
      fatura({ kaynakId: 'b2', vade: '2026-11-30', kalanGun: 7, tutar: { kurus: 50000, paraBirimi: 'TRY' } }),
    ];
    expect(haftaOzeti(kalemler, '2026-11-24')).toEqual({ toplamlar: [['TRY', 50000]], tutarsiz: 0, adet: 1 });
  });

  it('ekran gece açık kalınca özet yenilemeden yeni güne geçer', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      vi.setSystemTime(Date.parse('2026-11-23T23:59:00+03:00'));
      kurOzet([
        fatura({ vade: '2026-11-23', kalanGun: 0, tutar: { kurus: 10000, paraBirimi: 'TRY' } }),
        fatura({ kaynakId: 'b2', vade: '2026-11-30', kalanGun: 7, tutar: { kurus: 50000, paraBirimi: 'TRY' } }),
      ]);
      const ozet = () => screen.getByRole('status', { name: 'Önümüzdeki 7 gün ödeme özeti' }).textContent ?? '';
      expect(ozet()).toContain('100,00');
      act(() => { vi.advanceTimersByTime(120_000); });
      expect(ozet()).toContain('500,00');
      expect(ozet()).not.toContain('100,00');
    } finally {
      vi.useRealTimers();
    }
  });

  it('dilim eşikleri host vadeDilimiBelirle ile eşleşir', () => {
    for (const n of [-1, 0, 7, 8, 30, 31, null]) expect(dilimBelirle(n)).toBe(vadeDilimiBelirle(n));
  });

  it('gece yarısı geçince aynı satır yeni host yanıtı olmadan gecikmiş olur; tarihsiz satır Tarih eksik kalır', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      vi.setSystemTime(Date.parse('2026-11-23T23:59:00+03:00'));
      kurOzet([
        fatura({ vade: '2026-11-23', kalanGun: 0, dilim: 'bugun' }),
        fatura({ kaynakId: 'b2', vade: null, kalanGun: null, dilim: 'tarih_eksik', etiket: 'Y' }),
      ]);
      const satir = () => screen.getAllByRole('row')[1]?.textContent ?? '';
      expect(satir()).toContain('Bugün');
      expect(satir()).not.toContain('Gecikmiş');
      act(() => { vi.advanceTimersByTime(120_000); });
      expect(satir()).toContain('1 gün gecikti');
      expect(satir()).toContain('Gecikmiş');
      expect(screen.getAllByRole('row')[2]?.textContent ?? '').toContain('Tarih eksik');
    } finally {
      vi.useRealTimers();
    }
  });
});
