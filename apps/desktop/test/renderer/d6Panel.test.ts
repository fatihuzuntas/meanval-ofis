// @vitest-environment jsdom
// D5 renderer bulguları: kopuşta mod bilinmez, Vadeler rozeti, Finans olay döngüsü yok, kaçırılan "Aldım".
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { Finans } from '../../src/renderer/sekmeler/Finans.js';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

// İlaç askıda (ILAC_ACIK=false); bu dosya ilaç arayüzünü dener.
vi.mock('../../src/renderer/ozellikler.js', async (orijinal) => ({ ...(await orijinal<typeof import('../../src/renderer/ozellikler.js')>()), ilacAcik: () => true }));

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const toplam = () => ({
  TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0,
});
const vadeYaniti = () => ({
  isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler: [],
  toplamlar: { tahsil: toplam(), yenile: toplam(), ode: toplam() }, ipuclari: [],
});

describe('kopuşta kayıt modu bilinmez (D5 Uygulama.tsx:68)', () => {
  it('kopup yeniden bağlanınca durum yanıtı gelene kadar kurum seçici ve paneller çizilmez', async () => {
    const kopru = sahteKopru({
      'ofis.durum': () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: false }),
      'kurum.eslemeKartlari': () => [],
    });
    Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
    render(createElement(Uygulama));
    expect(await screen.findByRole('radiogroup', { name: 'Kurum' })).toBeTruthy();

    kopru.baglantiGonder({ durum: 'kopuk', neden: 'soket', sonrakiDenemeMs: 100 });
    await waitFor(() => expect(screen.queryByRole('radiogroup', { name: 'Kurum' })).toBeNull());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Ofis');

    // Mod başka bağlantıdan açıldı; durum sorgusu yanıtsız: eski "kapalı" değeri kullanılmaz.
    kopru.isleyiciler['ofis.durum'] = () => new Promise(() => undefined);
    kopru.baglantiGonder({ durum: 'bagli', hostVersion: '0.0.0', protocolVersion: 1 });
    expect(await screen.findByText('Kayıt modu doğrulanıyor…')).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: 'Kurum' })).toBeNull();
    expect(screen.queryByRole('tabpanel')).toBeNull();
  });
});

describe('kurum adı kayıt modunda (D5 Vadeler.tsx:45)', () => {
  it('kurum seçiliyken kayıt modu açık: başlıkta kurum rozeti yok; kapalıyken var', async () => {
    const kopru = sahteKopru({ 'vade.liste': () => vadeYaniti() });
    const { container, unmount } = ofisIle(createElement(Vadeler, { aktif: true }), { kopru, kurum: 'ark', kayitModu: true });
    await screen.findByText('Bu süzgeçte vade yok.');
    expect(container.querySelector('h2')?.textContent).toBe('Vadeler ');
    unmount();
    const acik = ofisIle(createElement(Vadeler, { aktif: true }), { kopru, kurum: 'ark', kayitModu: false });
    await screen.findByText('Bu süzgeçte vade yok.');
    expect(acik.container.querySelector('h2')?.textContent).toContain('ARK');
  });

  it('Finans başlığında da Meanval rozeti kayıt modunda gizlenir', async () => {
    const kopru = sahteKopru({ 'finans.yenile': () => { throw new Error('x'); } });
    const { container } = ofisIle(createElement(Finans, { aktif: true }), { kopru, kayitModu: true });
    await screen.findByRole('alert');
    expect(container.querySelector('h2')?.textContent).toBe('Finans ');
  });
});

describe('Finans olay döngüsü (D4 Finans.tsx:120)', () => {
  it('finance.updated yalnız yerel anlığı okur (elle:false); ağ yenilemesi yalnız Yenile düğmesiyle', async () => {
    const kopru = sahteKopru({ 'finans.yenile': () => { throw new Error('boş'); } });
    const { olaylar } = ofisIle(createElement(Finans, { aktif: true }), { kopru });
    // Yerel müşteri dökümü (`musteri.finansDokumu`) ayrıca okunur; burada yalnız finans.yenile sayılır.
    const yenilemeler = () => kopru.cagrilar.filter((c) => c.method === 'finans.yenile');
    await waitFor(() => expect(yenilemeler()).toHaveLength(1));
    olaylar.ekle(olay('finance.updated'));
    olaylar.ekle(olay('finance.updated'));
    await waitFor(() => expect(yenilemeler().length).toBeGreaterThanOrEqual(2));
    await new Promise((r) => setTimeout(r, 30));
    for (const c of yenilemeler()) expect(c).toEqual({ method: 'finans.yenile', params: { elle: false } });
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    await waitFor(() => expect(yenilemeler().at(-1)?.params).toEqual({ elle: true }));
  });
});

describe('kaçırılan hatırlatmada "Aldım" (D5 Kisisel.tsx:40)', () => {
  const liste = (eylemler: string[]) => ({
    hatirlatmalar: [{ id: 'h2', dilim: 'sabah', durum: 'kacirildi', zaman: 1, ad: 'Vitamin', revizyon: 4, eylemler }],
  });

  it('süresi geçmemiş satır için host\'a revizyonla "aldim" gider ve liste yenilenir', async () => {
    const kopru = sahteKopru({
      'hatirlatma.liste': () => liste(['aldim', 'atla']),
      'vade.liste': () => vadeYaniti(),
      'hatirlatma.yanitla': () => ({ sinif: 'saglik', id: 'h2', durum: 'alindi', revizyon: 5, uygulandi: true }),
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Aldım' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'hatirlatma.yanitla')?.params)
      .toEqual({ id: 'h2', revizyon: 4, eylem: 'aldim' }));
    await waitFor(() => expect(kopru.cagrilar.filter((c) => c.method === 'hatirlatma.liste').length).toBeGreaterThanOrEqual(2));
  });

  it('host "aldim"ı izin vermiyorsa (süre doldu) düğme çizilmez', async () => {
    const kopru = sahteKopru({ 'hatirlatma.liste': () => liste(['atla']), 'vade.liste': () => vadeYaniti() });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    await screen.findByText('Vitamin');
    expect(screen.queryByRole('button', { name: 'Aldım' })).toBeNull();
  });
});
