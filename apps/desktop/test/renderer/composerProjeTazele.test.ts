// @vitest-environment jsdom
// Canlı tur 5 bulgu 2: görev kutusunun proje listesi açılışta bir kez çekilip bayat kalıyordu. Yapılandırma
// onayı/değişimi, İş Kabul teslimi ve kayıt modu dönüşü `proje.pano`'yu yeniden çektirir.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { OfisBaglamiNesnesi, type OfisBaglami } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { kurumListesi, TUMU } from '../../src/renderer/ortak/kurumlar.js';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const proje = (id: string) => ({
  id, ad: id, kurumId: 'meanval', durum: 'aktif', yerel: true, repo: null, hassas: false, geciciBitis: null, gitYok: false, sonCommit: null,
});
const editor = { id: 'editor', takmaAd: 'editor', saglayici: 'claude', hesapId: 'cl', tur: 'rol' };

function kopruKur() {
  let projeler: unknown[] = [];
  const kopru = sahteKopru({
    'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: 1 }),
    'proje.pano': () => ({ gizli: false, projeler, kurumlar: [], ipuclari: [] }),
    'calisan.liste': () => ({ calisanlar: [editor], hesaplar: [] }),
  });
  return { kopru, projelerAyarla: (p: unknown[]) => { projeler = p; } };
}

/** Proje seçicisi yalnız çalışan/yetenek seçiliyken görünür. */
async function calisanSec(): Promise<void> {
  const kime = await screen.findByRole('combobox', { name: /Kime/ });
  await screen.findByRole('option', { name: 'editor' });
  fireEvent.change(kime, { target: { value: 'calisan:editor' } });
}

const panoCagrisi = (k: { cagrilar: { method: string }[] }) => k.cagrilar.filter((c) => c.method === 'proje.pano').length;

describe('Composer proje listesi tazelenir (canlı 5 bulgu 2)', () => {
  it.each(['config.degisti', 'config.onayBekliyor', 'intake.teslim'])('%s gelince proje.pano yeniden çekilir', async (tur) => {
    const { kopru, projelerAyarla } = kopruKur();
    const { olaylar } = ofisIle(createElement(Composer, { istek: null }), { kopru });
    await waitFor(() => expect(panoCagrisi(kopru)).toBe(1));
    await calisanSec();
    expect(screen.queryByRole('option', { name: 'kanarya' })).toBeNull();
    projelerAyarla([proje('kanarya')]);
    act(() => olaylar.ekle(olay(tur, { projeId: 'kanarya', calisanId: 'is-kabul', hedefCalisanId: 'kanarya', bekliyor: false })));
    expect(await screen.findByRole('option', { name: 'kanarya' })).toBeTruthy();
  });

  it('ilgisiz olay proje.pano çağırmaz', async () => {
    const { kopru } = kopruKur();
    const { olaylar } = ofisIle(createElement(Composer, { istek: null }), { kopru });
    await waitFor(() => expect(panoCagrisi(kopru)).toBe(1));
    act(() => olaylar.ekle(olay('gorev.olustu', { gorevId: 'g1' })));
    await new Promise((r) => setTimeout(r, 20));
    expect(panoCagrisi(kopru)).toBe(1);
  });

  it('kayıt modundan dönünce proje.pano yeniden çekilir, kayıt modunda çağrılmaz', async () => {
    const { kopru, projelerAyarla } = kopruKur();
    const istemci = new RpcIstemcisi(kopru);
    const olaylar = new OlayDeposu();
    const baglam = (kayitModu: boolean): OfisBaglami => ({
      istemci, olaylar, kayitModu, kurum: TUMU, kurumlar: kurumListesi(new Map()), secKurum: () => undefined, kurumBildir: () => undefined,
    });
    const agac = (k: boolean) => createElement(OfisBaglamiNesnesi.Provider, { value: baglam(k) }, createElement(Composer, { istek: null }));
    const r = render(agac(false));
    await waitFor(() => expect(panoCagrisi(kopru)).toBe(1));
    await calisanSec();
    r.rerender(agac(true));
    await new Promise((res) => setTimeout(res, 20));
    expect(panoCagrisi(kopru)).toBe(1);
    projelerAyarla([proje('kanarya')]);
    r.rerender(agac(false));
    expect(await screen.findByRole('option', { name: 'kanarya' })).toBeTruthy();
    expect(panoCagrisi(kopru)).toBe(2);
  });
});
