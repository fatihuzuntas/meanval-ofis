// @vitest-environment jsdom
// Canlı tur 4 bulgu 8: Kişisel sekmesi ham yapılandırma anahtarı ("kisisel.takvim.etkin") göstermez; kapalı
// modül notu insan dilinde ve nereden açılacağını söyler.
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { TakvimListeSonucu } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { BugunTakvim } from '../../src/renderer/sekmeler/Kisisel/BugunTakvim.js';
import { ofisIle, sahteKopru, SahteHata, type Isleyici } from './yardimci.js';

afterEach(cleanup);

// Noktalı yapılandırma yolu (a.b.c) ya da camelCase YAML alanı ekranda görünmez.
const HAM_ANAHTAR = /\b[a-z]+\.[a-z]+\.[a-zA-Z]+\b|googleIstemciId/;

const bos: Record<string, Isleyici> = {
  'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
  'vade.liste': () => ({
    isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler: [],
    toplamlar: Object.fromEntries(['tahsil', 'yenile', 'ode'].map((a) => [a, {
      TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 }])),
    ipuclari: [],
  }),
};

function bosTakvim(ek: Partial<TakvimListeSonucu> = {}): TakvimListeSonucu {
  return {
    kaynaklar: [], olaylar: [], gorevler: [], eski: false, sonYenileme: null, mac: null,
    google: { istemci: 'hazir', akis: 'yok', baglantilar: [] }, ...ek,
  };
}

async function bolumAc(isleyiciler: Record<string, Isleyici>, ad: string) {
  ofisIle(createElement(Kisisel, { aktif: true }), { kopru: sahteKopru({ ...bos, ...isleyiciler }) });
  fireEvent.click(await screen.findByRole('tab', { name: ad }));
}

const takvimKapali = () => { throw new SahteHata('takvim_kapali', 'Takvim kullanılamıyor'); };

describe('Kişisel sekmesinde ham anahtar yok (canlı 4 bulgu 8)', () => {
  it('Bugün takvim kartı: kapalı notu insan dilinde, nereden açılacağını söyler', () => {
    ofisIle(createElement(BugunTakvim, { veri: null, hata: 'Takvim kullanılamıyor', hataKodu: 'takvim_kapali', simdi: 0, takvimeGit: () => undefined }), { kopru: sahteKopru() });
    const not = within(screen.getByRole('region', { name: 'Bugünkü takvim' })).getByRole('status');
    expect(not.textContent).toMatch(/Takvim kapalı/);
    expect(not.textContent).toMatch(/Kişisel > Takvim/);
    expect(not.textContent).not.toMatch(HAM_ANAHTAR);
  });

  it('Bugün bölümü (Kişisel sekmesi) tamamında ham anahtar yok', async () => {
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru: sahteKopru({ ...bos, 'takvim.liste': takvimKapali }) });
    expect(await screen.findByText(/Takvim kapalı/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(HAM_ANAHTAR);
  });

  it('Takvim bölümü: kapalı notu ham anahtarsız', async () => {
    await bolumAc({ 'takvim.liste': takvimKapali }, 'Takvim');
    expect(await screen.findByText(/Takvim kapalı/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(HAM_ANAHTAR);
  });

  it('Takvim bölümü: Google istemci kimliği eksik notu ham anahtarsız', async () => {
    await bolumAc({ 'takvim.liste': () => bosTakvim({ google: { istemci: 'yok', akis: 'yok', baglantilar: [] } }) }, 'Takvim');
    expect(await screen.findByText(/Google istemci kimliği ayarlı değil/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(HAM_ANAHTAR);
  });

  it('Notlar bölümü: kapalı notu ham anahtarsız', async () => {
    await bolumAc({ 'not.liste': () => { throw new SahteHata('notlar_kapali', 'x'); } }, 'Notlar');
    expect(await screen.findByText(/Notlar kapalı/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(HAM_ANAHTAR);
  });
});
