// Amblem plakaları sahnede (22 Kas 2026): prestijli odaların plakasına zaman uyumsuz doku takılır; kayıt modunda doku
// hiç istenmez, canlı geçişte bırakılır. Dokular yeniden kurulumlar arasında önbellekte kalır; en çok +4 çizim.
import { InstancedMesh, MeshLambertMaterial, Texture } from 'three';
import type { Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { AmblemDokusuUretici } from '../../src/renderer/sahne/amblemYonetici.js';
import { onerilenOfis } from '@ofis/yerlesim';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { sahneOlc } from '../../src/renderer/sahne/kur/olc.js';
import { etiketPlani } from '../../src/renderer/sahne/mantik/etiket.js';
import { AMBLEM_UST, amblemPlakalari } from '../../src/renderer/sahne/mantik/amblem.js';
import { BUTCE } from '../../src/renderer/sahne/mantik/sabitler.js';
import { genisFixture } from './yardimci.js';

const bekle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

interface Sahte {
  readonly uret: AmblemDokusuUretici;
  readonly cagrilar: Array<{ anahtarlar: readonly string[]; kayitModu: boolean; sinyal: AbortSignal | undefined }>;
  readonly uretilen: Texture[];
  readonly birakilan: Set<Texture>;
}

function sahteUretici(): Sahte {
  const s: Sahte = { cagrilar: [], uretilen: [], birakilan: new Set(), uret: async () => new Map() };
  // Gerçek üretici gibi iptal sinyaline uyar: iptalde doku üretmez (dom/amblem.ts `amblemDokulariUret`).
  const uret: AmblemDokusuUretici = async (anahtarlar, kayitModu, sinyal) => {
    s.cagrilar.push({ anahtarlar: [...anahtarlar], kayitModu, sinyal });
    await bekle();
    if (sinyal?.aborted === true) return new Map();
    return new Map(anahtarlar.map((a) => {
      const t = new Texture();
      t.addEventListener('dispose', () => s.birakilan.add(t));
      s.uretilen.push(t);
      return [a, t] as const;
    }));
  };
  return { ...s, uret };
}

/** Tohumda yalnız paketli meanval amblem taşır; plaka mantığı için host (ofis.yaml) gibi her prestijli kuruma anahtar verilir. */
function amblemliOfis(): ReturnType<typeof onerilenOfis> {
  const g = onerilenOfis();
  return { ...g, kurumlar: g.kurumlar.map((k) => (k.prestijli === true ? { ...k, amblem: k.id } : k)) };
}

function amblemler(kok: Object3D): InstancedMesh[] {
  const l: InstancedMesh[] = [];
  kok.traverse((n) => { if (n.name === 'amblem' && n instanceof InstancedMesh) l.push(n); });
  return l;
}

const dokulu = (kok: Object3D): number => amblemler(kok).reduce((t, m) => t + ((m.material as MeshLambertMaterial).map ? m.count : 0), 0);

describe('amblem plakaları', () => {
  it('kayıt modu kapalı: dört prestijli odanın plakası dokulu, her amblem tek çizim; ad/userData yok', async () => {
    const s = sahteUretici();
    const d = new SahneDenetcisi({ kayitModu: false, girdi: amblemliOfis, amblemDokulari: s.uret });
    const plakalar = amblemPlakalari(d.yerlesim);
    expect(plakalar.filter((p) => p.anahtar !== null)).toHaveLength(4);
    expect(amblemler(d.kok)).toHaveLength(0);
    await bekle();
    await bekle();
    expect(s.cagrilar).toHaveLength(1);
    expect(s.cagrilar[0]?.kayitModu).toBe(false);
    expect([...(s.cagrilar[0]?.anahtarlar ?? [])].sort()).toEqual(['ark', 'atlas', 'meanval', 'selvi']);
    expect(dokulu(d.kok)).toBe(4);
    expect(amblemler(d.kok).length).toBeLessThanOrEqual(AMBLEM_UST);
    for (const m of amblemler(d.kok)) expect(Object.keys(m.userData)).toHaveLength(0);
    // Plaka yüzü prestijli odanın arka duvarında, oda içinde.
    for (const p of plakalar) {
      const oda = d.yerlesim.odalar.find((o) => o.id === p.odaId);
      expect(oda?.prestijli).toBe(true);
      if (!oda) continue;
      expect(p.x).toBeCloseTo((oda.sinir.x0 + oda.sinir.x1) / 2, 6);
      expect(p.z).toBeGreaterThan(oda.sinir.z0);
      expect(p.z).toBeLessThan(oda.sinir.z1);
    }
    d.birak();
  });

  it('kayıt modu açık: doku istenmez, amblem yüzü yok (plaka nötr)', async () => {
    const s = sahteUretici();
    const d = new SahneDenetcisi({ kayitModu: true, girdi: amblemliOfis, amblemDokulari: s.uret });
    await bekle();
    await bekle();
    expect(s.cagrilar).toHaveLength(0);
    expect(amblemler(d.kok)).toHaveLength(0);
    // Yerleşim de kayıt modunda amblem anahtarı taşımaz.
    expect(d.yerlesim.kanatlar.every((k) => k.amblem === null)).toBe(true);
    d.birak();
  });

  it('canlı geçiş: kayıt moduna geçince dokular bırakılır; geri dönünce yeniden istenir; yeniden kurulumda önbellek', async () => {
    const s = sahteUretici();
    const d = new SahneDenetcisi({ kayitModu: false, girdi: amblemliOfis, amblemDokulari: s.uret });
    await bekle();
    await bekle();
    expect(dokulu(d.kok)).toBe(4);
    const ilk = [...s.uretilen];
    // Kayıt modu dışı yeniden kurulum (girdi değişimi) dokuyu yeniden istemez.
    d.girdiAyarla(null, ['genel-mudur']);
    await bekle();
    expect(s.cagrilar).toHaveLength(1);
    expect(dokulu(d.kok)).toBe(4);
    d.kayitModuAyarla(true);
    expect(amblemler(d.kok)).toHaveLength(0);
    for (const t of ilk) expect(s.birakilan.has(t)).toBe(true);
    d.kayitModuAyarla(false);
    await bekle();
    await bekle();
    expect(s.cagrilar).toHaveLength(2);
    expect(dokulu(d.kok)).toBe(4);
    d.birak();
    for (const t of s.uretilen) expect(s.birakilan.has(t)).toBe(true);
  });

  it('geç gelen doku: istek sürerken kayıt moduna geçilirse istek iptal edilir, doku üretilmez ve takılmaz', async () => {
    const s = sahteUretici();
    const d = new SahneDenetcisi({ kayitModu: false, girdi: amblemliOfis, amblemDokulari: s.uret });
    d.kayitModuAyarla(true);
    await bekle();
    await bekle();
    expect(s.cagrilar).toHaveLength(1);
    expect(s.cagrilar[0]?.sinyal?.aborted).toBe(true);
    expect(s.uretilen).toHaveLength(0);
    expect(amblemler(d.kok)).toHaveLength(0);
    d.birak();
  });

  it('bütçe: tohum ve geniş fixture amblemlerle ≤ 80 çizim, ≤ 150 bin üçgen, ≤ 40 etiket; amblemler en çok +4 çizim', async () => {
    for (const girdi of [undefined, genisFixture]) {
      const yalin = new SahneDenetcisi({ kayitModu: false, girdi: amblemliOfis, ...(girdi ? { girdi } : {}) });
      const s = sahteUretici();
      const d = new SahneDenetcisi({ kayitModu: false, girdi: amblemliOfis, amblemDokulari: s.uret, ...(girdi ? { girdi } : {}) });
      await bekle();
      await bekle();
      d.adim(16);
      const o = sahneOlc(d.kok);
      expect(o.cizim).toBeLessThanOrEqual(BUTCE.cizim);
      expect(o.ucgen).toBeLessThanOrEqual(BUTCE.ucgen);
      expect(o.kirilim.get('amblem') ?? 0).toBeLessThanOrEqual(AMBLEM_UST);
      expect(o.cizim - sahneOlc(yalin.kok).cizim).toBeLessThanOrEqual(AMBLEM_UST);
      const a = d.yerlesim.sinirlar.ana;
      const plan = etiketPlani({
        yerlesim: d.yerlesim, adlar: d.adlar, karakterler: d.karakterDurumlari(), ekler: d.ekler(), patron: d.patronEki(),
        odakKurum: null, kameraHedef: { x: (a.x0 + a.x1) / 2, z: (a.z0 + a.z1) / 2 }, kameraMesafe: 60, kisaEtiket: false,
      });
      expect(plan.length).toBeLessThanOrEqual(BUTCE.domEtiket);
      yalin.birak();
      d.birak();
    }
  });
});
