// Patron (22 Kas 2026): ofisin sahibi kendi Patron Odası'nda, isim tabelasının altındaki ana masada; tek birleşik mesh.
// Çalışan değildir (koşu/olay/durum yok). Hap metni kayıt modunda genel sözcük; ad yalnız dom/doku.ts'ten gelir.
import { Box3, Color, Mesh, PerspectiveCamera, SRGBColorSpace, Texture, Vector3 } from 'three';
import type { BufferGeometry, Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { komsulukKur, onerilenOfis, yolBul } from '@ofis/yerlesim';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { sahneOlc } from '../../src/renderer/sahne/kur/olc.js';
import { PATRON_RENK, patronBasMerkezi, patronParcalari } from '../../src/renderer/sahne/kur/patron.js';
import type { Dokular } from '../../src/renderer/sahne/kur/yapi.js';
import { etiketPlani } from '../../src/renderer/sahne/mantik/etiket.js';
import { ISIM_TABELASI_OLCU, isimTabelasiYeri } from '../../src/renderer/sahne/mantik/isimTabelasi.js';
import { PATRON_GENEL_ETIKET, patronYeri } from '../../src/renderer/sahne/mantik/patron.js';
import { BUTCE, KAMERA_FOV } from '../../src/renderer/sahne/mantik/sabitler.js';
import { genisFixture } from './yardimci.js';

const AD = 'Ada Örnek Uzunsoyadlı-Çiftsoyad';
/** dom/doku.ts `patronEtiketi` ile aynı sözleşme (gerçeği DOM'lu tsconfig'te: test/renderer/isimDokusu.test.ts). */
const patronEtiketi = (kayitModu: boolean): string => (kayitModu ? PATRON_GENEL_ETIKET : AD);
const dokular = (kayitModu: boolean): Dokular => ({
  parke: new Texture(), hali: new Texture(), gecici: new Texture(), tabela: new Texture(), isim: kayitModu ? null : new Texture(),
});
const patronlar = (kok: Object3D): Object3D[] => {
  const l: Object3D[] = [];
  kok.traverse((n) => { if (n.name === 'patron') l.push(n); });
  return l;
};
const kutu = (g: BufferGeometry): Box3 => {
  g.computeBoundingBox();
  return g.boundingBox ?? new Box3();
};
const parcalar = (ad: string) => patronParcalari().filter((p) => p.ad === ad);

describe('patron görünümü', () => {
  it('kel baş, sakal, bıyık, çerçeveli gözlük, ceket, açık mavi gömlek ve yaka parçaları var; saç ve şapka yok', () => {
    const adlar = new Set(patronParcalari().map((p) => p.ad));
    for (const ad of ['bas', 'sakal', 'biyik', 'goz', 'gozluk-cerceve', 'gozluk-sap', 'ceket', 'yaka', 'gomlek', 'gomlek-yaka']) {
      expect(adlar.has(ad), ad).toBe(true);
    }
    expect([...adlar].some((a) => a.includes('sac') || a.includes('sapka'))).toBe(false);
    // Lacivert ceket (koyu, mavi baskın), açık mavi gömlek, koyu kahve sakal.
    const hsl = (hex: string) => new Color(hex).getHSL({ h: 0, s: 0, l: 0 }, SRGBColorSpace);
    const c = hsl(PATRON_RENK.ceket);
    expect(c.h).toBeGreaterThan(0.55);
    expect(c.h).toBeLessThan(0.7);
    expect(c.l).toBeLessThan(0.35);
    const g = hsl(PATRON_RENK.gomlek);
    expect(g.l).toBeGreaterThan(0.65);
    expect(g.h).toBeGreaterThan(0.5);
    expect(g.h).toBeLessThan(0.7);
    for (const p of parcalar('ceket')) expect(p.renk).toBe(PATRON_RENK.ceket);
    for (const p of parcalar('gomlek')) expect(p.renk).toBe(PATRON_RENK.gomlek);
  });

  it('gözlük yalnız ince çerçeve: cam yok, gözler çerçevenin içinde ve önünde engel yok', () => {
    const cerceve = parcalar('gozluk-cerceve').map((p) => kutu(p.geo));
    for (const k of cerceve) {
      const s = k.getSize(new Vector3());
      expect(Math.min(s.x, s.y), 'çubuk ince').toBeLessThanOrEqual(0.02);
    }
    const gozler = parcalar('goz').map((p) => kutu(p.geo).getCenter(new Vector3()));
    expect(gozler).toHaveLength(2);
    for (const goz of gozler) {
      // Gözün önündeki (x, y) noktasını hiçbir çerçeve çubuğu örtmez; çerçeve gözün önünde.
      expect(cerceve.some((k) => goz.x > k.min.x && goz.x < k.max.x && goz.y > k.min.y && goz.y < k.max.y)).toBe(false);
      expect(cerceve.some((k) => k.min.z > goz.z && Math.abs(k.getCenter(new Vector3()).x - goz.x) < 0.06)).toBe(true);
    }
  });

  it('baş merkezi oturan karakterle aynı yükseklikte; sakal başın alt yarısında, bıyık ağız hizasında', () => {
    const bas = patronBasMerkezi();
    expect(bas.y).toBeGreaterThan(1.3);
    expect(bas.y).toBeLessThan(1.42);
    for (const p of parcalar('sakal')) expect(kutu(p.geo).max.y).toBeLessThan(bas.y + 0.02);
    const biyik = kutu(parcalar('biyik')[0]?.geo ?? new Mesh().geometry).getCenter(new Vector3());
    expect(biyik.y).toBeLessThan(bas.y);
    expect(biyik.z).toBeGreaterThan(0.1);
  });
});

describe('patron sahnede', () => {
  it('tam bir kez, Patron Odası\'nda isim tabelasının altında, kapıya (güneye) bakar; ad/userData taşımaz', () => {
    for (const kayitModu of [false, true]) {
      const d = new SahneDenetcisi({ kayitModu, dokular });
      const l = patronlar(d.kok);
      expect(l).toHaveLength(1);
      const m = l[0];
      expect(m).toBeInstanceOf(Mesh);
      if (!m) continue;
      expect(Object.keys(m.userData)).toHaveLength(0);
      const oda = d.yerlesim.odalar.find((o) => o.patron);
      if (!oda) throw new Error('Patron Odası yok');
      expect(oda.gm).toBe(false);
      expect(m.position.x).toBeGreaterThan(oda.sinir.x0);
      expect(m.position.x).toBeLessThan(oda.sinir.x1);
      expect(m.position.z).toBeGreaterThan(oda.sinir.z0);
      expect(m.position.z).toBeLessThan(oda.masa.z0);
      expect(m.rotation.y).toBe(0);
      const t = isimTabelasiYeri(d.yerlesim);
      if (!t) throw new Error('tabela yeri yok');
      expect(Math.abs(m.position.x - t.x)).toBeLessThan(0.3);
      expect(m.position.z - t.z).toBeLessThan(2);
      d.birak();
    }
  });

  it('GM odasında birden çok oturan olsa da isim tabelası Patron Odası\'nda, patron koltuğunun tam üstünde', () => {
    for (const ekSayi of [1, 2, 3]) {
      const g = onerilenOfis();
      const ekler = Array.from({ length: ekSayi }, (_, i) => ({ id: `asistan-${i}`, oda: 'yonetim', tur: 'rol' as const }));
      const d = new SahneDenetcisi({ kayitModu: false, dokular, girdi: () => ({ ...g, calisanlar: [...g.calisanlar, ...ekler] }) });
      const t = isimTabelasiYeri(d.yerlesim);
      const p = patronYeri(d.yerlesim);
      const oda = d.yerlesim.odalar.find((o) => o.patron);
      if (!t || !p || !oda) throw new Error('eksik');
      expect(p.odaId).toBe(oda.id);
      expect(Math.abs(t.x - p.x), `ek=${ekSayi}`).toBeLessThan(0.01);
      // Tabela odanın duvarından taşmaz.
      expect(t.x - ISIM_TABELASI_OLCU[0] / 2).toBeGreaterThan(oda.sinir.x0);
      expect(t.x + ISIM_TABELASI_OLCU[0] / 2).toBeLessThan(oda.sinir.x1);
      d.birak();
    }
  });

  it('GM ajanı kendi GM odasında, patron odasında değil; koltuğu navGraph ile ulaşılabilir', () => {
    const d = new SahneDenetcisi({ kayitModu: false, dokular });
    d.adim(16);
    const p = patronYeri(d.yerlesim);
    const gmYer = d.yerlesim.yerler.find((r) => r.sahip === 'genel-mudur');
    const bas = d.basNoktasi('genel-mudur');
    if (!p || !gmYer || !bas) throw new Error('eksik');
    const gmOdasi = d.yerlesim.odalar.find((o) => o.gm);
    expect(gmYer.bolge).toBe(gmOdasi?.id);
    expect(gmYer.bolge).not.toBe(p.odaId);
    // Patron odası oturansız; patron koltuğu yerleşimin yerlerinde yok.
    expect(d.yerlesim.yerler.some((r) => r.bolge === p.odaId && r.tur === 'koltuk')).toBe(false);
    expect(Math.hypot(bas.x - gmYer.x, bas.z - gmYer.z)).toBeLessThan(0.6);
    const k = komsulukKur(d.yerlesim.navGraph);
    for (const o of d.yerlesim.odalar) expect(yolBul(d.yerlesim.navGraph, gmYer.dugum, o.teslimDugumu, k), o.id).not.toBeNull();
    d.birak();
  });

  it('çalışan değil: karakter listesinde, etiket durumlarında ve özette yok; tek çizim çağrısı ekler', () => {
    const d = new SahneDenetcisi({ kayitModu: false, dokular });
    d.adim(16);
    expect(d.karakterDurumlari().some((k) => k.id.includes('patron'))).toBe(false);
    expect([...d.basNoktalari().keys()].some((id) => id.includes('patron'))).toBe(false);
    const o = sahneOlc(d.kok);
    expect(o.kirilim.get('patron')).toBe(1);
    expect(o.cizim).toBeLessThanOrEqual(BUTCE.cizim);
    expect(o.ucgen).toBeLessThanOrEqual(BUTCE.ucgen);
    d.birak();
  });

  it('geniş fixture: bütçe içinde, patron yine tek', () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: genisFixture });
    expect(patronlar(d.kok)).toHaveLength(1);
    const o = sahneOlc(d.kok);
    expect(o.cizim).toBeLessThanOrEqual(BUTCE.cizim);
    expect(o.ucgen).toBeLessThanOrEqual(BUTCE.ucgen);
    d.birak();
  });
});

describe('patron hapı', () => {
  const plan = (d: SahneDenetcisi) => {
    const a = d.yerlesim.sinirlar.ana;
    return etiketPlani({
      yerlesim: d.yerlesim, adlar: d.adlar, karakterler: d.karakterDurumlari(), ekler: d.ekler(), patron: d.patronEki(),
      odakKurum: null, kameraHedef: { x: (a.x0 + a.x1) / 2, z: (a.z0 + a.z1) / 2 }, kameraMesafe: 60, kisaEtiket: false,
    });
  };

  it('normal modda adla tek hap; omzunun yanında, baş üstünde değil; bütçe içinde', () => {
    const d = new SahneDenetcisi({ kayitModu: false, dokular, patronEtiketi });
    d.adim(16);
    const e = d.patronEki();
    expect(e?.metin).toContain(AD);
    const p = patronYeri(d.yerlesim);
    if (!e || !p) throw new Error('eksik');
    expect(Math.hypot(e.x - p.x, e.z - p.z)).toBeCloseTo(0.6, 3);
    expect(e.y).toBeLessThan(patronBasMerkezi().y);
    const l = plan(d);
    expect(l.filter((h) => h.ana.includes(AD))).toHaveLength(1);
    expect(l.length).toBeLessThanOrEqual(BUTCE.domEtiket);
    d.birak();
  });

  it('kayıt modunda genel sözcük; ad hiçbir hapta yok; canlı geçişte değişir', () => {
    const d = new SahneDenetcisi({ kayitModu: true, dokular, patronEtiketi });
    d.adim(16);
    expect(d.patronEki()?.metin).toBe(PATRON_GENEL_ETIKET);
    expect(JSON.stringify(plan(d))).not.toContain(AD);
    d.kayitModuAyarla(false);
    expect(d.patronEki()?.metin).toContain(AD);
    d.kayitModuAyarla(true);
    expect(d.patronEki()?.metin).toBe(PATRON_GENEL_ETIKET);
    d.birak();
  });

  it('yakın kamerada hap duvar tabelasının üstüne izdüşmez (800×456 px, hap ~90×19 px)', () => {
    const d = new SahneDenetcisi({ kayitModu: false, dokular, patronEtiketi });
    const e = d.patronEki();
    const t = isimTabelasiYeri(d.yerlesim);
    const p = patronYeri(d.yerlesim);
    if (!e || !t || !p) throw new Error('eksik');
    const [W, H] = [800, 456];
    const ekran = (c: PerspectiveCamera, x: number, y: number, z: number) => {
      const q = new Vector3(x, y, z).project(c);
      return { x: (q.x * 0.5 + 0.5) * W, y: (-q.y * 0.5 + 0.5) * H };
    };
    for (const m of [3, 4.5, 6.5, 10]) for (const az of [-30, -8, 12, 30]) for (const ku of [45, 65]) {
      const c = new PerspectiveCamera(KAMERA_FOV, W / H, 0.5, 800);
      const [a, k] = [(az * Math.PI) / 180, (ku * Math.PI) / 180];
      c.position.set(p.x + m * Math.sin(k) * Math.sin(a), 1.1 + m * Math.cos(k), p.z + m * Math.sin(k) * Math.cos(a));
      c.lookAt(p.x, 1.1, p.z);
      c.updateMatrixWorld();
      const [w, h] = ISIM_TABELASI_OLCU;
      const kose = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([i = 0, j = 0]) => ekran(c, t.x + (i * w) / 2, t.y + (j * h) / 2, t.z));
      const [xs, ys] = [kose.map((q) => q.x), kose.map((q) => q.y)];
      const n = ekran(c, e.x, e.y, e.z);
      // Hap çapanın üstünde ortalanır (translate(-50%, -100%)).
      const yatay = Math.min(n.x + 45, Math.max(...xs)) > Math.max(n.x - 45, Math.min(...xs));
      const dikey = Math.min(n.y, Math.max(...ys)) > Math.max(n.y - 19, Math.min(...ys));
      expect(yatay && dikey, `m=${m} az=${az} ku=${ku}`).toBe(false);
    }
    d.birak();
  });

  it('odak başka kurumdaysa kanat hapına iner; uzak kamerada ad kısalır', () => {
    const d = new SahneDenetcisi({ kayitModu: false, dokular, patronEtiketi });
    d.adim(16);
    const a = d.yerlesim.sinirlar.ana;
    const p = patronYeri(d.yerlesim);
    const gmKanat = d.yerlesim.kanatlar.find((k) => k.id === d.yerlesim.odalar.find((o) => o.id === p?.odaId)?.kanatId);
    // Patron süiti (kişisel kanat) dışındaki ilk kurum kanadı; ortak çekirdeğin kurumu yok.
    const baska = d.yerlesim.kanatlar.find((k) => k.kurumId !== null && k.kurumId !== gmKanat?.kurumId)?.kurumId;
    if (!gmKanat || baska == null) throw new Error('eksik');
    const temel = {
      yerlesim: d.yerlesim, adlar: d.adlar, karakterler: d.karakterDurumlari(), patron: d.patronEki(),
      kameraHedef: { x: (a.x0 + a.x1) / 2, z: (a.z0 + a.z1) / 2 }, kisaEtiket: false,
    };
    const odakli = etiketPlani({ ...temel, odakKurum: baska, kameraMesafe: 60 });
    expect(odakli.some((h) => h.anahtar === 'p:patron')).toBe(false);
    expect(odakli.some((h) => h.anahtar === `w:${gmKanat.id}`)).toBe(true);
    const uzak = etiketPlani({ ...temel, odakKurum: null, kameraMesafe: 120 }).find((h) => h.anahtar === 'p:patron');
    expect(uzak?.ana.endsWith('…')).toBe(true);
    expect(etiketPlani({ ...temel, odakKurum: gmKanat.kurumId, kameraMesafe: 60 }).some((h) => h.anahtar === 'p:patron')).toBe(true);
    d.birak();
  });

  it('ikinci koruma: hatalı kaynak adı hep verse de kayıt modunda genel sözcük', () => {
    const hatali = (): string => AD;
    const d = new SahneDenetcisi({ kayitModu: true, dokular, patronEtiketi: hatali });
    expect(d.patronEki()?.metin).toBe(PATRON_GENEL_ETIKET);
    d.birak();
    const k = new SahneDenetcisi({ kayitModu: false, dokular });
    expect(k.patronEki()?.metin).toBe(PATRON_GENEL_ETIKET);
    k.birak();
    // Normal modda kurulup sonradan kayıt moduna geçen denetçi kurulumdaki kipi değil güncel kipi okur.
    const s = new SahneDenetcisi({ kayitModu: false, dokular, patronEtiketi: hatali });
    s.kayitModuAyarla(true);
    expect(s.patronEki()?.metin).toBe(PATRON_GENEL_ETIKET);
    s.birak();
  });
});
