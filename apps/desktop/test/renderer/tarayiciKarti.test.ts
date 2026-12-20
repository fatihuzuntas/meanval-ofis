// @vitest-environment jsdom
// Tarayıcı kartı: olay daraltma, eylem etiketi, kart satırı, ekran görüntüsü bileşeni.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createElement, useState } from 'react';
import type { KayitliOlay } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KosuBilgiKarti } from '../../src/renderer/sekmeler/gorev/KosuBilgiKarti.js';
import { TarayiciGoruntusu } from '../../src/renderer/sekmeler/gorev/TarayiciGoruntusu.js';
import { bilgiUygula, bosBilgiler, tarayiciEylemEtiketi } from '../../src/renderer/sekmeler/gorev/kosuBilgisi.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const AD = 'mcp__claude-in-chrome__';
const o = (id: number, ek: Record<string, unknown>): KayitliOlay =>
  ({ id, ts: 1000 + id, type: 'tool_use', gorevId: 'g1', runId: 'r1', calisanId: 'c1', ...ek }) as unknown as KayitliOlay;

describe('bilgiUygula tarayıcı', () => {
  it('iki start olayı eylemSayisi 2 ve son adres', () => {
    const b = bosBilgiler();
    bilgiUygula(b, o(1, { ad: `${AD}navigate`, ozet: 'navigate · https://a.example/x', phase: 'start' }));
    bilgiUygula(b, o(2, { ad: `${AD}navigate`, ozet: 'navigate · https://b.example/y', phase: 'start' }));
    bilgiUygula(b, o(3, { ad: `${AD}navigate`, ozet: 'navigate · https://b.example/y', phase: 'end', ok: true }));
    expect(b.tarayici).toEqual({ eylemSayisi: 2, sonEylem: 'navigate', sonAdres: 'https://b.example/y', reddedilen: 0 });
  });

  it('boş ad/ozet (hassas) ve tarayıcı dışı araç etkisiz', () => {
    const b = bosBilgiler();
    bilgiUygula(b, o(1, { ad: '', ozet: '', phase: 'start' }));
    bilgiUygula(b, o(2, { phase: 'start' }));
    bilgiUygula(b, o(3, { ad: 'Bash', ozet: 'ls', phase: 'start' }));
    expect(b.tarayici).toBeNull();
  });

  it('reddedilen sayılır', () => {
    const b = bosBilgiler();
    bilgiUygula(b, o(1, { ad: `${AD}computer`, ozet: 'computer left_click', phase: 'start' }));
    bilgiUygula(b, o(2, { ad: `${AD}computer`, ozet: 'computer left_click', phase: 'end', reddedildi: true }));
    expect(b.tarayici?.reddedilen).toBe(1);
    expect(b.tarayici?.sonAdres).toBeNull();
  });
});

describe('tarayiciEylemEtiketi', () => {
  it.each([
    ['navigate', 'Sayfaya gidiyor'], ['get_page_text', 'Sayfayı okuyor'], ['read_page', 'Sayfayı okuyor'], ['find', 'Sayfayı okuyor'],
    ['computer left_click', 'Tıklıyor'], ['computer type', 'Yazıyor'], ['computer key', 'Yazıyor'],
    ['computer screenshot', 'Ekran görüntüsü alıyor'], ['form_input', 'Form dolduruyor'], ['file_upload', 'Dosya yüklüyor'],
    ['tabs_create_mcp', 'Sekme yönetiyor'], ['select_browser', 'Tarayıcı seçiyor'], ['list_connected_browsers', 'Tarayıcı seçiyor'],
    ['baska_arac', 'Tarayıcı eylemi'],
  ])('%s → %s', (girdi, beklenen) => {
    expect(tarayiciEylemEtiketi(girdi)).toBe(beklenen);
  });
});

describe('KosuBilgiKarti tarayıcı satırı', () => {
  it('doluyken rozet ve düz metin adres; bağlantı değil', () => {
    const b = bosBilgiler();
    bilgiUygula(b, o(1, { ad: `${AD}navigate`, ozet: 'navigate · https://a.example/x', phase: 'start' }));
    const { container } = ofisIle(createElement(KosuBilgiKarti, { b, gorevId: 'g1' }), { kopru: sahteKopru({}), kayitModu: true });
    expect(screen.getByText('Tarayıcıda')).toBeTruthy();
    expect(screen.getByText('https://a.example/x').getAttribute('title')).toBe('https://a.example/x');
    expect(container.querySelector('a')).toBeNull();
  });

  it('null iken satır yok', () => {
    const { container } = ofisIle(createElement(KosuBilgiKarti, { b: bosBilgiler(), gorevId: 'g1' }), { kopru: sahteKopru({}) });
    expect(screen.queryByText('Tarayıcıda')).toBeNull();
    expect(container.innerHTML).toBe('');
  });
});

describe('TarayiciGoruntusu', () => {
  it('kayıt modunda çağrı yapılmaz', async () => {
    const kopru = sahteKopru({ 'gorev.tarayiciGoruntu': () => ({ goruntu: null }) });
    const { container } = ofisIle(createElement(TarayiciGoruntusu, { gorevId: 'g1', tetik: 1 }), { kopru, kayitModu: true });
    await new Promise((r) => setTimeout(r, 1700));
    expect(kopru.cagrilar.some((c) => c.method === 'gorev.tarayiciGoruntu')).toBe(false);
    expect(container.querySelector('img')).toBeNull();
  });

  it('goruntu null ise img yok', async () => {
    const kopru = sahteKopru({ 'gorev.tarayiciGoruntu': () => ({ goruntu: null }) });
    const { container } = ofisIle(createElement(TarayiciGoruntusu, { gorevId: 'g1', tetik: 1 }), { kopru });
    await new Promise((r) => setTimeout(r, 1700));
    expect(kopru.cagrilar.some((c) => c.method === 'gorev.tarayiciGoruntu')).toBe(true);
    expect(container.querySelector('img')).toBeNull();
  });

  it('sonraki yanıt boşsa (görev özel oldu) eski görüntü kalkar', async () => {
    const olustur = vi.fn(() => 'blob:goruntu');
    const birak = vi.fn();
    Object.assign(URL, { createObjectURL: olustur, revokeObjectURL: birak });
    let cagri = 0;
    const kopru = sahteKopru({ 'gorev.tarayiciGoruntu': () => {
      cagri += 1;
      return { goruntu: cagri === 1 ? { runId: 'r1', mime: 'image/png', b64: 'iVBORw0KGgo=', ts: 1 } : null };
    } });
    function Kap() {
      const [tetik, setTetik] = useState(1);
      return createElement('div', null,
        createElement('button', { type: 'button', onClick: () => setTetik((x) => x + 1) }, 'yenile'),
        createElement(TarayiciGoruntusu, { gorevId: 'g1', tetik }));
    }
    const { container } = ofisIle(createElement(Kap), { kopru });
    await act(() => new Promise((r) => setTimeout(r, 1700)));
    expect(container.querySelector('img')).not.toBeNull();
    fireEvent.click(screen.getByText('yenile'));
    await act(() => new Promise((r) => setTimeout(r, 1700)));
    expect(container.querySelector('img')).toBeNull();
    expect(birak).toHaveBeenCalledWith('blob:goruntu');
  }, 10_000);
});
