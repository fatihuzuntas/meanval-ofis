// Uyanış kuyruğu birim testleri: geç sayfa, zaman aşımında yeniden isteme, tur sınırında dilimli işleme.
import { describe, expect, it, vi } from 'vitest';
import { BOSALTMA_BEKLEME_MS, BOSALTMA_SAYFA, BOSALTMA_TUR_EN_COK, UyanisKuyrugu } from '../../src/mobil/uyanisKuyrugu.js';

const akit = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((coz) => setImmediate(coz)); };

function kur() {
  let simdi = 0;
  let isler: { an: number; fn: () => void; id: number }[] = [];
  let sayac = 0;
  const zamanlayici = {
    sonra(ms: number, fn: () => void): () => void {
      const id = ++sayac;
      isler.push({ an: simdi + ms, fn, id });
      return () => { isler = isler.filter((i) => i.id !== id); };
    },
  };
  const ilerle = async (ms: number): Promise<void> => {
    simdi += ms;
    for (const i of isler.filter((x) => x.an <= simdi)) {
      isler = isler.filter((x) => x.id !== i.id);
      i.fn();
    }
    await akit();
  };
  const istekler: number[] = [];
  const log = vi.fn<(s: string) => void>();
  const kuyruk = new UyanisKuyrugu({ gonder: (c) => { istekler.push(c.en); return true; }, zamanlayici, log });
  const islenen: unknown[][] = [];
  const isle = async (z: unknown[]): Promise<void> => { islenen.push([...z]); };
  /** Röle sayfası: zarflar `ekle` ile, ardından `bitti`. Kümeye girmeyen zarf canlı yola düşer. */
  const sayfa = (zarflar: string[], kalan: number): string[] => {
    const canli = zarflar.filter((z) => !kuyruk.ekle(z));
    kuyruk.bitti(kalan);
    return canli;
  };
  return { kuyruk, ilerle, istekler, log, islenen, isle, sayfa };
}

describe('UyanisKuyrugu', () => {
  it('30 sn\'yi aşan geç sayfa canlı yola düşmez; ikinci sayfa istenir, küme tek parti işlenir', async () => {
    const t = kur();
    const p = t.kuyruk.bosalt(t.isle);
    await akit();
    expect(t.sayfa(['is-200'], 1)).toEqual([]);
    await akit();
    expect(t.istekler).toHaveLength(2);
    await t.ilerle(45_000);
    expect(t.sayfa(['iptal-201'], 0)).toEqual([]);
    expect(await p).toBe(true);
    expect(t.islenen).toEqual([['is-200', 'iptal-201']]);
    expect(t.istekler).toHaveLength(2);
    expect(t.log).not.toHaveBeenCalled();
  });

  it('bekleme süresi dolarsa aynı sayfa toplanan küme korunarak yeniden istenir', async () => {
    const t = kur();
    const p = t.kuyruk.bosalt(t.isle);
    await akit();
    t.sayfa(['a'], 1);
    await akit();
    await t.ilerle(BOSALTMA_BEKLEME_MS);
    expect(t.istekler).toHaveLength(3);
    t.sayfa(['b'], 0);
    expect(await p).toBe(true);
    expect(t.islenen).toEqual([['a', 'b']]);
  });

  it('yeniden istek de yanıtsızsa yarım küme işlenmez, sonraki zarflar canlı yola gider', async () => {
    const t = kur();
    const p = t.kuyruk.bosalt(t.isle);
    await akit();
    await t.ilerle(BOSALTMA_BEKLEME_MS);
    await t.ilerle(BOSALTMA_BEKLEME_MS);
    expect(await p).toBe(true);
    expect(t.islenen).toEqual([]);
    expect(t.log).toHaveBeenCalledWith(expect.stringContaining('zaman_asimi'));
    expect(t.kuyruk.ekle('x')).toBe(false);
  });

  it('tur sınırını aşan kuyruk dilim dilim işlenir ve erir', async () => {
    const t = kur();
    const p = t.kuyruk.bosalt(t.isle);
    for (let i = 0; i < BOSALTMA_TUR_EN_COK; i++) {
      await akit();
      t.sayfa([`z${i}`], 100);
    }
    await akit();
    expect(t.islenen).toEqual([Array.from({ length: BOSALTMA_TUR_EN_COK }, (_, i) => `z${i}`)]);
    t.sayfa(['son'], 0);
    expect(await p).toBe(true);
    expect(t.islenen).toHaveLength(2);
    expect(t.islenen[1]).toEqual(['son']);
    expect(t.istekler).toEqual(Array.from({ length: BOSALTMA_TUR_EN_COK + 1 }, () => BOSALTMA_SAYFA));
  });

  it('yeni nesil önceki toplamayı yarım bitirir', async () => {
    const t = kur();
    const eski = t.kuyruk.bosalt(t.isle);
    await akit();
    t.sayfa(['eski'], 1);
    await akit();
    const yeni = t.kuyruk.bosalt(t.isle);
    expect(await eski).toBe(false);
    await akit();
    t.sayfa(['yeni'], 0);
    expect(await yeni).toBe(true);
    expect(t.islenen).toEqual([['yeni']]);
  });

  it('zarf geldikçe sayfa zaman aşımı yeniden kurulur: yavaş hatta büyük sayfa yarım kalmaz', async () => {
    const t = kur();
    const p = t.kuyruk.bosalt(t.isle);
    await akit();
    for (let i = 0; i < 4; i++) {
      await t.ilerle(BOSALTMA_BEKLEME_MS - 1000);
      expect(t.kuyruk.ekle(`parca-${i}`)).toBe(true);
    }
    expect(t.istekler).toHaveLength(1);
    t.kuyruk.bitti(0);
    expect(await p).toBe(true);
    expect(t.islenen).toEqual([['parca-0', 'parca-1', 'parca-2', 'parca-3']]);
    expect(t.log).not.toHaveBeenCalled();
  });
});
