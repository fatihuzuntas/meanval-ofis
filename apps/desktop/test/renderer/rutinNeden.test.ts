// @vitest-environment jsdom
// P2-3: Rutinler ekranı kapalı rutinin nedenini ve haftalık/aylık günü gösterir; yapılandırma değişince tazelenir.
import { act, cleanup, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Rutinler } from '../../src/renderer/sekmeler/Rutinler.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const temel = { calisanId: 'editor', saat: '10:00', telafi: 'sor', sonraki: null, bekleyenZaman: null } as const;

describe('Rutinler kapalı nedeni ve gün', () => {
  it('kapalı nedeni ve gün insan dilinde; ham kod görünmez', async () => {
    const kopru = sahteKopru({
      'rutin.liste': () => ({ rutinler: [
        { ...temel, rutinId: 'haftalik', her: 'hafta', gunu: 5, etkin: false, kapaliNedeni: 'ayarda_kapali' },
        { ...temel, rutinId: 'aylik', her: 'ay', gunu: 15, etkin: false, kapaliNedeni: 'proje_secimi' },
      ] }),
    });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    expect(await screen.findByText(/Her hafta Cuma 10:00/)).toBeTruthy();
    expect(screen.getByText(/Her ayın 15\. günü 10:00/)).toBeTruthy();
    expect(screen.getByText(/ofis\.yaml'da açılmamış/)).toBeTruthy();
    expect(screen.getByText(/proje seçimi isteyen bir çalışana bağlı/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/ayarda_kapali|proje_secimi/);
  });

  it('yapılandırma değişince liste yeniden çekilir', async () => {
    let etkin = false;
    const kopru = sahteKopru({
      'rutin.liste': () => ({ rutinler: [{ ...temel, rutinId: 'gunluk', her: 'gun', etkin, ...(etkin ? {} : { kapaliNedeni: 'ayarda_kapali' }) }] }),
    });
    const { olaylar } = ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    expect(await screen.findByText(/gunluk · Kapalı/)).toBeTruthy();
    etkin = true;
    act(() => olaylar.ekle(olay('config.degisti')));
    expect(await screen.findByText(/gunluk · Etkin/)).toBeTruthy();
  });

  it('gün aralığı, hedef proje ve projeden atlama nedeni görünür', async () => {
    const kopru = sahteKopru({
      'rutin.liste': () => ({ rutinler: [
        { ...temel, rutinId: 'aralikli', her: 'gun', aralikGun: 3, projeId: 'site', etkin: true },
      ] }),
    });
    const { olaylar } = ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    expect(await screen.findByText(/Proje site · Her 3 günde bir 10:00/)).toBeTruthy();
    act(() => olaylar.ekle(olay('rutin.tetik', {
      rutinId: 'aralikli', calisanId: 'editor', zaman: 1_700_000_000_000, durum: 'atlandi', neden: 'proje_beklemede',
    })));
    expect(await screen.findByText(/Atlandı · Rutinin projesi beklemede/)).toBeTruthy();
  });

  it('kayıt modunda takma adlı proje listeyi bozmaz', async () => {
    const kopru = sahteKopru({
      'rutin.liste': () => ({ rutinler: [
        { ...temel, rutinId: 'Rutin 1', calisanId: 'Çalışan 1', her: 'gun', projeId: 'Proje 1', etkin: true },
      ] }),
    });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru, kayitModu: true });
    expect(await screen.findByText(/Proje Proje 1 · Her gün 10:00/)).toBeTruthy();
  });

  it('ölçüt dolu kartta görünür; eski ölçütsüz yanıt boş etiket üretmez', async () => {
    const kopru = sahteKopru({
      'rutin.liste': () => ({ rutinler: [
        { ...temel, rutinId: 'olcutlu', her: 'gun', etkin: true, kabulOlcutu: 'Her PR için karar yazılmış olmalı.' },
        { ...temel, rutinId: 'eski', her: 'gun', etkin: true },
      ] }),
    });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    expect(await screen.findByText(/Kabul ölçütü: Her PR için karar yazılmış olmalı\./)).toBeTruthy();
    expect(document.body.textContent?.match(/Kabul ölçütü/g)?.length).toBe(1);
  });

  it('son başlatılan iş kalıcı özet olarak görünür; sıfır çıktı "0 çıktı"; alansız eski host çizilir', async () => {
    const kopru = sahteKopru({
      'rutin.liste': () => ({ rutinler: [
        { ...temel, rutinId: 'isli', her: 'gun', etkin: true, sonIs: { zaman: 1_700_000_000_000, durum: 'bitti', ciktiSayisi: 0 } },
        { ...temel, rutinId: 'ciktili', her: 'gun', etkin: true, sonIs: { zaman: 1_700_000_000_000, durum: 'suruyor', ciktiSayisi: 3 } },
        { ...temel, rutinId: 'bos', her: 'gun', etkin: true },
      ] }),
    });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    expect(await screen.findByText(/Son başlatılan iş .* · Bitti · 0 çıktı/)).toBeTruthy();
    expect(screen.getByText(/Son başlatılan iş .* · Sürüyor · 3 çıktı/)).toBeTruthy();
    expect(document.body.textContent?.match(/Son başlatılan iş/g)?.length).toBe(2);
    expect(screen.getByText(/bos · Etkin/)).toBeTruthy();
  });

  it('açık kartta son iş, çıktı ve görev bitişi olaylarıyla tazelenir', async () => {
    let sonIs = { zaman: 1_700_000_000_000, durum: 'suruyor', ciktiSayisi: 0 };
    const kopru = sahteKopru({ 'rutin.liste': () => ({ rutinler: [{ ...temel, rutinId: 'isli', her: 'gun', etkin: true, sonIs }] }) });
    const { olaylar } = ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    expect(await screen.findByText(/Sürüyor · 0 çıktı/)).toBeTruthy();
    sonIs = { ...sonIs, ciktiSayisi: 2 };
    act(() => olaylar.ekle(olay('artifact.created')));
    expect(await screen.findByText(/Sürüyor · 2 çıktı/)).toBeTruthy();
    sonIs = { ...sonIs, durum: 'bitti', ciktiSayisi: 3 };
    act(() => olaylar.ekle(olay('gorev.bitti')));
    expect(await screen.findByText(/Bitti · 3 çıktı/)).toBeTruthy();
  });
});
