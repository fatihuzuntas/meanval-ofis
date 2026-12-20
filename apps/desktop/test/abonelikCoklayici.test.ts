// AbonelikCoklayici regresyon testleri: daha eski imleç, >256 önbellek taşması, modRev geçişi,
// bekleyen aboneliğin yenilenmesi ve önbellek mikro-görevi sırasında canlı olay sıralaması.
import { describe, expect, it } from 'vitest';
import type { KayitliOlay } from '@ofis/contracts';
import { AbonelikCoklayici, MAKS_ONBELLEK, type AboneYonetimi } from '../src/main/abonelikCoklayici.js';

const olay = (id: number, text = `m${id}`): KayitliOlay =>
  ({ id, type: 'text', provider: 'demo', accountId: 'h', runId: 'r', seq: id, ts: id, text }) as KayitliOlay;

function kur() {
  const coklayici = new AbonelikCoklayici();
  const acilanlar: Array<{ afterEventId: number; nesil: number }> = [];
  const iptaller: string[] = [];
  const yonetim: AboneYonetimi = {
    aboneAc: (afterEventId, nesil) => acilanlar.push({ afterEventId, nesil }),
    aboneIptal: (id) => iptaller.push(id),
  };
  return { coklayici, acilanlar, iptaller, yonetim };
}

const mikroBosalt = (): Promise<void> => new Promise((coz) => queueMicrotask(coz));

describe('AbonelikCoklayici', () => {
  it('yeni abone daha eski afterEventId isterse paylaşılan akışı iptal edip küçük imleçten yeniler', () => {
    const { coklayici, acilanlar, iptaller, yonetim } = kur();
    const a: number[] = [];
    const b: number[] = [];

    coklayici.ekle(50, (o) => a.push(o.id), true, yonetim);
    expect(acilanlar).toEqual([{ afterEventId: 50, nesil: 1 }]);
    coklayici.abonelikKaydet('sub-1', 1, yonetim.aboneIptal);
    coklayici.dagit('sub-1', olay(51), 0);
    expect(a).toEqual([51]);

    // İkinci abone 0'dan başlamak istiyor: sub-1 iptal edilip 0'dan sub-2 açılmalı.
    coklayici.ekle(0, (o) => b.push(o.id), true, yonetim);
    expect(iptaller).toEqual(['sub-1']);
    expect(acilanlar).toEqual([
      { afterEventId: 50, nesil: 1 },
      { afterEventId: 0, nesil: 2 },
    ]);

    // Eski akıştan geciken çerçeve yoksayılır.
    coklayici.dagit('sub-1', olay(52), 0);
    expect(a).toEqual([51]);
    expect(b).toEqual([]);

    // Yeni akış geçmişi (1, 50, 51) ve canlı 52'yi verir; A 51'i tekrar almaz.
    coklayici.abonelikKaydet('sub-2', 2, yonetim.aboneIptal);
    for (const id of [1, 50, 51, 52]) coklayici.dagit('sub-2', olay(id), 0);
    expect(a).toEqual([51, 52]);
    expect(b).toEqual([1, 50, 51, 52]);
  });

  it('önbellek 256’yı aşınca kalan aralıktaki abone önbellekten, daha eski abone yenilenen akıştan beslenir', async () => {
    const { coklayici, acilanlar, iptaller, yonetim } = kur();
    const a: number[] = [];
    coklayici.ekle(0, (o) => a.push(o.id), true, yonetim);
    coklayici.abonelikKaydet('sub-1', 1, yonetim.aboneIptal);

    const toplam = MAKS_ONBELLEK + 4; // 1..4 atılır, 5..260 önbellekte kalır
    for (let id = 1; id <= toplam; id++) coklayici.dagit('sub-1', olay(id), 0);
    expect(a).toHaveLength(toplam);

    // afterEventId = 258 önbelleğin tam kapsamı (>= 4) içinde: yeni abonelik açılmaz.
    const b: number[] = [];
    coklayici.ekle(258, (o) => b.push(o.id), true, yonetim);
    await mikroBosalt();
    expect(b).toEqual([259, 260]);
    expect(acilanlar).toHaveLength(1);
    expect(iptaller).toEqual([]);

    // afterEventId = 0 (atılmış olay 1..4 gerekiyor): paylaşılan akış 0'dan yenilenir.
    const c: number[] = [];
    coklayici.ekle(0, (o) => c.push(o.id), true, yonetim);
    expect(iptaller).toEqual(['sub-1']);
    expect(acilanlar.at(-1)).toEqual({ afterEventId: 0, nesil: 2 });
    coklayici.abonelikKaydet('sub-2', 2, yonetim.aboneIptal);
    coklayici.dagit('sub-2', olay(1), 0);
    coklayici.dagit('sub-2', olay(261), 0);
    expect(c).toEqual([1, 261]);
    expect(b).toEqual([259, 260, 261]);
  });

  it('modRev değişince önbellek boşaltılır ve yeni abone eski modRev yerine host’tan yenilenen akışı alır', () => {
    const { coklayici, acilanlar, iptaller, yonetim } = kur();
    const ilk: number[] = [];
    const cik = coklayici.ekle(0, (o) => ilk.push(o.id), true, yonetim);
    coklayici.abonelikKaydet('sub-1', 1, yonetim.aboneIptal);
    coklayici.dagit('sub-1', olay(1, 'gercek-ad'), 0);
    cik();

    coklayici.modRevGoruldu(1);

    const ikinci: Array<{ id: number; modRev: number; text: string }> = [];
    coklayici.ekle(0, (o, rev) => ikinci.push({ id: o.id, modRev: rev, text: o.type === 'text' ? o.text : '' }), true, yonetim);
    expect(iptaller).toEqual(['sub-1']);
    expect(acilanlar).toEqual([
      { afterEventId: 0, nesil: 1 },
      { afterEventId: 0, nesil: 2 },
    ]);

    coklayici.abonelikKaydet('sub-2', 2, yonetim.aboneIptal);
    coklayici.dagit('sub-2', olay(1, ''), 1);
    expect(ikinci).toEqual([{ id: 1, modRev: 1, text: '' }]);
  });

  it('bekleyen abonelik daha küçük imleçle ezilirse geç gelen eski abonelikId anında iptal edilir', () => {
    const { coklayici, acilanlar, iptaller, yonetim } = kur();
    coklayici.ekle(50, () => undefined, true, yonetim);
    // sub-1 yanıtı henüz gelmeden ikinci abone 0 istiyor.
    coklayici.ekle(0, () => undefined, true, yonetim);
    expect(acilanlar).toEqual([
      { afterEventId: 50, nesil: 1 },
      { afterEventId: 0, nesil: 2 },
    ]);

    coklayici.abonelikKaydet('sub-gec', 1, yonetim.aboneIptal);
    expect(iptaller).toEqual(['sub-gec']);

    const b: number[] = [];
    coklayici.abonelikKaydet('sub-2', 2, yonetim.aboneIptal);
    coklayici.ekle(0, (o) => b.push(o.id), true, yonetim);
    coklayici.dagit('sub-2', olay(1), 0);
    expect(b).toEqual([1]);
  });

  it('önbellek mikro-görevi çalışmadan önce gelen canlı olay geçmişin önüne geçmez', async () => {
    const { coklayici, yonetim } = kur();
    coklayici.ekle(0, () => undefined, true, yonetim);
    coklayici.abonelikKaydet('sub-1', 1, yonetim.aboneIptal);
    coklayici.dagit('sub-1', olay(1), 0);
    coklayici.dagit('sub-1', olay(2), 0);

    const b: number[] = [];
    coklayici.ekle(0, (o) => b.push(o.id), true, yonetim);
    // Mikro-görev henüz çalışmadan canlı olay 3 geliyor.
    coklayici.dagit('sub-1', olay(3), 0);
    await mikroBosalt();
    expect(b).toEqual([1, 2, 3]);
  });
});
