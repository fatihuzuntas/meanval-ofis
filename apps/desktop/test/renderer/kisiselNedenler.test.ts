// @vitest-environment jsdom
// P2-5 + P3: Bugün kendi yapılacaklarını gösterir, "İlaç hatırlatmaları" başlığı; ilaç kapalıyken form gizli;
// kasa kilitliyken neden + çözüm (yanlış "ofis.yaml'da etkin yap" önerisi yok); finans raporu yükleniyorda takılmaz.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { ofisIle, SahteHata, sahteKopru } from './yardimci.js';
import { sekmeyeGit } from './sekmeGit.js';

// İlaç askıda (ILAC_ACIK=false); ilaç arayüzünü deneyen testler anahtarı açar.
const anahtar = vi.hoisted(() => ({ ilac: true }));
vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => false, ilacAcik: () => anahtar.ilac }));

// 23 Kasım 2026, 09:00 İstanbul.
const SIMDI = Date.UTC(2026, 10, 23, 6, 0);
const toplam = () => ({ TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 });
const vade = () => ({ isGunu: '2026-11-23', durum: 'guncel', eskiVeriEtiketi: null, kalemler: [],
  toplamlar: { tahsil: toplam(), yenile: toplam(), ode: toplam() }, ipuclari: [] });
const metin = (deger: string) => ({ sinif: 'ozel' as const, deger });
const oge = (id: string, baslik: string, ek: Record<string, unknown> = {}) => ({
  id, kaynak: 'yerel', tur: 'yapilacak', sinif: 'ozel', durum: 'acik', revizyon: 1, vade: '2026-11-23', vadeSaati: null,
  atandi: false, atanabilir: true, baslik: metin(baslik), govde: metin(''), ...ek,
});
const kilitli = () => { throw new SahteHata('kasa_kilitli', 'Kişisel kasa kilitli'); };
const KASA = /Kişisel kasa kilitli.*yeniden başlat/;

beforeEach(() => {
  anahtar.ilac = true;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(SIMDI);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Kişisel · Bugün nedenleri', () => {
  it('Bugün kendi bugünkü ve geciken yapılacaklarını gösterir; yarınki, not ve harici öğe girmez', async () => {
    const kopru = sahteKopru({
      'hatirlatma.liste': () => ({ hatirlatmalar: [] }), 'vade.liste': vade, 'takvim.liste': kilitli,
      'not.liste': () => ({ ogeler: [
        oge('a', 'BUGUN-ISI'), oge('b', 'GECIKEN-IS', { vade: '2026-11-20' }), oge('c', 'YARIN-IS', { vade: '2026-11-24' }),
        oge('d', 'NOT-OGESI', { tur: 'not' }), oge('e', 'HARICI-IS', { kaynak: 'harici' }), oge('f', 'VADESIZ', { vade: null }),
      ] }),
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    const bolum = await screen.findByRole('region', { name: 'Bugünkü yapılacaklar' });
    await waitFor(() => expect(bolum.textContent).toContain('BUGUN-ISI'));
    expect(bolum.textContent).toContain('GECIKEN-IS');
    expect(bolum.textContent).toContain('Gecikti');
    for (const yok of ['YARIN-IS', 'NOT-OGESI', 'HARICI-IS', 'VADESIZ']) expect(bolum.textContent).not.toContain(yok);
    expect(kopru.cagrilar.find((c) => c.method === 'not.liste')?.params).toEqual({ durum: 'acik' });
    expect(screen.getByRole('heading', { name: 'İlaç hatırlatmaları' })).toBeTruthy();
    // Takvim kasası kilitli: neden + çözüm, "ofis.yaml'da etkin" önerisi yok.
    expect(screen.getByText(KASA)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/ofis\.yaml'da Kişisel > Takvim/);
  });

  it('ilaç modülü kapalıyken ilaçla ilgili hiçbir şey çizilmez; ham kod yok', async () => {
    const kopru = sahteKopru({
      'hatirlatma.liste': () => { throw new SahteHata('ilac_kapali', 'İlaç hatırlatması kapalı'); },
      'vade.liste': vade, 'takvim.liste': kilitli, 'not.liste': () => ({ ogeler: [] }),
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    expect(await screen.findByRole('heading', { name: 'Bugün' })).toBeTruthy();
    await screen.findByRole('region', { name: 'Bugünkü yapılacaklar' });
    expect(document.body.textContent).not.toMatch(/İlaç|ilaç/);
    expect(screen.queryByRole('region', { name: 'İlaç hatırlatması etkinleştirme' })).toBeNull();
    expect(screen.queryByRole('form', { name: /İlaç planı/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'İlaç planı' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.body.textContent).not.toContain('ilac_kapali');
  });

  it('varsayılan (ILAC_ACIK=false): host ilaç açık dese de Kişisel hiçbir yerde ilaç göstermez, liste istenmez', async () => {
    anahtar.ilac = false;
    const kopru = sahteKopru({
      'hatirlatma.liste': () => ({ hatirlatmalar: [] }), 'vade.liste': vade, 'takvim.liste': kilitli, 'not.liste': () => ({ ogeler: [] }),
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    await screen.findByRole('region', { name: 'Bugünkü yapılacaklar' });
    expect(document.body.textContent).not.toMatch(/[İi]laç/i);
    expect(kopru.cagrilar.some((c) => c.method.startsWith('hatirlatma.'))).toBe(false);
  });

  it('Notlar: kasa kilitliyken neden + çözüm, modülü açma önerisi yok', async () => {
    const kopru = sahteKopru({
      'hatirlatma.liste': kilitli, 'vade.liste': vade, 'takvim.liste': kilitli, 'not.liste': kilitli,
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    fireEvent.click(screen.getByRole('tab', { name: 'Notlar' }));
    expect(await screen.findByText(KASA)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/ofis\.yaml'da Kişisel > Notlar/);
  });

  it('Finans: kasa kilitliyken neden + çözüm; rapor "yükleniyor"da takılmaz', async () => {
    const kopru = sahteKopru({
      'hatirlatma.liste': kilitli, 'vade.liste': vade, 'takvim.liste': kilitli,
      'kfinans.liste': kilitli, 'kfinans.toplam': kilitli, 'kfinans.rapor': kilitli,
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    sekmeyeGit('Finans');
    expect(await screen.findByText(KASA)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Rapor yükleniyor…')).toBeNull());
    expect(screen.getByText(/Rapor alınamadı/)).toBeTruthy();
  });

  it('Finans: modül kapalıyken açma yolu gösterilir', async () => {
    const kapali = () => { throw new SahteHata('finans_kapali', 'Kişisel finans kapalı'); };
    const kopru = sahteKopru({
      'hatirlatma.liste': kilitli, 'vade.liste': vade, 'takvim.liste': kilitli,
      'kfinans.liste': kapali, 'kfinans.toplam': kapali, 'kfinans.rapor': kapali,
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    sekmeyeGit('Finans');
    expect(await screen.findByText(/Kişisel finans kapalı\. Açmak için: ofis\.yaml'da Kişisel > Finans > etkin/)).toBeTruthy();
  });
});
