import type { Katalog } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { yillikUcretBekcisi } from '../../src/bakim/bekci.js';
import { bakimdanAyir, bakimKarari } from '../../src/ekis/bakimKapsami.js';
import type { EkIsCikarimi } from '../../src/ekis/servis.js';
import { bekciKur } from '../bakim/ortak.js';
import { testKatalogu } from '../fiyat/ortak.js';
import { AN, kur, MUSTERI, type EkIsKurulumu } from './ortak.js';

const KAPSAM: Katalog['bakimKapsami'] = [{ kalem: 'hata_duzeltme', azamiKarmasiklik: 'orta', azamiAdet: 3 }];

describe('bakım kapsamı (saf)', () => {
  it('rozet tamam ve kapsam satırına uyan kalem fiyatlanmaz; boş liste hiçbir kalemi kapsamaz', () => {
    const k = { kalem: 'hata_duzeltme' as const, adet: 2, karmasiklik: 'basit' as const };
    expect(bakimKarari(k, KAPSAM, true)).toEqual({ tur: 'kapsamda' });
    expect(bakimKarari(k, KAPSAM, false)).toEqual({ tur: 'disinda' });
    expect(bakimKarari(k, [], true)).toEqual({ tur: 'disinda' });
    expect(bakimKarari({ ...k, adet: 4 }, KAPSAM, true)).toEqual({ tur: 'disinda' });
    expect(bakimKarari({ ...k, kalem: 'yeni_sayfa' }, KAPSAM, true)).toEqual({ tur: 'disinda' });
  });

  it('yalnız daha düşük karmaşıklıkta kapsama giren kalem için soru', () => {
    expect(bakimKarari({ kalem: 'hata_duzeltme', adet: 1, karmasiklik: 'yuksek' }, KAPSAM, true))
      .toEqual({ tur: 'soru', kalem: 'hata_duzeltme', azamiKarmasiklik: 'orta' });
  });

  it('ayrım istekteki sırayı korur', () => {
    const r = bakimdanAyir([
      { kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'basit' }, { kalem: 'hata_duzeltme', adet: 1, karmasiklik: 'orta' },
    ], KAPSAM, true);
    expect(r.kapsamda).toEqual([{ sira: 1, kalem: 'hata_duzeltme', adet: 1, karmasiklik: 'orta' }]);
    expect(r.fiyatlanacak.map((f) => f.sira)).toEqual([0]);
  });
});

describe('bakım kapsamı (servis)', () => {
  let k: EkIsKurulumu | undefined;
  let bekci: ReturnType<typeof bekciKur> | undefined;
  afterEach(() => { k?.db.kapat(); bekci?.db.kapat(); k = undefined; bekci = undefined; });

  function kapsamliKur(cikarim: EkIsCikarimi | null = null): EkIsKurulumu {
    bekci = bekciKur('2026-11-25');
    const b = bekci.bakim;
    expect(yillikUcretBekcisi(bekci.girdi())).toMatchObject({ kapsam: 'icinde', durum: 'tamam' });
    const x = kur({ bakim: () => b, cikarim });
    x.fiyat.depo.oneriYaz({ katalog: testKatalogu((g) => { g.bakimKapsami = KAPSAM; }), kaynak: 'kalibrasyon', dayanak: null,
      approvalId: null, simdi: AN });
    x.fiyat.depo.onayla(2, AN);
    return x;
  }

  it('bütün satırlar kapsamdaysa kart ve fiyat üretilmez', () => {
    k = kapsamliKur();
    expect(k.servis.kartAc({ musteriId: MUSTERI, ustTeklifId: null, kaynak: 'form', acil: false,
      kalemler: [{ kalem: 'hata_duzeltme', adet: 1, karmasiklik: 'basit' }] }))
      .toEqual({ tur: 'bakim_kapsaminda', maddeler: [{ sira: 0, kalem: 'hata_duzeltme', adet: 1, karmasiklik: 'basit' }] });
    expect(k.db.get('SELECT COUNT(*) AS n FROM fiyat_karari')).toEqual({ n: 0 });
    expect(k.oneri.depo.acikSayilari().ek_is_fiyati).toBe(0);
  });

  it('karışık talepte yalnız kapsam dışı satır fiyatlanır', () => {
    k = kapsamliKur();
    const r = k.servis.kartAc({ musteriId: MUSTERI, ustTeklifId: null, kaynak: 'form', acil: false,
      kalemler: [{ kalem: 'hata_duzeltme', adet: 1, karmasiklik: 'basit' }, { kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'basit' }] });
    if (r.tur !== 'kart') throw new Error('kart bekleniyordu');
    const kart = k.oneri.kart(r.oneriId);
    expect(kart.veri).toMatchObject({ satirlar: [{ kalem: 'yeni_sayfa' }] });
    expect(kart.kanitOzeti).toContain('1 kalem bakım kapsamında');
  });

  it('kapsam çıkarımı bakım işaretini ve şablon soruyu ekler', async () => {
    k = kapsamliKur({ cikar: async () => ({ tur: 'kapsam', atilanAdet: 0, sorular: [], kalemler: [
      { kalem: 'hata_duzeltme', adet: 1, karmasiklik: 'basit', kanit: 'hata' },
      { kalem: 'hata_duzeltme', adet: 1, karmasiklik: 'yuksek', kanit: 'hata' },
    ] }) });
    const r = await k.servis.kapsam({ musteriId: MUSTERI, metin: 'hata' });
    if (r.tur !== 'kapsam') throw new Error('kapsam bekleniyordu');
    expect(r.kalemler.map((x) => x.bakimKapsaminda)).toEqual([true, false]);
    expect(r.sorular).toEqual(['Hata düzeltme: bakım kapsamı orta karmaşıklığa kadar; talep bu düzeyde karşılanabilir mi?']);
  });
});
