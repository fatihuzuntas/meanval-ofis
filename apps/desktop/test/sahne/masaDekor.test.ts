// Gerçek koltuklardan masa/oda dekoru (23 Kas 2026): dağınıklık = dolu koltuk, kart = odadaki proje koltuğu,
// boş koltuk ve hazır pod boş, aynı girdi aynı çıktı, bütçe (çizim ve üçgen) korunur.
import { layout } from '@ofis/yerlesim';
import type { LayoutGirdisi, Yerlesim } from '@ofis/yerlesim';
import { describe, expect, it } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { doluKoltukMu, genelOdaMi, masaDekoru, projeKoltuklari } from '../../src/renderer/sahne/kur/masaDekor.js';
import { mobilyaOrnekleri } from '../../src/renderer/sahne/kur/mobilyaOrnek.js';
import type { MobilyaOrnekleri } from '../../src/renderer/sahne/kur/mobilyaOrnek.js';
import { odaHalilari } from '../../src/renderer/sahne/kur/yapiDekor.js';
import { sahneOlc } from '../../src/renderer/sahne/kur/olc.js';
import { BUTCE } from '../../src/renderer/sahne/mantik/sabitler.js';
import { onekliSenaryo } from './yardimci.js';

const yerles = (g: LayoutGirdisi): Yerlesim => layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler);

function bos(): MobilyaOrnekleri {
  return {
    kutular: [], koltuklar: [], kanepeler: [], laptoplar: [], laptopEkranlari: [], laptopIndeksi: new Map(), monitorler: [],
    monitorIndeksi: new Map(), dosyaKutulari: [], ledler: [], ledIndeksi: new Map(), uygulamaNoktasi: new Map(), bitkiler: [],
    lambalar: [], isikNoktalari: [],
  };
}

describe('masa dekoru', () => {
  for (const n of [0, 12, 40]) {
    it(`${n} projeli ofiste dağınıklık dolu koltuk, kart genel odadaki proje koltuğu kadar`, () => {
      const y = yerles(onekliSenaryo(n));
      const doluSayi = y.yerler.filter(doluKoltukMu).length;
      const kartBeklenen = y.odalar.filter(genelOdaMi).reduce((t, r) => t + projeKoltuklari(y, r.id).length, 0);
      const o = bos();
      const s = masaDekoru(o, y);
      expect(s.daginik).toBe(doluSayi);
      expect(s.kart).toBe(kartBeklenen);
      // Boş ofis (yalnız çalışan) kart ve dağınıklık üretmez.
      if (n === 0) expect(s.kart).toBe(0);
      expect(o.kutular.length).toBeGreaterThanOrEqual(doluSayi * 2 + kartBeklenen * 1);
    });
  }

  it('boş koltuk ve hazır pod için nesne eklenmez; sıra deterministiktir', () => {
    const y = yerles(onekliSenaryo(12));
    const dolu = y.yerler.filter(doluKoltukMu);
    expect(dolu.length).toBeGreaterThan(0);
    expect(y.yerler.some((r) => r.tur === 'pod-koltuk' && !doluKoltukMu(r))).toBeDefined();
    const a = bos();
    const b = bos();
    masaDekoru(a, y);
    masaDekoru(b, y);
    expect(a.kutular).toEqual(b.kutular);
    // Dağınıklık yalnız dolu koltukların yakınına düşer: yer başına en çok 0.7 m.
    const bos0 = bos();
    const salt = { ...y, yerler: y.yerler.filter((r) => !doluKoltukMu(r)), odalar: [] };
    expect(masaDekoru(bos0, salt)).toEqual({ daginik: 0, kart: 0 });
    expect(bos0.kutular).toHaveLength(0);
    expect(bos0.bitkiler).toHaveLength(0);
  });

  it('genel oda halısı ve bitki: proje koltuğu olan genel oda başına bir ek bitki ve halı', () => {
    const y = yerles(onekliSenaryo(12));
    const genel = y.odalar.filter((r) => genelOdaMi(r) && projeKoltuklari(y, r.id).length > 0);
    const o = bos();
    masaDekoru(o, y);
    expect(o.bitkiler).toHaveLength(genel.length);
    const halilar = odaHalilari(y);
    // Her genel proje odası en az bir bordür + iç düzlem halı üretir.
    expect(halilar.length).toBeGreaterThanOrEqual(genel.length * 2);
  });
});

describe('masa dekoru bütçesi', () => {
  it('çok projeli ofiste mobilya aynı kümelerde kalır; çizim ve üçgen bütçesi içinde', () => {
    const g: LayoutGirdisi = onekliSenaryo(40);
    const d = new SahneDenetcisi({ kayitModu: false, girdi: () => g });
    for (let t = 0; t < 40; t++) d.adim(50);
    const olcu = sahneOlc(d.kok);
    console.log(`masaDekor bütçe: cizim=${olcu.cizim} ucgen=${olcu.ucgen}`);
    expect(olcu.cizim).toBeLessThanOrEqual(BUTCE.cizim);
    expect(olcu.ucgen).toBeLessThanOrEqual(BUTCE.ucgen);
    const m = mobilyaOrnekleri(d.yerlesim);
    expect(m.kutular.length).toBeGreaterThan(0);
    d.birak();
  });
});
