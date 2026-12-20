// Amblem varlıkları kayıt kontrolünden sonra tembel yüklenir (astra bulgu 8): kayıt modunda açılışta yükleyici hiç
// çağrılmaz (parçanın statik kapanış denetimi: test/sahne/amblemParca.test.ts).
import { Texture } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { SahneDenetcisi } from '../../src/renderer/sahne/denetci.js';
import { amblemYukleyici } from '../../src/renderer/sahne/dom/amblemYukle.js';

const bekle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('amblem varlıkları tembel yüklenir', () => {
  it('kayıt modunda açılış yükleyiciyi çağırmaz; kayıt modu kapanınca bir kez yüklenir', async () => {
    const uret = vi.fn(async (anahtarlar: readonly string[]) => new Map(anahtarlar.map((a) => [a, new Texture()] as const)));
    const yukle = vi.fn(async () => ({ amblemDokulariUret: uret }));
    const d = new SahneDenetcisi({ kayitModu: true, amblemDokulari: amblemYukleyici(yukle) });
    await bekle();
    await bekle();
    expect(yukle).not.toHaveBeenCalled();
    d.kayitModuAyarla(false);
    await bekle();
    await bekle();
    expect(yukle).toHaveBeenCalledTimes(1);
    expect(uret).toHaveBeenCalledTimes(1);
    d.birak();
  });

  it('yükleyici kayıt modunda ya da iptal edilmiş sinyalde modülü istemez', async () => {
    const yukle = vi.fn(async () => ({ amblemDokulariUret: async () => new Map<string, Texture>() }));
    const u = amblemYukleyici(yukle);
    expect((await u(['ark'], true)).size).toBe(0);
    const iptal = new AbortController();
    iptal.abort();
    expect((await u(['ark'], false, iptal.signal)).size).toBe(0);
    expect(yukle).not.toHaveBeenCalled();
  });
});
