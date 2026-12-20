// @vitest-environment jsdom
// Canlı tur bulgu 8: etiket katmanı serbest bırakılan yuvanın metnini temizler (PLT-13: DOM'da 0 kanarya).
import { OrthographicCamera, Vector3 } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { EtiketKatmani } from '../../src/renderer/sahne/dom/etiketKatmani.js';
import type { Etiket } from '../../src/renderer/sahne/mantik/etiket.js';

function etiket(anahtar: string, ana: string, ikinci: string | null, rozet: string | null): Etiket {
  return { anahtar, tur: 'karakter', ana, ikinci, rozet, nokta: null, soluk: false, hedef: { tur: 'karakter', id: anahtar } };
}

describe('bulgu 8 · etiket katmanı serbest yuvayı temizler', () => {
  it('kayıt moduna geçişte eski kurum/proje/klasör adı DOM metninde kalmaz', () => {
    const kap = document.createElement('div');
    const k = new EtiketKatmani(kap, 4);
    k.planUygula([
      etiket('w:meanval', 'Meanval', null, null),
      etiket('w:ark', 'ARK', 'ARK · 2', 'ARK · 2'),
      etiket('ziyaretci-1', 'Ziyaretçi', 'ark-web', 'Codex'),
    ]);
    expect(kap.textContent).toContain('Meanval');
    // Kayıt modu planı: başka anahtarlar, daha az hap.
    k.planUygula([etiket('w:kurum-a', 'Kurum A', null, null)]);
    for (const gercek of ['Meanval', 'ARK', 'ark-web', 'Codex']) expect(kap.textContent).not.toContain(gercek);
    expect(kap.textContent).toContain('Kurum A');
    k.planUygula([]);
    expect(kap.textContent).toBe('');
    k.birak();
  });
});

describe('canlı 6 H · kenardaki hap panel kenarında kesilmez', () => {
  const onceki = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  afterEach(() => {
    if (onceki) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', onceki);
  });

  it('"Arşiv — boş" sağ/sol kenara taşarsa genişliği kadar içeri çekilir; ortadaki yerinde kalır', () => {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) { return this.classList.contains('sahne-hap') ? 120 : 0; },
    });
    const kap = document.createElement('div');
    const k = new EtiketKatmani(kap, 4);
    k.planUygula([etiket('sag', 'Arşiv — boş', null, null), etiket('sol', 'Yeni İş — boş', null, null), etiket('orta', 'Orta', null, null)]);
    const kamera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    const noktalar: Record<string, Vector3> = {
      sag: new Vector3(0.98, 0, -1), sol: new Vector3(-0.98, 0, -1), orta: new Vector3(0, 0, -1),
    };
    const yansit = () => k.yansit(kamera, 700, 400, (h) => noktalar[h.tur === 'karakter' ? h.id : '']);
    yansit();
    yansit();
    const x = (metin: string) => {
      const hap = [...kap.querySelectorAll<HTMLElement>('.sahne-hap')].find((h) => h.textContent === metin);
      return Number(/translate3d\((-?\d+)px/.exec(hap?.style.transform ?? '')?.[1]);
    };
    expect(x('Arşiv — boş') + 60).toBeLessThanOrEqual(700);
    expect(x('Yeni İş — boş') - 60).toBeGreaterThanOrEqual(0);
    expect(x('Orta')).toBe(350);
    k.birak();
  });
});
