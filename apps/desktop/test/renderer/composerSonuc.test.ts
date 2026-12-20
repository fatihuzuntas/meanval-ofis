// @vitest-environment jsdom
// Canlı tur bulgusu 10: GM'nin uygulanamayan sonuçları başarı (yeşil) değil hata stiliyle gösterilir.
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

function gonder(gm: unknown) {
  const kopru = sahteKopru({
    'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
    'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
    'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
    'gm.planla': () => gm,
  });
  ofisIle(createElement(Composer, { istek: null }), { kopru });
  fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'bir iş' } });
  fireEvent.click(screen.getByRole('button', { name: 'Görevi ver' }));
}

describe('Composer GM sonuç stili (canlı tur 10)', () => {
  it.each([
    [{ tur: 'kullanici', neden: 'gecersiz_plan', hatalar: ['Adım geçersiz.'], routerCagrisi: 1 }, /Plan uygulanamadı: Adım geçersiz\./],
    [{ tur: 'gm_kapali', neden: 'hesap_yok', routerCagrisi: 0 }, /Genel müdür kapalı: Genel müdür hesabı yok\./],
    [{ tur: 'desteklenmiyor', yetenek: 'resim_uret', gerekce: 'Sağlayıcı yok.', elleDevam: null, routerCagrisi: 0 }, /Desteklenmiyor: Sağlayıcı yok\./],
  ])('%o hata kutusunda gösterilir', async (gm, metin) => {
    gonder(gm);
    const p = await screen.findByText(metin);
    expect(p.className).toContain('hata');
    expect(p.className).not.toContain('basari');
    expect(p.getAttribute('role')).toBe('alert');
  });

  it('başarılı görev yine başarı stilinde', async () => {
    gonder({ tur: 'gorev', gorevId: 'g1', kaynak: 'yetenek', durum: 'suruyor', ozet: null, adimlar: [], routerCagrisi: 0 });
    const p = await screen.findByText('Görev verildi.');
    expect(p.className).toContain('basari');
  });
});
