// @vitest-environment jsdom
// Öneri 7: sahnede planlama odasına tıklama. Saf oda seçimi + tuval dinleyicisi (three'siz sahte zemin).
import { layout, onerilenOfis } from '@ofis/yerlesim';
import type { Oda, Yerlesim } from '@ofis/yerlesim';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { kayitGirdisi } from '../../src/renderer/sahne/mantik/kayitGirdisi.js';
import { odaHedefi, PLANLAMA_ODA_ID, tiklamaMi, zemindekiOda, type OdaHedefi } from '../../src/renderer/sahne/mantik/odaSecimi.js';
import { odaTiklamaBagla, type OdaTiklamaKaynagi } from '../../src/renderer/sahne/odaTiklama.js';

const tohum = onerilenOfis();
const yerlesimi = (kayitModu: boolean): Yerlesim => {
  const g = kayitGirdisi(tohum, kayitModu);
  return layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler);
};
const normal = yerlesimi(false);
const merkez = (o: Oda) => ({ x: (o.sinir.x0 + o.sinir.x1) / 2, z: (o.sinir.z0 + o.sinir.z1) / 2 });
const planlama = normal.odalar.find((o) => o.id === PLANLAMA_ODA_ID);

describe('oda seçimi (saf)', () => {
  it('planlama odasının ortası planlamaya düşer ve Kişisel · Bugün hedefini verir', () => {
    expect(planlama?.kurumId).toBe('kisisel');
    const m = merkez(planlama!);
    expect(zemindekiOda(normal, m.x, m.z)?.id).toBe(PLANLAMA_ODA_ID);
    expect(odaHedefi(planlama!, false)).toBe('kisisel-bugun');
  });

  it('kayıt modunda hedef yok; kayıt yerleşiminde planlama odası hiç yoktur', () => {
    expect(odaHedefi(planlama!, true)).toBeNull();
    const kayit = yerlesimi(true);
    expect(kayit.odalar.some((o) => o.kurumId === 'kisisel')).toBe(false);
    const m = merkez(planlama!);
    const oda = zemindekiOda(kayit, m.x, m.z);
    expect(oda === null ? null : odaHedefi(oda, false)).toBeNull();
  });

  it('başka oda (kariyer, kurum odası) ve dışarısı hedef vermez', () => {
    for (const o of normal.odalar.filter((x) => x.id !== PLANLAMA_ODA_ID)) expect(odaHedefi(o, false)).toBeNull();
    expect(zemindekiOda(normal, 10_000, 10_000)).toBeNull();
  });

  it('tıklama eşiği: 5 px içi tıklama, ötesi kamera sürüklemesi', () => {
    expect(tiklamaMi({ x: 10, y: 10 }, { x: 13, y: 14 })).toBe(true);
    expect(tiklamaMi({ x: 10, y: 10 }, { x: 16, y: 10 })).toBe(false);
  });
});

function kur(ek: Partial<OdaTiklamaKaynagi> = {}) {
  const el = document.createElement('canvas');
  document.body.append(el);
  const secilenler: OdaHedefi[] = [];
  const m = merkez(planlama!);
  let zemin: { x: number; z: number } | null = m;
  const sok = odaTiklamaBagla(el, {
    zemin: () => zemin, yerlesim: () => normal, kayitModu: () => false, etkin: () => true,
    secildi: (h) => secilenler.push(h), ...ek,
  });
  const ptr = (tur: string, x: number, y: number, buttons = 0) =>
    el.dispatchEvent(new PointerEvent(tur, { pointerId: 1, button: 0, buttons, clientX: x, clientY: y, bubbles: true }));
  const tikla = (dx = 0) => { ptr('pointerdown', 100, 100, 1); ptr('pointerup', 100 + dx, 100); };
  return { el, secilenler, tikla, ptr, sok, zeminAyarla: (z: typeof zemin) => { zemin = z; } };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('tuval dinleyicisi', () => {
  it('planlama odasına tıklama hedefi bir kez bildirir; söküm sonrası dinlemez', () => {
    const t = kur();
    t.tikla();
    expect(t.secilenler).toEqual(['kisisel-bugun']);
    t.sok();
    t.tikla();
    expect(t.secilenler).toHaveLength(1);
  });

  it('kamera sürüklemesi (eşik ötesi kayma) ve başka oda tıklaması panel açmaz', () => {
    const t = kur();
    t.tikla(40);
    const kariyer = normal.odalar.find((o) => o.id === 'kariyer')!;
    t.zeminAyarla(merkez(kariyer));
    t.tikla();
    t.zeminAyarla(null);
    t.tikla();
    expect(t.secilenler).toEqual([]);
  });

  it('kayıt modu ya da sinema (etkin değil) tıklamayı yok sayar', () => {
    const k = kur({ kayitModu: () => true });
    k.tikla();
    const s = kur({ etkin: () => false });
    s.tikla();
    expect([...k.secilenler, ...s.secilenler]).toEqual([]);
  });

  it('sürükle-bırak karakteri yakalama evresinde tutarsa tıklama sayılmaz', () => {
    const t = kur();
    const tut = (e: Event) => e.stopImmediatePropagation();
    t.el.addEventListener('pointerdown', tut, { capture: true });
    t.el.addEventListener('pointerup', tut, { capture: true });
    t.tikla();
    expect(t.secilenler).toEqual([]);
  });

  it('oda üstünde el imleci; dışarı çıkınca ve sürüklemede imleç bırakılır', () => {
    const t = kur();
    t.ptr('pointermove', 100, 100);
    expect(t.el.style.cursor).toBe('pointer');
    t.zeminAyarla(null);
    t.ptr('pointermove', 300, 300);
    expect(t.el.style.cursor).toBe('');
    t.el.style.cursor = 'grabbing';
    t.zeminAyarla(merkez(planlama!));
    t.ptr('pointermove', 100, 100);
    expect(t.el.style.cursor).toBe('grabbing');
  });

  it('pointercancel basışı düşürür', () => {
    const secildi = vi.fn();
    const t = kur({ secildi });
    t.ptr('pointerdown', 100, 100, 1);
    t.ptr('pointercancel', 100, 100);
    t.ptr('pointerup', 100, 100);
    expect(secildi).not.toHaveBeenCalled();
  });
});
