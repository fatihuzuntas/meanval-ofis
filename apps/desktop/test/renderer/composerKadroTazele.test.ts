// @vitest-environment jsdom
// Canlı tur 4 bulgu 2: yapılandırma onayından sonra host `config.degisti` yayınlar; görev formundaki "Kime"
// listesi sayfa yenilenmeden `calisan.liste` ile tazelenir.
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const editor = { id: 'editor', takmaAd: 'Editör', saglayici: 'claude', hesapId: 'cl', tur: 'rol' };

function kur() {
  let calisanlar: unknown[] = [];
  const kopru = sahteKopru({
    'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: 1 }),
    'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
    'calisan.liste': () => ({ calisanlar, hesaplar: [] }),
  });
  const r = ofisIle(createElement(Composer, { istek: null }), { kopru });
  return { ...r, kopru, kadroAyarla: (c: unknown[]) => { calisanlar = c; } };
}

const kadroCagrisi = (k: { cagrilar: { method: string }[] }) => k.cagrilar.filter((c) => c.method === 'calisan.liste').length;

describe('Composer Kime listesi yapılandırma değişince tazelenir (canlı 4 bulgu 2)', () => {
  it('config.degisti gelince calisan.liste yeniden çekilir ve yeni çalışan seçenek olur', async () => {
    const { kopru, olaylar, kadroAyarla } = kur();
    await waitFor(() => expect(kadroCagrisi(kopru)).toBe(1));
    expect(screen.queryByRole('option', { name: /editor/ })).toBeNull();
    kadroAyarla([editor]);
    act(() => olaylar.ekle(olay('config.degisti')));
    expect(await screen.findByRole('option', { name: /editor/ })).toBeTruthy();
  });

  it('onay kartı kapanınca (config.onayBekliyor) da tazelenir; ilgisiz olay çağrı yapmaz', async () => {
    const { kopru, olaylar, kadroAyarla } = kur();
    await waitFor(() => expect(kadroCagrisi(kopru)).toBe(1));
    act(() => olaylar.ekle(olay('gorev.olustu', { gorevId: 'g1' })));
    await new Promise((r) => setTimeout(r, 20));
    expect(kadroCagrisi(kopru)).toBe(1);
    kadroAyarla([editor]);
    act(() => olaylar.ekle(olay('config.onayBekliyor', { bekliyor: false })));
    expect(await screen.findByRole('option', { name: /editor/ })).toBeTruthy();
  });

  it('kayıt modunda olay gelse de calisan.liste çağrılmaz', async () => {
    const kopru = sahteKopru({
      'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: 1 }),
      'calisan.liste': () => ({ calisanlar: [editor], hesaplar: [] }),
    });
    const { olaylar } = ofisIle(createElement(Composer, { istek: null }), { kopru, kayitModu: true });
    act(() => olaylar.ekle(olay('config.degisti')));
    await new Promise((r) => setTimeout(r, 20));
    expect(kadroCagrisi(kopru)).toBe(0);
    expect(screen.queryByRole('option', { name: /editor/ })).toBeNull();
  });
});
