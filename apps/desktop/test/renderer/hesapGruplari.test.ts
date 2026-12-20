import { describe, expect, it } from 'vitest';
import type { HesapSaglayicisi } from '../../src/renderer/ortak/SaglayiciLogosu.js';
import { hesaplariGrupla, kayitlarlaBirlestir, saglayiciSayilari, suzgecUygula } from '../../src/renderer/sekmeler/hesaplar/gruplar.js';

const h = (id: string, saglayici: HesapSaglayicisi) => ({ id, saglayici });
const KARISIK = [h('a1', 'agy'), h('c1', 'claude'), h('x1', 'codex'), h('c2', 'claude'), h('x2', 'codex')];

describe('hesaplariGrupla', () => {
  it('sağlayıcı sırası claude, codex, agy; grup içi giriş sırası korunur', () => {
    const g = hesaplariGrupla(KARISIK);
    expect(g.map((x) => x.saglayici)).toEqual(['claude', 'codex', 'agy']);
    expect(g[0]?.hesaplar.map((x) => x.id)).toEqual(['c1', 'c2']);
    expect(g[1]?.hesaplar.map((x) => x.id)).toEqual(['x1', 'x2']);
  });

  it('boş grup dönmez', () => {
    expect(hesaplariGrupla([h('a', 'agy')]).map((x) => x.saglayici)).toEqual(['agy']);
    expect(hesaplariGrupla([])).toEqual([]);
  });

  it('girdi dizisi değişmez', () => {
    const kopya = [...KARISIK];
    hesaplariGrupla(KARISIK);
    expect(KARISIK).toEqual(kopya);
  });
});

describe('saglayiciSayilari', () => {
  it('tumu toplam, eksik sağlayıcı 0', () => {
    expect(saglayiciSayilari(KARISIK)).toEqual({ tumu: 5, claude: 2, codex: 2, agy: 1 });
    expect(saglayiciSayilari([h('c', 'claude')])).toEqual({ tumu: 1, claude: 1, codex: 0, agy: 0 });
  });
});

describe('suzgecUygula', () => {
  const gruplar = hesaplariGrupla([h('c1', 'claude'), h('x1', 'codex')]);
  it('tumu tüm grupları verir', () => {
    expect(suzgecUygula(gruplar, 'tumu')).toHaveLength(2);
  });
  it('tek sağlayıcı yalnız o grubu verir', () => {
    const r = suzgecUygula(gruplar, 'codex');
    expect(r).toHaveLength(1);
    expect(r[0]?.saglayici).toBe('codex');
  });
  it('hesapsız sağlayıcı boş dizi', () => {
    expect(suzgecUygula(gruplar, 'agy')).toEqual([]);
  });
  it('girdi değişmez', () => {
    const n = gruplar.length;
    suzgecUygula(gruplar, 'claude');
    expect(gruplar).toHaveLength(n);
  });
});

describe('kayitlarlaBirlestir', () => {
  const kota = {
    hesapId: 'c1', saglayici: 'claude' as const, hesapEtiketi: null, saglik: 'hazir' as const, limitBitis: null,
    pencereler: [], source: 'yokla' as const, observedAt: 1, stale: false, confidence: 'verified' as const,
  };
  const kayit = (hesapId: string, saglayici: HesapSaglayicisi) => (
    { hesapId, saglayici, etiket: null, varsayilan: false, yonetilen: false, baglanti: null }
  );
  it('kota sırası korunur; kotası olmayan kayıt gözlemsiz kartla sona eklenir', () => {
    const b = kayitlarlaBirlestir([kota], [kayit('x1', 'codex'), kayit('c1', 'claude')]);
    expect(b.map((x) => x.hesapId)).toEqual(['c1', 'x1']);
    expect(b[0]).toBe(kota);
    expect(b[1]).toMatchObject({ saglayici: 'codex', saglik: 'bilinmiyor', source: 'yok', observedAt: null, pencereler: [] });
  });
  it('kota yoksa yalnız kayıtlardan kart çıkar', () => {
    expect(kayitlarlaBirlestir([], [kayit('a1', 'agy')]).map((x) => x.hesapId)).toEqual(['a1']);
  });
});
