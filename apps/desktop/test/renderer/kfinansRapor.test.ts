// @vitest-environment jsdom
// Öneri 2: Kişisel Finans yerel raporu ve hazır sorular; sağlayıcıya giden hiçbir çağrı yok.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import type { KfinansRapor } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { ayAdi, farkMetni, yerelYanit } from '../../src/renderer/sekmeler/Kisisel/kfinansRapor.js';
import { ofisIle, sahteKopru } from './yardimci.js';
import { sekmeyeGit } from './sekmeGit.js';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const KATEGORI_KANARYA = 'KATEGORI-KANARYA-7f1';
const zarf = (deger: unknown) => ({ sinif: 'finans', deger });
const SAGLAYICI_YOLU = /^kfinans\.(onizle|izinVer|sor|yanit)$/;

function rapor(ek: Partial<KfinansRapor> = {}): KfinansRapor {
  return {
    ay: '2026-11', oncekiAy: '2026-10', satirSayisi: 4,
    paraBirimleri: [
      { paraBirimi: 'TRY', gelir: 1_000_000, gider: 512_550, oncekiGelir: 1_000_000, oncekiGider: 11_000, kategoriler: [
        { kategori: 'Kira', yon: 'gider', tutarKurus: 500_000, adet: 1, oncekiKurus: 0 },
        { kategori: KATEGORI_KANARYA, yon: 'gider', tutarKurus: 12_550, adet: 2, oncekiKurus: 8_000 },
        { kategori: 'Ulaşım', yon: 'gider', tutarKurus: 0, adet: 0, oncekiKurus: 3_000 },
        { kategori: 'Maaş', yon: 'gelir', tutarKurus: 1_000_000, adet: 1, oncekiKurus: 1_000_000 },
      ] },
      { paraBirimi: 'USD', gelir: 0, gider: 2_000, oncekiGelir: 0, oncekiGider: 0, kategoriler: [
        { kategori: 'Yazılım', yon: 'gider', tutarKurus: 2_000, adet: 1, oncekiKurus: 0 },
      ] },
    ],
    ...ek,
  };
}

function kur(r: () => KfinansRapor = () => rapor()) {
  return sahteKopru({
    'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
    'vade.liste': () => ({ isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler: [],
      toplamlar: Object.fromEntries(['tahsil', 'yenile', 'ode'].map(a => [a, {
        TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 }])),
      ipuclari: [] }),
    'kfinans.liste': () => zarf([]),
    'kfinans.toplam': () => zarf([]),
    'kfinans.rapor': () => zarf(r()),
    'kfinans.kaydet': () => zarf({ id: '22222222-2222-4222-8222-222222222222' }),
  });
}

async function finansAc(kopru: ReturnType<typeof kur>) {
  ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
  sekmeyeGit('Finans');
  return screen.findByRole('region', { name: 'Yerel rapor' });
}

describe('Kişisel finans yerel raporu', () => {
  it('ay, para birimi ve kategori dökümünü tabloda gösterir; sağlayıcı yolu çağrılmaz', async () => {
    const kopru = kur();
    const kart = await finansAc(kopru);
    const tl = await within(kart).findByRole('region', { name: 'TRY · kategori dökümü' });
    expect(within(kart).getByRole('region', { name: 'USD · kategori dökümü' })).toBeTruthy();
    const kira = within(tl).getByRole('row', { name: /Kira/ });
    expect(kira.textContent).toContain('Gider');
    expect(kira.textContent).toContain('+');
    expect(within(tl).getByRole('columnheader', { name: 'Ekim 2026' })).toBeTruthy();
    expect(kart.textContent).toContain('hiçbir AI sağlayıcısına gönderilmez');
    await waitFor(() => expect(kopru.cagrilar.find(c => c.method === 'kfinans.rapor')?.params).toEqual({ ay: expect.stringMatching(/^\d{4}-\d{2}$/) }));
    expect(kopru.cagrilar.some(c => SAGLAYICI_YOLU.test(c.method))).toBe(false);
  });

  it('hazır sorular yerelde cevaplanır: ek host çağrısı yok', async () => {
    const kopru = kur();
    const kart = await finansAc(kopru);
    await within(kart).findByRole('region', { name: 'TRY · kategori dökümü' });
    const onceki = kopru.cagrilar.length;

    fireEvent.click(within(kart).getByRole('button', { name: 'Bu ay hangi kategoriye ne kadar?' }));
    const yanit = within(kart).getByRole('region', { name: 'Yerel yanıt' });
    expect(yanit.textContent).toContain('Kasım 2026 giderleri');
    expect(yanit.textContent).toMatch(/Kira ₺5\.000,00 \(1 hareket\)/);
    expect(yanit.textContent).toContain('USD: toplam gider');
    expect(yanit.textContent).not.toContain('Ulaşım');
    expect(within(kart).getByRole('button', { name: 'Bu ay hangi kategoriye ne kadar?' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(within(kart).getByRole('button', { name: 'Geçen aya göre fark' }));
    expect(yanit.textContent).toContain('Ekim 2026 ile karşılaştırma');
    expect(yanit.textContent).toMatch(/TRY gider: ₺5\.125,50 \(Ekim 2026: ₺110,00\) → \+₺5\.015,50/);
    expect(yanit.textContent).toContain('TRY gelir');
    expect(yanit.textContent).toContain('değişim yok');
    expect(yanit.textContent).toMatch(/Ulaşım −₺30,00/);
    expect(kopru.cagrilar.length).toBe(onceki);
  });

  it('hareket eklenince rapor yeniden yüklenir ve açık yanıt güncellenir', async () => {
    let gider = 512_550;
    const kopru = kur(() => rapor({ paraBirimleri: [{ ...rapor().paraBirimleri[0]!, gider }] }));
    const kart = await finansAc(kopru);
    await within(kart).findByRole('region', { name: 'TRY · kategori dökümü' });
    fireEvent.click(within(kart).getByRole('button', { name: 'Bu ay hangi kategoriye ne kadar?' }));
    expect(within(kart).getByRole('region', { name: 'Yerel yanıt' }).textContent).toMatch(/toplam gider ₺5\.125,50/);

    gider = 600_000;
    const form = screen.getByRole('region', { name: 'Hareket ekle' });
    fireEvent.change(within(form).getByLabelText('Tutar:'), { target: { value: '874,50' } });
    fireEvent.change(within(form).getByLabelText('Kategori:'), { target: { value: 'Kira' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(kopru.cagrilar.filter(c => c.method === 'kfinans.rapor')).toHaveLength(2));
    await waitFor(() => expect(within(kart).getByRole('region', { name: 'Yerel yanıt' }).textContent).toMatch(/toplam gider ₺6\.000,00/));
  });

  it('boş dönemde ipucu gösterir; kayıt modunda rapor istenmez ve kategori DOM\'a girmez', async () => {
    const bos = kur(() => rapor({ satirSayisi: 0, paraBirimleri: [] }));
    const kart = await finansAc(bos);
    expect(await within(kart).findByText('Kasım 2026 ve Ekim 2026 içinde hareket yok.')).toBeTruthy();
    cleanup();

    const kopru = kur();
    const { container } = ofisIle(createElement(Kisisel, { aktif: true }), { kopru, kayitModu: true });
    expect(screen.getByText('Kişisel sekmesi kilitli')).toBeTruthy();
    expect(kopru.cagrilar.some(c => c.method.startsWith('kfinans.'))).toBe(false);
    expect(container.textContent).not.toContain(KATEGORI_KANARYA);
  });
});

describe('kfinansRapor yardımcıları', () => {
  it('ay adı, işaretli fark ve boş yanıtlar', () => {
    expect(ayAdi('2026-01')).toBe('Ocak 2026');
    expect(farkMetni(0, 'TRY')).toBe('değişim yok');
    expect(farkMetni(-5000, 'USD')).toBe('−$50,00');
    const bos = rapor({ paraBirimleri: [] });
    expect(yerelYanit('kategori', bos)).toEqual(['Kasım 2026 içinde gider yok.']);
    expect(yerelYanit('fark', bos)).toEqual(['Kasım 2026 ve Ekim 2026 içinde hareket yok.']);
    const fark = yerelYanit('fark', rapor());
    expect(fark.find(s => s.startsWith('USD gider'))).toMatch(/→ \+/);
    expect(fark.find(s => s.startsWith('TRY en çok değişen'))).toMatch(/^TRY en çok değişen giderler: Kira \+/);
  });
});
