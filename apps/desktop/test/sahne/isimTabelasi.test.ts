// İsim tabelası (22 Kas 2026): Patron Odası'nın kuzey duvarında dokulu tek nesne; kayıt modunda hiç kurulmaz. Ad yalnız
// renderer dokusunda bir sabittir: yerleşim, etiket, IPC ya da olay yolunda geçmez.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Box3, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, Quaternion, Texture, Vector3 } from 'three';
import type { Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { Dokular } from '../../src/renderer/sahne/kur/yapi.js';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { etiketPlani } from '../../src/renderer/sahne/mantik/etiket.js';
import { ISIM_TABELASI_OLCU } from '../../src/renderer/sahne/mantik/isimTabelasi.js';
import { DUVAR_KALINLIK, PENCERE } from '../../src/renderer/sahne/mantik/sabitler.js';

const AD = 'Ada Örnek';
const sahte = (): Dokular => ({ parke: new Texture(), hali: new Texture(), gecici: new Texture(), tabela: new Texture() });
/** Sahne testleri için hafif doku fabrikası; gerçek `dokulariUret` test/renderer/isimDokusu.test.ts'te sınanır. */
const dokular = (kayitModu: boolean): Dokular => ({ ...sahte(), isim: kayitModu ? null : new Texture() });

const isimTabelasi = (kok: Object3D): Object3D | undefined => kok.getObjectByName('tabela-isim');

function kuzeyCamlari(kok: Object3D, z0: number): Array<{ x: number; sx: number }> {
  const cam = kok.getObjectByName('cam');
  if (!(cam instanceof InstancedMesh)) throw new Error('cam yok');
  const sonuc = [];
  const m = new Matrix4();
  for (let i = 0; i < cam.count; i++) {
    cam.getMatrixAt(i, m);
    const p = new Vector3();
    const s = new Vector3();
    m.decompose(p, new Quaternion(), s);
    if (Math.abs(p.z - z0) < 1e-3 && Math.abs(s.x - PENCERE.genislik) < 1e-3) sonuc.push({ x: p.x, sx: s.x });
  }
  return sonuc;
}

function kaynaklar(dizin: string): string[] {
  return readdirSync(dizin).flatMap((ad) => {
    const yol = join(dizin, ad);
    if (statSync(yol).isDirectory()) return ad === 'node_modules' || ad === 'dist' ? [] : kaynaklar(yol);
    return /\.(ts|tsx|mts)$/.test(ad) ? [yol] : [];
  });
}

describe('isim tabelası', () => {
  it('ikinci koruma: kayıt modunda isim dokusu verilse bile tabela kurulmaz', () => {
    const hatali = (): Dokular => ({ ...sahte(), isim: new Texture() });
    const k = new SahneDenetcisi({ kayitModu: true, dokular: hatali });
    expect(isimTabelasi(k.kok)).toBeUndefined();
    k.kayitModuAyarla(false);
    expect(isimTabelasi(k.kok)).toBeInstanceOf(Mesh);
    k.kayitModuAyarla(true);
    expect(isimTabelasi(k.kok)).toBeUndefined();
    k.birak();
  });

  it('sahip adı yoksa (isim dokusu null) kayıt modu kapalıyken de tabela kurulmaz', () => {
    const adsiz = (): Dokular => ({ ...sahte(), isim: null });
    const k = new SahneDenetcisi({ kayitModu: false, dokular: adsiz });
    expect(isimTabelasi(k.kok)).toBeUndefined();
    k.birak();
  });

  it('kayıt modu kapalı: Patron Odası\'nın kuzey duvarında (GM odasında değil), pencere bandında, dokulu; arkasında pencere yok', () => {
    const d = new SahneDenetcisi({ kayitModu: false, dokular });
    const y = d.yerlesim;
    const t = isimTabelasi(d.kok);
    expect(t).toBeInstanceOf(Mesh);
    if (!(t instanceof Mesh)) return;
    expect((t.material as MeshLambertMaterial).map).toBeInstanceOf(Texture);
    expect(t.castShadow).toBe(false);
    expect(Object.keys(t.userData)).toHaveLength(0);
    const oda = y.odalar.find((o) => o.patron);
    const gm = y.odalar.find((o) => o.gm);
    if (!oda || !gm) throw new Error('Patron ya da GM odası yok');
    expect(t.position.x).toBeGreaterThan(oda.sinir.x0);
    expect(t.position.x).toBeLessThan(oda.sinir.x1);
    expect(t.position.x < gm.sinir.x0 || t.position.x > gm.sinir.x1).toBe(true);
    expect(t.position.y).toBeGreaterThan(PENCERE.alt);
    expect(t.position.y).toBeLessThan(PENCERE.ust);
    // Duvarın iç yüzüne yaslı: arkası duvarın içinde değil, önü odanın içinde.
    const kutu = new Box3().setFromObject(t);
    expect(kutu.min.z).toBeGreaterThanOrEqual(y.sinirlar.ana.z0 + DUVAR_KALINLIK / 2 - 1e-6);
    expect(kutu.max.z).toBeLessThan(y.sinirlar.ana.z0 + DUVAR_KALINLIK / 2 + 0.2);
    const yari = ISIM_TABELASI_OLCU[0] / 2;
    for (const c of kuzeyCamlari(d.kok, y.sinirlar.ana.z0)) {
      const ust = Math.min(c.x + c.sx / 2, t.position.x + yari) - Math.max(c.x - c.sx / 2, t.position.x - yari);
      expect(ust, `pencere ${c.x}`).toBeLessThanOrEqual(0);
    }
    d.birak();
  });

  it('kayıt modunda kurulmaz; canlı geçişte kaybolur ve geri gelir', () => {
    const k = new SahneDenetcisi({ kayitModu: true, dokular });
    expect(isimTabelasi(k.kok)).toBeUndefined();
    k.birak();
    const d = new SahneDenetcisi({ kayitModu: false, dokular });
    expect(isimTabelasi(d.kok)).toBeInstanceOf(Mesh);
    d.kayitModuAyarla(true);
    expect(isimTabelasi(d.kok)).toBeUndefined();
    d.kayitModuAyarla(false);
    expect(isimTabelasi(d.kok)).toBeInstanceOf(Mesh);
    d.birak();
  });

  it('ad yerleşimde ve etiket planında geçmez', () => {
    const d = new SahneDenetcisi({ kayitModu: false, dokular });
    expect(JSON.stringify(d.yerlesim)).not.toContain(AD);
    const a = d.yerlesim.sinirlar.ana;
    const plan = etiketPlani({
      yerlesim: d.yerlesim, adlar: d.adlar, karakterler: [], odakKurum: null,
      kameraHedef: { x: (a.x0 + a.x1) / 2, z: (a.z0 + a.z1) / 2 }, kameraMesafe: 30, kisaEtiket: false,
    });
    expect(JSON.stringify(plan)).not.toContain(AD);
    d.birak();
  });

  it('kaynakta sahip adı sabit olarak hiçbir yerde geçmez (ad host yanıtından gelir)', () => {
    const kok = fileURLToPath(new URL('../../../../', import.meta.url));
    const dizinler = [join(kok, 'apps/desktop/src'), ...readdirSync(join(kok, 'packages')).map((p) => join(kok, 'packages', p, 'src'))];
    const bulunan = dizinler
      .filter((d) => statSync(d, { throwIfNoEntry: false })?.isDirectory() === true)
      .flatMap(kaynaklar)
      .filter((f) => readFileSync(f, 'utf8').includes(AD))
      .map((f) => f.slice(kok.length));
    expect(bulunan).toEqual([]);
  });
});
