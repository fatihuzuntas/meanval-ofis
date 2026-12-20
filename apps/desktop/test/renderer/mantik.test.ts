import { IntakeTaslakGorunumuSemasi, type IntakeTaslakGorunumu } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { alanTuru, degerCoz } from '../../src/renderer/sekmeler/formCoz.js';
import { baslangicOdemeEksikMi, degerMetni, musteriOner, slugOner, taksitSatirlari } from '../../src/renderer/sekmeler/intakeYardimci.js';
import { teslimKayitlari, teslimOzeti } from '../../src/renderer/sekmeler/teslimDurumu.js';
import { bosTaslak, doluTaslak, olay, sahteKopru } from './yardimci.js';

const SEMA = { safeParse: (d: unknown) => (typeof d === 'number' ? { success: true as const, data: d } : { success: false as const }) };

describe('RpcIstemcisi modRev bekçisi', () => {
  it('eski modRev yanıtı atılır (null)', async () => {
    const kopru = sahteKopru({ x: () => 1 });
    const i = new RpcIstemcisi(kopru);
    kopru.modRev = 3;
    expect((await i.cagir('x', {}, SEMA))?.ok).toBe(true);
    kopru.modRev = 2;
    expect(await i.cagir('x', {}, SEMA)).toBeNull();
    expect(i.modRev).toBe(3);
  });

  it('revizyon artınca dinleyici uyarılır; ilk görülen değer artış sayılmaz', async () => {
    const kopru = sahteKopru({ x: () => 1 });
    const i = new RpcIstemcisi(kopru);
    const gorulen: number[] = [];
    i.modRevDinle((r) => gorulen.push(r));
    await i.cagir('x', {}, SEMA);
    expect(gorulen).toEqual([]);
    kopru.modRev = 1;
    await i.cagir('x', {}, SEMA);
    expect(gorulen).toEqual([1]);
    expect(i.kabulEt(0)).toBe(false);
  });

  it('şemaya uymayan yanıt yanit_gecersiz olur', async () => {
    const i = new RpcIstemcisi(sahteKopru({ x: () => 'metin' }));
    expect(await i.cagir('x', {}, SEMA)).toMatchObject({ ok: false, kod: 'yanit_gecersiz' });
  });
});

describe('taslak yardımcıları', () => {
  it('başlangıç ya da ödeme planı dolu değilse eksik rozeti gerekir', () => {
    expect(baslangicOdemeEksikMi(bosTaslak())).toBe(true);
    const t = doluTaslak();
    expect(baslangicOdemeEksikMi(t)).toBe(true);
    t.baslangic = { deger: '2026-12-01', kaynak: 'kullanici', durum: 'dolu' };
    t.odemePlani = { deger: [{ key: 'a', tutarKurus: 100, paraBirimi: 'TRY', vade: null, aciklama: null }], kaynak: 'kullanici', durum: 'dolu' };
    expect(baslangicOdemeEksikMi(t)).toBe(false);
    expect(taksitSatirlari(t)[0]?.vade).toBe('Vade belirsiz');
  });

  it('dolu ama değeri süzülmüş alan "Gizli" görünür', () => {
    expect(degerMetni('musteriAd', { deger: null, durum: 'dolu' })).toBe('Gizli');
    expect(degerMetni('musteriAd', { deger: null, durum: 'sonra' })).toBe('—');
    expect(degerMetni('fiyat', { deger: { tutarKurus: 100, paraBirimi: 'TRY' }, durum: 'dolu' })).toContain('1,00');
  });

  // Canlı tur 3: kayıt modunda dolu ama gizli alan (host `gizli: true`) "Gizli" görünür, eksik rozeti çıkmaz.
  it('kayıt görünümündeki gizli dolu başlangıç ve ödeme planı eksik sayılmaz', () => {
    const t: IntakeTaslakGorunumu = bosTaslak();
    t.baslangic = { deger: null, kaynak: 'kullanici', durum: 'dolu', gizli: true };
    t.odemePlani = { deger: null, kaynak: 'kullanici', durum: 'dolu', gizli: true };
    expect(IntakeTaslakGorunumuSemasi.safeParse(t).success).toBe(true);
    expect(baslangicOdemeEksikMi(t)).toBe(false);
    expect(degerMetni('baslangic', t.baslangic)).toBe('Gizli');
    expect(taksitSatirlari(t)).toEqual([]);
  });

  it('slug ve müşteri önerisi', () => {
    expect(slugOner('Örnek Çiğ Köfte Ltd.')).toBe('ornek-cig-kofte-ltd');
    expect(musteriOner(doluTaslak())).toEqual({ tur: 'yeni', slug: 'ornek-tekstil' });
    const t = doluTaslak();
    t.mevcutMusteri = { deger: true, kaynak: 'kullanici', durum: 'dolu' };
    t.customerId = { deger: '123e4567-e89b-42d3-a456-426614174000', kaynak: 'kullanici', durum: 'dolu' };
    expect(musteriOner(t)).toEqual({ tur: 'mevcut', id: '123e4567-e89b-42d3-a456-426614174000' });
  });
});

describe('form çözümleme', () => {
  it('ödeme planı satırları taksite çevrilir; hatalı satır reddedilir', () => {
    const c = degerCoz('odemePlani', '5.000,00 ; 2026-12-01 ; peşin\n2500 ; - ', 'TRY');
    expect(c.ok).toBe(true);
    if (c.ok) expect(c.deger).toEqual([
      { key: 'taksit-1', tutarKurus: 500000, paraBirimi: 'TRY', vade: '2026-12-01', aciklama: 'peşin' },
      { key: 'taksit-2', tutarKurus: 250000, paraBirimi: 'TRY', vade: null, aciklama: null },
    ]);
    expect(degerCoz('odemePlani', 'x ; 2026-12-01', 'TRY').ok).toBe(false);
    expect(degerCoz('odemePlani', '100 ; 1 Aralık', 'TRY').ok).toBe(false);
    expect(degerCoz('baslangic', '1.12.2026', 'TRY').ok).toBe(false);
    expect(alanTuru('olmayanAlan')).toBe('yok');
  });
});

describe('teslim durumları', () => {
  it('son olay durumu belirler; dört ayrı durum', () => {
    const k = teslimKayitlari([
      olay('notification.queued', { outboxId: 'a' }),
      olay('notification.sent', { outboxId: 'a' }),
      olay('notification.queued', { outboxId: 'b' }),
      olay('notification.retry', { outboxId: 'b', sayi: 2, tur: 'zaman_asimi' }),
      olay('notification.queued', { outboxId: 'c' }),
      olay('notification.failed', { outboxId: 'c' }),
      olay('notification.queued', { outboxId: 'd' }),
      olay('gorev.olustu'),
    ]);
    expect(teslimOzeti(k)).toEqual({ hazirlandi: 1, gonderildi: 1, belirsiz: 1, basarisiz: 1 });
    expect(k.find((x) => x.outboxId === 'b')).toMatchObject({ sayi: 2, tur: 'zaman_asimi' });
  });
});
