// M8 kabulü (plan §16): görünüm sadakatinin 12 maddesi sahne ağacında var; gündüz/akşam geçişi gölgeyi
// yalnız bir kez yeniden üretir; bütçe korunur. Görsel onay `docs/ekran/m8-*.png` ile (sahip).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Box3, Color, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, PointLight, Quaternion, Texture, Vector3 } from 'three';
import type { Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { sahneOlc } from '../../src/renderer/sahne/kur/olc.js';
import { pencereMerkezleri } from '../../src/renderer/sahne/kur/yapiOrnek.js';
import { etiketPlani } from '../../src/renderer/sahne/mantik/etiket.js';
import { ISIK, NOKTA_ISIK_SAYISI } from '../../src/renderer/sahne/mantik/isik.js';
import { ISIM_TABELASI_OLCU } from '../../src/renderer/sahne/mantik/isimTabelasi.js';
import { BUTCE, CAM_YUKSEKLIK, DUVAR_KALINLIK, PENCERE, RENK } from '../../src/renderer/sahne/mantik/sabitler.js';

const demo = readFileSync(fileURLToPath(new URL('../../../../fixtures/demo/tanitim.jsonl', import.meta.url)), 'utf8');
const sahteDokular = () => ({ parke: new Texture(), hali: new Texture(), gecici: new Texture(), tabela: new Texture(), isim: new Texture() });

function bul(kok: Object3D, ad: string): Object3D | undefined {
  return kok.getObjectByName(ad);
}

function kume(kok: Object3D, ad: string): InstancedMesh {
  const n = bul(kok, ad);
  if (!(n instanceof InstancedMesh)) throw new Error(`${ad} yok`);
  return n;
}

function ornekler(m: InstancedMesh): Array<{ p: Vector3; s: Vector3; renk: string | null }> {
  const sonuc = [];
  const mt = new Matrix4();
  const c = new Color();
  for (let i = 0; i < m.count; i++) {
    m.getMatrixAt(i, mt);
    const p = new Vector3();
    const s = new Vector3();
    mt.decompose(p, new Quaternion(), s);
    if (m.instanceColor) m.getColorAt(i, c);
    sonuc.push({ p, s, renk: m.instanceColor ? `#${c.getHexString()}` : null });
  }
  return sonuc;
}

describe('M8 · görünüm sadakati: 12 madde sahnede', () => {
  const d = new SahneDenetcisi({ kayitModu: false, dokular: sahteDokular });
  const kok = d.kok;
  const y = d.yerlesim;

  it('1. meşe parke zemin: ana binada prosedürel doku (CanvasTexture)', () => {
    const z = bul(kok, 'zemin:ana');
    expect(z).toBeInstanceOf(Mesh);
    expect(((z as Mesh).material as MeshLambertMaterial).map).toBeInstanceOf(Texture);
  });

  it('2. pencereli kırık beyaz dış duvar: kuzey cephesinde 2,4 m ızgarada pencere camları (isim tabelası arkası dolu)', () => {
    const cam = ornekler(kume(kok, 'cam'));
    const kuzey = cam.filter((o) => Math.abs(o.p.z - y.sinirlar.ana.z0) < 1e-3 && Math.abs(o.s.x - PENCERE.genislik) < 1e-3);
    const xs = kuzey.map((o) => o.p.x).sort((a, b) => a - b);
    // Tam ızgara: cephe boyunca 2,4 m aralık. Çizilen her pencere ızgarada; eksikler yalnız tabelanın arkasında.
    const izgara = pencereMerkezleri(y.sinirlar.ana.x0, y.sinirlar.ana.x1);
    expect(izgara.length).toBeGreaterThan(5);
    for (const x of xs) expect(izgara.some((m) => Math.abs(m - x) < 1e-4), `ızgara dışı pencere ${x}`).toBe(true);
    const tabela = bul(kok, 'tabela-isim');
    if (!tabela) throw new Error('isim tabelası yok');
    const tx = tabela.position.x;
    const ortusur = (m: number) => Math.abs(m - tx) < ISIM_TABELASI_OLCU[0] / 2 + PENCERE.genislik / 2;
    const eksik = izgara.filter((m) => !xs.some((x) => Math.abs(m - x) < 1e-4));
    expect(eksik.length).toBeGreaterThanOrEqual(1);
    expect(eksik.length).toBeLessThanOrEqual(2);
    for (const m of izgara.filter(ortusur)) expect(eksik, `tabela arkasında pencere ${m}`).toContain(m);
    for (const m of eksik) expect(Math.abs(m - tx), `tabeladan uzak eksik pencere ${m}`).toBeLessThan(PENCERE.aralik);
    // Tek boşluk: 2,4 m'den büyük ardışık aralık yalnız bir tane ve tabelanın x'ini kapsar.
    const bosluklar = xs.slice(1).map((x, i) => [xs[i] ?? 0, x] as const).filter(([a, b]) => b - a > PENCERE.aralik + 1e-3);
    expect(bosluklar).toHaveLength(1);
    const [a, b] = bosluklar[0] ?? [0, 0];
    expect(a < tx && tx < b).toBe(true);
    const duvar = kume(kok, 'duvar');
    expect((duvar.material as MeshLambertMaterial).color.getHexString()).toBe(RENK.duvar.slice(1));
    expect(ornekler(duvar).some((o) => o.p.y + o.s.y / 2 >= PENCERE.tamBoy - 1e-3)).toBe(true);
  });

  it('3. siyah çerçeveli cam bölmeler: cam tek küme, çerçeveler #1e232a', () => {
    expect(kume(kok, 'cam').material).toMatchObject({ transparent: true, depthWrite: false });
    const renkler = new Set(ornekler(kume(kok, 'cerceve')).map((o) => o.renk));
    expect(renkler.has(RENK.cerceve)).toBe(true);
  });

  it('4. kapı üstü oda adı hapları, ekip renginde nokta', () => {
    const a = y.sinirlar.ana;
    const plan = etiketPlani({
      yerlesim: y, adlar: d.adlar, karakterler: [], odakKurum: null, kameraHedef: { x: (a.x0 + a.x1) / 2, z: 0 }, kameraMesafe: 30, kisaEtiket: false,
    });
    const odalar = plan.filter((e) => e.tur === 'oda');
    expect(odalar.length).toBeGreaterThan(0);
    // Patron süitinin güney odaları (kişisel odalar): hap kendi camına iner, karşıdaki patron camına binmez.
    const suit = new Set(y.odalar.filter((o) => o.taraf === 'guney' && y.odalar.some((r) => r.patron && r.kanatId === o.kanatId)).map((o) => o.id));
    expect(suit.size).toBeGreaterThan(0);
    for (const e of odalar) {
      expect(e.nokta).toMatch(/^#[0-9a-fA-F]{6}$/);
      const altta = e.oda != null && suit.has(e.oda);
      expect(e.hedef.tur === 'nokta' && (altta ? e.hedef.y < CAM_YUKSEKLIK : e.hedef.y > CAM_YUKSEKLIK)).toBe(true);
    }
  });

  it('5. ofis tabelası: dokulu tek nesne, ofis tabelası konumunda', () => {
    const t = bul(kok, 'tabela-ofis');
    expect(t).toBeInstanceOf(Mesh);
    expect(((t as Mesh).material as MeshLambertMaterial).map).toBeInstanceOf(Texture);
    // Cam bölmenin üstünde asılı, batı duvarının içinde: önündeki cam çerçevesi yazıyı kesmez.
    const kutu = new Box3().setFromObject(t as Mesh);
    expect(kutu.min.y).toBeGreaterThan(CAM_YUKSEKLIK);
    expect(kutu.min.x).toBeGreaterThan(y.sinirlar.ana.x0 + DUVAR_KALINLIK / 2);
    expect(Math.abs((t as Mesh).position.z - (y.tabelalar.find((r) => r.tur === 'ofis')?.z ?? Number.NaN))).toBeLessThan(1e-6);
  });

  it('6-8. saksı bitkileri (oda + koridor + salon + kahve), oda rafları, kahve köşesi', () => {
    expect(kume(kok, 'saksi').count).toBeGreaterThan(y.odalar.length + 3);
    expect(kume(kok, 'yaprak').count).toBe(kume(kok, 'saksi').count);
    const kutular = ornekler(kume(kok, 'mobilya-kutu'));
    expect(kutular.filter((o) => o.renk === RENK.raf && Math.abs(o.s.y - 0.9) < 1e-3).length).toBeGreaterThan(0);
    const kk = y.yanBina.kahveKosesi;
    expect(kutular.filter((o) => Math.hypot(o.p.x - kk.x, o.p.z - kk.z) < 1.5).length).toBeGreaterThanOrEqual(6);
  });

  it('9. salonun kanepe grupları: U biçimli kanepeler, sehpa ve halı', () => {
    // Oturulabilir kanepeler + salon dekor hücrelerinin kanepeleri (grup 3 modül, okuma köşesi 2 modül; oturulmaz).
    const dekor = y.yanBina.dekorlar.reduce((t, d) => t + (d.tur === 'kanepe-grubu' ? 3 : d.tur === 'okuma-kosesi' ? 2 : 0), 0);
    expect(dekor).toBeGreaterThan(0);
    expect(kume(kok, 'kanepe').count).toBe(y.yerler.filter((r) => r.tur === 'kanepe').length + dekor);
    expect(ornekler(kume(kok, 'zemin-dekor')).filter((o) => o.renk === RENK.salonHali)).toHaveLength(y.yanBina.kanepeGruplari.length);
  });

  it('10. arşiv raf üniteleri, etiketli kutular ve loş zemin', () => {
    expect(kume(kok, 'dosya-kutusu').count).toBe(y.yerler.filter((r) => r.tur === 'raf-kutu' && r.projeId !== null).length);
    expect(ornekler(kume(kok, 'zemin-dekor')).some((o) => o.renk === RENK.arsivZemin)).toBe(true);
  });

  it('11. gündüz ışığı + statik gölge: güneş gölge verir, ilk kurulumda tek gölge üretimi', () => {
    expect(d.nesneler.gunes.castShadow).toBe(true);
    expect(d.nesneler.gunes.shadow.mapSize.x).toBe(2048);
    expect(d.golgeAl()).toBe(true);
    for (let i = 0; i < 50; i++) d.adim(16);
    expect(d.golgeAl()).toBe(false);
  });

  it('12. akşam modu: alçak sıcak güneş, lacivert ortam, ≤ 4 gölgesiz nokta ışık, lambalar yanar; gölge bir kez', () => {
    d.golgeAl();
    d.isikAyarla('aksam');
    let uretim = d.golgeAl() ? 1 : 0;
    for (let i = 0; i < 100; i++) {
      d.adim(16);
      if (d.golgeAl()) uretim++;
    }
    expect(uretim).toBe(1);
    const n = d.nesneler;
    expect(n.gunes.position.y).toBeLessThan(ISIK.gunduz.gunesYon[1] * 30);
    expect(n.yarimKure.color.getHex()).toBe(ISIK.aksam.gok);
    const isiklar: PointLight[] = [];
    kok.traverse((o) => {
      if (o instanceof PointLight) isiklar.push(o);
    });
    expect(isiklar.length).toBeLessThanOrEqual(NOKTA_ISIK_SAYISI);
    expect(isiklar.length).toBeGreaterThan(0);
    for (const l of isiklar) {
      expect(l.castShadow).toBe(false);
      expect(l.intensity).toBeGreaterThan(0);
    }
    expect(ornekler(kume(kok, 'lamba')).every((o) => o.renk === ISIK.aksam.lambaRenk)).toBe(true);
    // Geri gündüz: bir gölge üretimi daha, nokta ışıklar söner.
    d.isikAyarla('gunduz');
    expect(d.golgeAl()).toBe(true);
    expect(isiklar.every((l) => l.intensity === 0)).toBe(true);
  });
});

describe('M8 · bütçe (kabul 2)', () => {
  it('akşamda demo boyunca ≤ 80 çizim, ≤ 150 bin üçgen (yeni dekor dahil)', () => {
    const d = new SahneDenetcisi({ kayitModu: false, dokular: sahteDokular });
    d.isikAyarla('aksam');
    d.demoBaslat(demo);
    let cizim = 0;
    let ucgen = 0;
    for (let t = 0; t <= 45_000; t += 50) {
      d.adim(50);
      if (t % 500 === 0) {
        const o = sahneOlc(d.kok);
        cizim = Math.max(cizim, o.cizim);
        ucgen = Math.max(ucgen, o.ucgen);
      }
    }
    expect(cizim).toBeLessThanOrEqual(BUTCE.cizim);
    expect(ucgen).toBeLessThanOrEqual(BUTCE.ucgen);
    d.birak();
  });

  it('kayıt modunda tabela dokusu adsız üretilir (doku fabrikası kayıt modunu alır)', () => {
    const kipler: boolean[] = [];
    const d = new SahneDenetcisi({ kayitModu: true, dokular: (k) => {
      kipler.push(k);
      return sahteDokular();
    } });
    d.kayitModuAyarla(false);
    expect(kipler[0]).toBe(true);
    expect(kipler.at(-1)).toBe(false);
    d.birak();
  });
});
