import { describe, expect, it } from 'vitest';
import { MacCercevesiSemasi, MacSonucParamsSemasi, MetodSemasi } from '../src/index.js';

describe('bildirim sözleşmesi', () => {
  it('metotlar kayıtlı', () => {
    expect(MetodSemasi.safeParse('bildirim.abone').success).toBe(true);
    expect(MetodSemasi.safeParse('bildirim.macSonuc').success).toBe(true);
  });

  it('itme çerçevesi kapalı küme ve sıkı', () => {
    const iyi = { tur: 'bildirim.mac', yuk: { outboxId: 'o', tur: 'hatirlatma', dilim: 'sabah', eylemler: ['aldim', 'ertele'] } };
    expect(MacCercevesiSemasi.safeParse(iyi).success).toBe(true);
    expect(MacCercevesiSemasi.safeParse({ tur: 'bildirim.macKapat', yuk: { outboxId: 'o' } }).success).toBe(true);
    for (const yuk of [
      { outboxId: 'o', tur: 'hatirlatma', dilim: 'aspirin', eylemler: [] },
      { outboxId: 'o', tur: 'serbest', eylemler: [] },
      { outboxId: 'o', tur: 'vade', eylemler: ['aldim', 'aldim'] },
      { outboxId: 'o', tur: 'vade', eylemler: ['sil'] },
      { outboxId: 'o', tur: 'vade', eylemler: [], ekstra: true },
      { outboxId: '', tur: 'vade', eylemler: [] },
    ]) {
      expect(MacCercevesiSemasi.safeParse({ tur: 'bildirim.mac', yuk }).success).toBe(false);
    }
  });

  it('macSonuc: ya gosterildi ya yanit', () => {
    expect(MacSonucParamsSemasi.safeParse({ outboxId: 'o', gosterildi: true }).success).toBe(true);
    expect(MacSonucParamsSemasi.safeParse({ outboxId: 'o', yanit: 'ertele' }).success).toBe(true);
    expect(MacSonucParamsSemasi.safeParse({ outboxId: 'o', gosterildi: false }).success).toBe(false);
    expect(MacSonucParamsSemasi.safeParse({ outboxId: 'o', gosterildi: true, yanit: 'aldim' }).success).toBe(false);
    expect(MacSonucParamsSemasi.safeParse({ outboxId: 'o' }).success).toBe(false);
  });

  it('onay_bekliyor ve gorev_bitti türleri kabul edilir', () => {
    for (const tur of ['onay_bekliyor', 'gorev_bitti']) {
      expect(MacCercevesiSemasi.safeParse({ tur: 'bildirim.mac', yuk: { outboxId: 'o', tur, eylemler: [] } }).success).toBe(true);
    }
  });
});
