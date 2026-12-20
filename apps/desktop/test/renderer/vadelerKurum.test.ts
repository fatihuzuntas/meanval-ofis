// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { OfisBaglamiNesnesi } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { kurumListesi, TUMU } from '../../src/renderer/ortak/kurumlar.js';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { sahteKopru } from './yardimci.js';

afterEach(cleanup);

it('17 · ARK seçilir seçilmez önceki Showcase uyarısı ve rozeti gizlenir', async () => {
  const sifir = { toplamKurus: 0, adet: 0 };
  const toplam = { TRY: sifir, USD: sifir, EUR: sifir, eksikTutarAdedi: 0 };
  const kopru = sahteKopru({
    'vade.liste': (p) => (p as { kurum?: string }).kurum === 'ark'
      ? new Promise(() => undefined)
      : {
        isGunu: '2026-11-22', durum: 'eski', eskiVeriEtiketi: 'finans verisi 2026-11-21 tarihli',
        kalemler: [], toplamlar: { tahsil: toplam, yenile: toplam, ode: toplam }, ipuclari: [],
      },
  });
  const ortak = {
    istemci: new RpcIstemcisi(kopru), olaylar: new OlayDeposu(), kayitModu: false, kurumlar: kurumListesi(new Map()),
    secKurum: () => undefined, kurumBildir: () => undefined,
  };
  const panel = (kurum: string) => createElement(
    OfisBaglamiNesnesi.Provider, { value: { ...ortak, kurum } }, createElement(Vadeler, { aktif: true }),
  );
  const { rerender } = render(panel(TUMU));
  expect(await screen.findByText(/finans verisi/)).toBeTruthy();
  // Şerit varken durum rozeti çizilmez (tekrar yok).
  expect(screen.queryByText('Eski veri')).toBeNull();

  rerender(panel('ark'));
  expect(kopru.cagrilar.at(-1)).toEqual({ method: 'vade.liste', params: { kurum: 'ark' } });
  expect(screen.queryAllByText(/finans verisi|Eski veri/)).toHaveLength(0);
});
