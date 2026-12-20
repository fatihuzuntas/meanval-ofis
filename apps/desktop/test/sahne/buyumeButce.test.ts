// Bulgu P2-9 (dalga 17): 120 aktif projeli büyüme senaryosu demo ve amblemlerle oynatılırken üçgen bütçesi aşılıyordu.
// Kalabalık ofiste karakter başına tekrarlanan geometri az ayrıntıya iner; küçük ofis tam ayrıntıda kalır.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { InstancedMesh, Texture } from 'three';
import type { Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { AmblemDokusuUretici } from '../../src/renderer/sahne/amblemYonetici.js';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { sahneOlc } from '../../src/renderer/sahne/kur/olc.js';
import { BUTCE } from '../../src/renderer/sahne/mantik/sabitler.js';
import { onekliSenaryo } from './yardimci.js';

const demo = readFileSync(fileURLToPath(new URL('../../../../fixtures/demo/tanitim.jsonl', import.meta.url)), 'utf8');
const bekle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const uret: AmblemDokusuUretici = async (anahtarlar) => new Map(anahtarlar.map((a) => [a, new Texture()] as const));

/** Adlı örnekli mesh'in örnek başına üçgen sayısı. */
function ornekUcgeni(kok: Object3D, ad: string): number {
  const m = kok.getObjectByName(ad);
  if (!(m instanceof InstancedMesh)) throw new Error(`${ad} yok`);
  const g = m.geometry;
  return Math.floor((g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3);
}

describe('bulgu P2-9 · 120 projeli büyüme senaryosu bütçesi', () => {
  it('120 aktif proje, amblemler ve demo boyunca ≤ 80 çizim, ≤ 150 bin üçgen', async () => {
    const d = new SahneDenetcisi({ kayitModu: false, girdi: () => onekliSenaryo(120), amblemDokulari: uret });
    await bekle();
    d.adim(16);
    expect(d.karakterDurumlari().length).toBeGreaterThan(150);
    d.demoBaslat(demo);
    let cizim = 0;
    let ucgen = 0;
    for (let t = 0; t <= 45_000; t += 50) {
      d.adim(50);
      if (t % 500 !== 0) continue;
      const o = sahneOlc(d.kok);
      cizim = Math.max(cizim, o.cizim);
      ucgen = Math.max(ucgen, o.ucgen);
    }
    expect(cizim).toBeLessThanOrEqual(BUTCE.cizim);
    expect(ucgen).toBeLessThanOrEqual(BUTCE.ucgen);
    d.birak();
  });

  it('kalabalık ofiste karakter parçaları az ayrıntılı; önerilen ofis tam ayrıntıda kalır', () => {
    const kucuk = new SahneDenetcisi({ kayitModu: false });
    const buyuk = new SahneDenetcisi({ kayitModu: false, girdi: () => onekliSenaryo(120) });
    for (const ad of ['k:bas', 'k:govde']) expect(ornekUcgeni(buyuk.kok, ad), ad).toBeLessThan(ornekUcgeni(kucuk.kok, ad));
    expect(ornekUcgeni(kucuk.kok, 'k:bas')).toBe(192);
    kucuk.birak();
    buyuk.birak();
  });
});
