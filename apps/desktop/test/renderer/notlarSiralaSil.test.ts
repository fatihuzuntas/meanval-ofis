// @vitest-environment jsdom
// Notlar: vade sırası, gecikme rozeti (İstanbul günü, dakika duyarlı) ve kimliğe bağlı iki adımlı silme.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gecikmeRozeti, notSirala } from '../../src/renderer/sekmeler/Kisisel/notSirala.js';
import { Notlar } from '../../src/renderer/sekmeler/Kisisel/Notlar.js';
import { ofisIle, sahteKopru, type SahteKopru } from './yardimci.js';

vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => false, ilacAcik: () => false }));

// 22 Kasım 2026 09:30 İstanbul (UTC+3)
const SIMDI = Date.UTC(2026, 10, 22, 6, 30);

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: SIMDI }); });
afterEach(() => { vi.useRealTimers(); cleanup(); Reflect.deleteProperty(window, 'ofis'); });

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const oge = (n: number, baslik: string, ek: Record<string, unknown> = {}) => ({
  id: id(n), kaynak: 'yerel', tur: 'yapilacak', sinif: 'ozel', durum: 'acik', revizyon: 1, vade: null, vadeSaati: null,
  atandi: false, atanabilir: true, baslik: { sinif: 'ozel', deger: baslik }, govde: { sinif: 'ozel', deger: '' }, ...ek,
});

function kur(ogeler: unknown[], ek: Record<string, () => unknown> = {}): SahteKopru {
  const kopru = sahteKopru({ 'not.liste': () => ({ ogeler }), ...ek });
  ofisIle(createElement(Notlar, { aktif: true }), { kopru });
  return kopru;
}
const basliklar = () => screen.getAllByRole('heading', { level: 4 }).map(h => h.closest('li')!.querySelector('strong')!.textContent);
const silSayisi = (k: SahteKopru) => k.cagrilar.filter(c => c.method === 'not.sil').length;

describe('notSirala (saf)', () => {
  it('eski günler, bugün/gelecek, vadesizler; eşit vadede sıra korunur', () => {
    const a = [
      { n: 'vadesiz', vade: null, vadeSaati: null }, { n: 'gelecek', vade: '2026-11-25', vadeSaati: null },
      { n: 'eski', vade: '2026-11-20', vadeSaati: null }, { n: 'bugunB', vade: '2026-11-22', vadeSaati: null },
      { n: 'bugunA', vade: '2026-11-22', vadeSaati: null }, { n: 'vadesiz2', vade: null, vadeSaati: null },
    ];
    expect(notSirala(a, 'vade').map(x => x.n)).toEqual(['eski', 'bugunB', 'bugunA', 'gelecek', 'vadesiz', 'vadesiz2']);
    expect(notSirala(a, 'olusturma').map(x => x.n)).toEqual(a.map(x => x.n));
  });

  it('rozet: geçmiş gün Gecikti, tam dakika rozetsiz, bir dakika önce Saati geçti, tamamlananda yok', () => {
    const o = (vade: string | null, vadeSaati: string | null, durum = 'acik') => ({ vade, vadeSaati, durum }) as Parameters<typeof gecikmeRozeti>[0];
    expect(gecikmeRozeti(o('2026-11-21', null), '2026-11-22', '09:30')).toBe('Gecikti');
    expect(gecikmeRozeti(o('2026-11-22', '09:30'), '2026-11-22', '09:30')).toBeNull();
    expect(gecikmeRozeti(o('2026-11-22', '09:29'), '2026-11-22', '09:30')).toBe('Saati geçti');
    expect(gecikmeRozeti(o('2026-11-22', null), '2026-11-22', '23:59')).toBeNull();
    expect(gecikmeRozeti(o('2026-11-21', null, 'tamam'), '2026-11-22', '09:30')).toBeNull();
  });
});

describe('Notlar sıra ve rozet', () => {
  it('vade sırası seçilince sıra değişir; rozetler sabit saatle doğru', async () => {
    kur([
      oge(1, 'Vadesiz'), oge(2, 'Gelecek', { vade: '2026-11-25' }), oge(3, 'Eski', { vade: '2026-11-20' }),
      oge(4, 'Tam dakika', { vade: '2026-11-22', vadeSaati: '09:30' }), oge(5, 'Bir dk once', { vade: '2026-11-22', vadeSaati: '09:29' }),
    ]);
    await screen.findByText('Vadesiz');
    expect(basliklar()[0]).toBe('Vadesiz');
    fireEvent.change(screen.getByLabelText('Sıra:'), { target: { value: 'vade' } });
    expect(basliklar()).toEqual(['Eski', 'Bir dk once', 'Tam dakika', 'Gelecek', 'Vadesiz']);
    const li = (b: string) => screen.getByText(b).closest('li')!;
    expect(within(li('Eski')).getByText('Gecikti')).toBeTruthy();
    expect(within(li('Bir dk once')).getByText('Saati geçti')).toBeTruthy();
    expect(within(li('Tam dakika')).queryByText('Saati geçti')).toBeNull();
    expect(within(li('Tam dakika')).queryByText('Gecikti')).toBeNull();
    expect(within(li('Gelecek')).queryByText(/Gecikti|Saati geçti/)).toBeNull();
  });

  it('tamamlanan öğede rozet yok', async () => {
    kur([oge(1, 'Bitti', { durum: 'tamam', vade: '2026-11-20' })]);
    const satir = (await screen.findByText('Bitti')).closest('li')!;
    expect(within(satir).queryByText('Gecikti')).toBeNull();
    expect(within(satir).getByText('Tamam')).toBeTruthy();
  });
});

describe('Notlar silme', () => {
  const ikiBenzer = [oge(1, 'Market listesi'), oge(2, 'Market listesi')];
  const liSatir = (i: number) => screen.getAllByText('Market listesi')[i]!.closest('li')!;

  it('ilk tık ve vazgeçme not.sil üretmez; onay doğru kimliği siler', async () => {
    const kopru = kur(ikiBenzer, { 'not.sil': () => ({ id: id(2), silindi: true }) });
    await screen.findAllByText('Market listesi');
    fireEvent.click(within(liSatir(1)).getByRole('button', { name: 'Sil' }));
    expect(silSayisi(kopru)).toBe(0);
    expect(within(liSatir(0)).queryByRole('button', { name: 'Silmeyi onayla' })).toBeNull();
    fireEvent.click(within(liSatir(1)).getByRole('button', { name: 'Vazgeç' }));
    expect(silSayisi(kopru)).toBe(0);
    expect(within(liSatir(1)).getByRole('button', { name: 'Sil' })).toBeTruthy();
    fireEvent.click(within(liSatir(1)).getByRole('button', { name: 'Sil' }));
    fireEvent.click(within(liSatir(1)).getByRole('button', { name: 'Silmeyi onayla' }));
    await waitFor(() => expect(silSayisi(kopru)).toBe(1));
    expect(kopru.cagrilar.find(c => c.method === 'not.sil')!.params).toEqual({ id: id(2), revizyon: 1 });
  });

  it('çift onay tek not.sil üretir', async () => {
    let bitir: () => void = () => undefined;
    const kopru = kur(ikiBenzer, { 'not.sil': () => new Promise(r => { bitir = () => r({ id: id(1), silindi: true }); }) });
    await screen.findAllByText('Market listesi');
    fireEvent.click(within(liSatir(0)).getByRole('button', { name: 'Sil' }));
    const onay = within(liSatir(0)).getByRole('button', { name: 'Silmeyi onayla' });
    fireEvent.click(onay);
    fireEvent.click(onay);
    await waitFor(() => expect(silSayisi(kopru)).toBe(1));
    expect((within(liSatir(0)).getByRole('button', { name: 'Vazgeç' }) as HTMLButtonElement).disabled).toBe(true);
    bitir();
    await waitFor(() => expect(within(liSatir(0)).queryByRole('button', { name: 'Silmeyi onayla' })).toBeNull());
    expect(silSayisi(kopru)).toBe(1);
  });

  it('onay Sil anındaki revizyonu gönderir; silme sürerken başka satırın onayı açılmaz', async () => {
    let bitir: () => void = () => undefined;
    const kopru = kur([oge(1, 'Market listesi', { revizyon: 4 }), oge(2, 'Market listesi')],
      { 'not.sil': () => new Promise(r => { bitir = () => r({ id: id(1), silindi: true }); }) });
    await screen.findAllByText('Market listesi');
    fireEvent.click(within(liSatir(0)).getByRole('button', { name: 'Sil' }));
    fireEvent.click(within(liSatir(0)).getByRole('button', { name: 'Silmeyi onayla' }));
    await waitFor(() => expect(silSayisi(kopru)).toBe(1));
    expect(kopru.cagrilar.find(c => c.method === 'not.sil')!.params).toEqual({ id: id(1), revizyon: 4 });
    fireEvent.click(within(liSatir(1)).getByRole('button', { name: 'Sil' }));
    expect(within(liSatir(1)).queryByRole('button', { name: 'Silmeyi onayla' })).toBeNull();
    bitir();
    await waitFor(() => expect(within(liSatir(0)).queryByRole('button', { name: 'Silmeyi onayla' })).toBeNull());
  });

  it('silinen öğenin açık düzenleme formu kapanır', async () => {
    kur([oge(1, 'Market listesi')], { 'not.sil': () => ({ id: id(1), silindi: true }) });
    await screen.findByText('Market listesi');
    fireEvent.click(screen.getByRole('button', { name: 'Düzenle' }));
    expect(screen.getByRole('heading', { name: 'Öğeyi düzenle' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sil' }));
    fireEvent.click(screen.getByRole('button', { name: 'Silmeyi onayla' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Yeni öğe' })).toBeTruthy());
  });

  it('harici öğede silme eylemi yok', async () => {
    kur([oge(3, 'Google görevi', { kaynak: 'harici', revizyon: null, atanabilir: false })]);
    const satir = (await screen.findByText('Google görevi')).closest('li')!;
    expect(within(satir).queryByRole('button')).toBeNull();
  });
});
