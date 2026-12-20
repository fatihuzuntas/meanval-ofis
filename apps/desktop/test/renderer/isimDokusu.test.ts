// İsim tabelası dokusu (22 Kas 2026): gerçek `dokulariUret` kayıt modunda adı hiçbir tuvale yazmaz.
// Node'da `document` yok; tuvale yazılan metinleri toplayan sahte 2B bağlam kullanılır.
import { Texture } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dokulariUret, patronEtiketi } from '../../src/renderer/sahne/dom/doku.js';
import { PATRON_GENEL_ETIKET } from '../../src/renderer/sahne/mantik/patron.js';

const AD = 'Ada Örnek';

function sahteTuval(): string[] {
  const yazilar: string[] = [];
  const baglam = new Proxy({}, {
    get: (_h, ad) => (ad === 'fillText' ? (metin: string) => { yazilar.push(metin); } : () => undefined),
    set: () => true,
  });
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => baglam }) });
  return yazilar;
}

describe('isim tabelası dokusu', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('kayıt modunda isim dokusu yok ve ad hiçbir tuvale yazılmaz; ofis tabelası nötr', () => {
    const yazilar = sahteTuval();
    const d = dokulariUret(true, AD);
    expect(d.isim).toBeNull();
    expect(d.tabela).toBeInstanceOf(Texture);
    expect(yazilar.some((m) => m.includes(AD))).toBe(false);
    expect(yazilar).toContain('OFİS');
  });

  it('kayıt modu kapalıyken isim dokusu üretilir ve ad tek tuvale yazılır', () => {
    const yazilar = sahteTuval();
    const d = dokulariUret(false, AD);
    expect(d.isim).toBeInstanceOf(Texture);
    expect(yazilar.filter((m) => m.includes(AD))).toHaveLength(1);
  });

  it('sahip adı yoksa kayıt modu kapalıyken de isim dokusu üretilmez (tabela kurulmaz)', () => {
    const yazilar = sahteTuval();
    for (const ad of [undefined, null, '']) expect(dokulariUret(false, ad).isim).toBeNull();
    expect(yazilar.some((m) => m.includes(AD))).toBe(false);
  });

  it('patron hapı metni: kayıt modunda (ve varsayılanda) genel sözcük, ad yalnız kayıt modu kapalıyken', () => {
    expect(patronEtiketi()).toBe(PATRON_GENEL_ETIKET);
    expect(patronEtiketi(true)).toBe(PATRON_GENEL_ETIKET);
    expect(patronEtiketi(true, AD)).toBe(PATRON_GENEL_ETIKET);
    expect(patronEtiketi(false, AD)).toBe(AD);
    expect(patronEtiketi(false)).toBe(PATRON_GENEL_ETIKET);
    expect(patronEtiketi(false, null)).toBe(PATRON_GENEL_ETIKET);
  });
});
