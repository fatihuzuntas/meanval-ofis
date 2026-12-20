// Ofis kedisi Kraker (30 Kas 2026): her yeri dolaşır, en çok patron süitinde takılır, hep Patron Odası'ndaki
// minderinde uyur; gece ve azaltılmış harekette uyur, durağanken kare istemez; patron odası yoksa çizilmez.
import { Group, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { layout, onerilenOfis } from '@ofis/yerlesim';
import type { Nokta, Yerlesim } from '@ofis/yerlesim';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { KEDI_ADI, KEDI_ID, KediCizici } from '../../src/renderer/sahne/kediCizici.js';
import { KEDI_RENK, kediKur, kediParcalari } from '../../src/renderer/sahne/kur/kedi.js';
import { adlarKur } from '../../src/renderer/sahne/mantik/adlar.js';
import { etiketPlani } from '../../src/renderer/sahne/mantik/etiket.js';
import { KediBeyni, PATRON_ORANI, durakSec, kediYerleri, tohumluRastgele } from '../../src/renderer/sahne/mantik/kedi.js';
import type { KediYerleri } from '../../src/renderer/sahne/mantik/kedi.js';

const OGLEN = 12;
const GECE = 23;

function yerlesim(kayitModu = false): Yerlesim {
  const g = onerilenOfis();
  return layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler, { kayitModu });
}
/** Patron odası olmayan yerleşim (demo/boş düzen benzeri). */
function patronsuz(): Yerlesim {
  const y = yerlesim();
  return { ...y, odalar: y.odalar.filter((o) => !o.patron) };
}
const patronOdasi = (y: Yerlesim) => {
  const o = y.odalar.find((r) => r.patron);
  if (!o) throw new Error('patron odası yok');
  return o;
};
const icinde = (y: Yerlesim, n: Nokta): boolean => {
  const s = patronOdasi(y).sinir;
  return n.x > s.x0 && n.x < s.x1 && n.z > s.z0 && n.z < s.z1;
};
const yerler = (y: Yerlesim): KediYerleri => {
  const l = kediYerleri(y);
  if (!l) throw new Error('kedi yerleri yok');
  return l;
};

/** Gündüz `adet` hedef boyunca kediyi koşturur; her yeni yürüyüşün hedefini kaydeder. */
function gezdir(y: Yerlesim, adet: number, tohum = 7) {
  const b = new KediBeyni(tohum);
  b.yerlesimAyarla(y, 0);
  const hedefler = [];
  let t = 0;
  let onceki = b.durum;
  let kare = 0;
  while (hedefler.length < adet) {
    t += 500;
    b.adim(t, OGLEN, false);
    if (b.aktif) kare++;
    if (b.durum === 'yuruyor' && onceki !== 'yuruyor' && b.durak) hedefler.push(b.durak);
    onceki = b.durum;
  }
  return { hedefler, kare, toplam: t / 500 };
}

describe('kedi mantığı', () => {
  it('hedeflerin çoğu patron süitinde (≈ PATRON_ORANI), kalanı ofise yayılır', () => {
    const l = yerler(yerlesim());
    const rnd = tohumluRastgele(3);
    let patron = 0;
    const N = 4000;
    for (let i = 0; i < N; i++) if (durakSec(l, rnd, null).patron) patron++;
    expect(patron / N).toBeGreaterThan(PATRON_ORANI - 0.04);
    expect(patron / N).toBeLessThan(PATRON_ORANI + 0.04);
  });

  it('uzun gezintide çoğunluk patron süitinde, ama birçok başka kanat ve bölge de ziyaret edilir', () => {
    const y = yerlesim();
    const oda = patronOdasi(y);
    const { hedefler } = gezdir(y, 300);
    const patron = hedefler.filter((h) => h.patron).length;
    expect(patron / hedefler.length).toBeGreaterThan(0.5);
    const kanatlar = new Set(hedefler.filter((h) => !h.patron)
      .map((h) => y.navGraph.dugumler.find((d) => d.id === h.dugum)?.kanatId ?? 'ortak'));
    kanatlar.delete(oda.kanatId);
    expect(kanatlar.size).toBeGreaterThanOrEqual(4);
  });

  it('minder hep Patron Odası içinde; birkaç gezintiden sonra uyumaya oraya döner', () => {
    for (const kayitModu of [false, true]) {
      const y = yerlesim(kayitModu);
      expect(icinde(y, yerler(y).yatak.nokta)).toBe(true);
    }
    const y = yerlesim();
    const yatak = yerler(y).yatak.nokta;
    const { hedefler } = gezdir(y, 60);
    expect(hedefler.filter((h) => h.nokta.x === yatak.x && h.nokta.z === yatak.z).length).toBeGreaterThanOrEqual(5);
  });

  it('uyku hep minderde; gece minderine yürür ve orada uyur', () => {
    const y = yerlesim();
    const b = new KediBeyni(11);
    b.yerlesimAyarla(y, 0);
    const l = b.yerler ?? yerler(y);
    let t = 0;
    // Gündüz minderden ayrılana dek.
    while (b.durak === l.yatak) b.adim((t += 1000), OGLEN, false);
    for (let i = 0; i < 200; i++) {
      b.adim((t += 500), OGLEN, false);
      if (b.durum === 'uyuyor') expect(b.durak).toBe(l.yatak);
    }
    for (let i = 0; i < 400; i++) b.adim((t += 500), GECE, false);
    expect(b.durum).toBe('uyuyor');
    expect(b.durak).toBe(l.yatak);
    // Gece boyunca (saatlerce) uyanmaz.
    for (let i = 0; i < 100; i++) expect(b.adim((t += 60_000), GECE, false)?.durum).toBe('uyuyor');
    expect(b.aktif).toBe(false);
  });

  it('azaltılmış harekette dolaşmaz: minderinde uyur, kare istemez', () => {
    const y = yerlesim();
    const b = new KediBeyni(5);
    b.yerlesimAyarla(y, 0);
    const l = b.yerler ?? yerler(y);
    for (let t = 0; t < 3_600_000; t += 5000) {
      const a = b.adim(t, OGLEN, true);
      expect(a?.durum).toBe('uyuyor');
      expect(a?.minderde).toBe(true);
      expect(b.aktif).toBe(false);
      expect(b.durak).toBe(l.yatak);
    }
  });

  it('kare yalnız yürürken istenir; dinlenme süreleri yürüyüşten çok uzun', () => {
    const y = yerlesim();
    const b = new KediBeyni(9);
    b.yerlesimAyarla(y, 0);
    let yuruyen = 0;
    let n = 0;
    for (let t = 0; t < 6 * 3_600_000; t += 500, n++) {
      const a = b.adim(t, OGLEN, false);
      expect(b.aktif).toBe(a?.durum === 'yuruyor');
      if (b.aktif) yuruyen++;
    }
    expect(yuruyen / n).toBeLessThan(0.3);
    expect(yuruyen).toBeGreaterThan(0);
  });

  it('yürüyüş yolu navGraph düğümlerinden geçer, oda içine yalnız kapı düğümünden girer', () => {
    const y = yerlesim();
    const l = yerler(y);
    const oda = patronOdasi(y);
    for (const d of [...l.patron, ...l.diger]) expect(y.navGraph.dugumler.some((n) => n.id === d.dugum)).toBe(true);
    for (const d of l.patron.filter((p) => icinde(y, p.nokta))) expect(d.dugum).toBe(oda.kapiDugumu);
  });

  it('patron odası yoksa atmaz, kedi yok', () => {
    const y = patronsuz();
    expect(kediYerleri(y)).toBeNull();
    const b = new KediBeyni();
    expect(() => b.yerlesimAyarla(y, 0)).not.toThrow();
    expect(b.adim(1000, OGLEN, false)).toBeNull();
    expect(b.aktif).toBe(false);
  });

  it('yolca aynı yerleşimde durum sürer; yol değişince minderine döner', () => {
    const y = yerlesim();
    const b = new KediBeyni(4);
    b.yerlesimAyarla(y, 0);
    let t = 0;
    while (!b.aktif) b.adim((t += 1000), OGLEN, false);
    const durak = b.durak;
    b.yerlesimAyarla({ ...y }, t);
    expect(b.aktif).toBe(true);
    expect(b.durak).toBe(durak);
    b.yerlesimAyarla(yerlesim(true), t);
    expect(b.aktif).toBe(false);
    expect(b.durum).toBe('uyuyor');
  });
});

describe('kedi görünümü ve çizici', () => {
  it('gri Scottish Fold: çizgisiz mavi-gri tüy, açık ağız/göğüs, bakır gözler; dört poz tek mesh', () => {
    expect(KEDI_RENK.tuy).toBe('#8a8f96');
    expect(KEDI_RENK.acik).toBe('#a9adb3');
    for (const poz of ['adimA', 'adimB', 'oturuyor', 'uyuyor'] as const) {
      const renkler = new Set(kediParcalari(poz).map((p) => p.renk));
      expect(renkler.has(KEDI_RENK.tuy)).toBe(true);
      expect(renkler.size).toBeLessThanOrEqual(Object.keys(KEDI_RENK).length);
    }
    const g = kediKur();
    let mesh = 0;
    g.grup.traverse((n) => { if (n instanceof Mesh) mesh++; });
    expect(mesh).toBe(2);
  });

  it('çizici: Kraker hapı, uykuda 💤, kayıt modunda genel ad; patron odası yoksa gizli; bırakınca kaptan çıkar', () => {
    const kok = new Group();
    const saat = new Date(2026, 10, 30, 12).getTime();
    let mono = 0;
    const noktalar = new Map<string, Vector3>();
    const c = new KediCizici(kok, () => saat, () => mono, 1);
    c.yerlestir(yerlesim(), false, false, noktalar);
    expect(c.ekler()[0]?.metin).toBe(`${KEDI_ADI} 💤`);
    expect(c.aktif).toBe(false);
    c.yerlestir(yerlesim(true), true, false, noktalar);
    expect(c.ekler()[0]?.metin.startsWith('Kedi')).toBe(true);
    mono += 1000;
    c.yerlestir(patronsuz(), false, false, noktalar);
    expect(c.ekler()).toHaveLength(0);
    expect(noktalar.has(KEDI_ID)).toBe(false);
    expect(kok.children.find((n) => n.name === 'kedi-kabi')?.visible).toBe(false);
    c.birak();
    expect(kok.children.some((n) => n.name === 'kedi-kabi')).toBe(false);
  });

  it('denetçi kediyi yalnız `kedi: true` ile kurar; ortam jestleri kapalıyken minderinde uyur, kare istemez', () => {
    const yok = new SahneDenetcisi({ kayitModu: false });
    expect(yok.ekler().some((e) => e.anahtar === 'kedi')).toBe(false);
    yok.birak();
    const d = new SahneDenetcisi({ kayitModu: false, kedi: true });
    for (let i = 0; i < 20; i++) d.adim(50);
    expect(d.ekler().some((e) => e.anahtar === 'kedi' && e.metin.includes(KEDI_ADI))).toBe(true);
    expect(d.adim(50)).toBe(false);
    d.birak();
    expect(d.kok.getObjectByName('kedi-kabi')).toBeUndefined();
  });

  it('hap canlı çapalı: her karede çapa kedinin üstünde, yürüyüş bitince tam üstünde kalır', () => {
    const kok = new Group();
    let mono = 0;
    const noktalar = new Map<string, Vector3>();
    const c = new KediCizici(kok, () => new Date(2026, 10, 30, 12).getTime(), () => mono, 2);
    const y = yerlesim();
    const kedi = (): Mesh => {
      const m = kok.getObjectByName('kedi');
      if (!(m instanceof Mesh)) throw new Error('kedi yok');
      return m;
    };
    let yurudu = false;
    for (let i = 0; i < 4000 && !(yurudu && !c.aktif); i++) {
      mono += 100;
      c.yerlestir(y, false, false, noktalar);
      yurudu ||= c.aktif;
      const n = noktalar.get(KEDI_ID);
      expect(n?.x).toBeCloseTo(kedi().position.x, 9);
      expect(n?.z).toBeCloseTo(kedi().position.z, 9);
    }
    expect(yurudu).toBe(true);
    const plan = etiketPlani({
      yerlesim: y, adlar: adlarKur(y, [], false), karakterler: [], ekler: c.ekler(),
      odakKurum: null, kameraHedef: { x: 0, z: 0 }, kameraMesafe: 20, kisaEtiket: false,
    });
    expect(plan.find((e) => e.anahtar === 'kedi')?.hedef).toEqual({ tur: 'karakter', id: KEDI_ID });
  });

  it('duvar saati geri atlasa da yürüyüş monoton saatle biter, sürekli kare istenmez', () => {
    const kok = new Group();
    let duvar = new Date(2026, 10, 30, 12).getTime();
    let mono = 0;
    const noktalar = new Map<string, Vector3>();
    const c = new KediCizici(kok, () => duvar, () => mono, 3);
    const y = yerlesim();
    for (let i = 0; i < 4000 && !c.aktif; i++) {
      mono += 500;
      c.yerlestir(y, false, false, noktalar);
    }
    expect(c.aktif).toBe(true);
    duvar -= 3_600_000;
    let kare = 0;
    while (c.aktif && kare < 1000) {
      mono += 100;
      c.yerlestir(y, false, false, noktalar);
      kare++;
    }
    // En uzun yol ~60 m / 2,2 m/s < 30 sn.
    expect(c.aktif).toBe(false);
    expect(kare).toBeLessThan(300);
  });

  it('kedi verilen (çizilen) yerleşimin geometrisinde durur: oda kayınca minder de kayar', () => {
    const y = yerlesim();
    const kay = (dx: number): Yerlesim => ({
      ...y,
      odalar: y.odalar.map((o) => (o.patron ? {
        ...o, sinir: { ...o.sinir, x0: o.sinir.x0 + dx, x1: o.sinir.x1 + dx }, masa: { ...o.masa, x0: o.masa.x0 + dx, x1: o.masa.x1 + dx },
      } : o)),
    });
    const noktalar = new Map<string, Vector3>();
    const c = new KediCizici(new Group(), () => new Date(2026, 10, 30, 12).getTime(), () => 0, 4);
    c.yerlestir(y, false, true, noktalar);
    const once = noktalar.get(KEDI_ID)?.x ?? Number.NaN;
    c.yerlestir(kay(0.5), false, true, noktalar);
    expect(noktalar.get(KEDI_ID)?.x).toBeCloseTo(once + 0.5, 9);
  });
});
