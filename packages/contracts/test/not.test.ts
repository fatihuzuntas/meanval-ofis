import { describe, expect, it } from 'vitest';
import {
  KISISEL_METOTLAR, MetodSemasi, NotAtaParamsSemasi, NotErteleParamsSemasi, NotKaydetParamsSemasi, NotListeSonucuSemasi, SONUC_SOZLESMELERI,
} from '../src/index.js';

const ID = '11111111-1111-4111-8111-111111111111';

describe('not sözleşmeleri', () => {
  it('not.* metotları kişisel sayılır ve sınıflı sonuç sözleşmesi taşır', () => {
    for (const m of ['not.liste', 'not.kaydet', 'not.sil', 'not.tamamla', 'not.ertele', 'not.kopyala', 'not.ataOnizle', 'not.ata'] as const) {
      expect(MetodSemasi.safeParse(m).success, m).toBe(true);
      expect(KISISEL_METOTLAR.has(m), m).toBe(true);
      expect(SONUC_SOZLESMELERI[m]?.adIcermez, m).toBe(false);
    }
  });

  it('güncelleme revizyonsuz, saatli vadesiz ve fazladan alanlı reddedilir', () => {
    const ok = { tur: 'not', sinif: 'ozel', baslik: 'x' };
    expect(NotKaydetParamsSemasi.safeParse(ok).success).toBe(true);
    expect(NotKaydetParamsSemasi.safeParse({ ...ok, id: ID }).success).toBe(false);
    expect(NotKaydetParamsSemasi.safeParse({ ...ok, vadeSaati: '10:00' }).success).toBe(false);
    expect(NotKaydetParamsSemasi.safeParse({ ...ok, vade: '2026-11-22', vadeSaati: '25:00' }).success).toBe(false);
    expect(NotKaydetParamsSemasi.safeParse({ ...ok, sinif: 'is' }).success).toBe(false);
    expect(NotKaydetParamsSemasi.safeParse({ ...ok, ek: 1 }).success).toBe(false);
  });

  it('not.ertele yalnız {id, revizyon, vade} kabul eder', () => {
    const g = { id: ID, revizyon: 3, vade: '2026-11-25' };
    expect(NotErteleParamsSemasi.safeParse(g).success).toBe(true);
    for (const kotu of [
      { ...g, baslik: 'x' }, { ...g, vadeSaati: '10:00' }, { ...g, govde: 'y' }, { ...g, revizyon: 0 }, { ...g, vade: '2026-02-30' },
      { ...g, vade: '25-11-2026' }, { id: ID, vade: g.vade }, { ...g, id: 'x' },
    ]) expect(NotErteleParamsSemasi.safeParse(kotu).success, JSON.stringify(kotu)).toBe(false);
  });

  it('atama onayı base64url hash ister (64 hex redact tarafından maskelenir)', () => {
    const g = { id: ID, calisanId: 'c1' };
    expect(NotAtaParamsSemasi.safeParse({ ...g, onizlemeHash: 'a'.repeat(43) }).success).toBe(true);
    expect(NotAtaParamsSemasi.safeParse({ ...g, onizlemeHash: 'a'.repeat(64) }).success).toBe(false);
  });

  it('liste sonucunda sınıfsız düz metin kabul edilmez', () => {
    const oge = {
      id: ID, kaynak: 'yerel', tur: 'not', sinif: 'ozel', durum: 'acik', revizyon: 1, vade: null, vadeSaati: null,
      atandi: false, atanabilir: true, baslik: { sinif: 'ozel', deger: 'x' }, govde: { sinif: 'ozel', deger: '' },
    };
    expect(NotListeSonucuSemasi.safeParse({ ogeler: [oge] }).success).toBe(true);
    expect(NotListeSonucuSemasi.safeParse({ ogeler: [{ ...oge, baslik: 'düz' }] }).success).toBe(false);
  });

  it('takvim günü doğrulaması girdide (kaydet/ertele) var, liste çıktısında yok', () => {
    const ok = { tur: 'yapilacak', sinif: 'ozel', baslik: 'x' };
    for (const vade of ['2026-11-24', '2024-02-29', null]) expect(NotKaydetParamsSemasi.safeParse({ ...ok, vade }).success, String(vade)).toBe(true);
    for (const vade of ['2025-13-01', '2026-02-30', '2026-02-29', '2026-11-31', '2026-00-10']) {
      expect(NotKaydetParamsSemasi.safeParse({ ...ok, vade }).success, vade).toBe(false);
      expect(NotErteleParamsSemasi.safeParse({ id: ID, revizyon: 1, vade }).success, vade).toBe(false);
    }
    // Kasadaki eski bozuk satır listeyi tümden düşürmesin: çıktı şeması yalnız biçimi denetler.
    const oge = {
      id: ID, kaynak: 'yerel', tur: 'yapilacak', sinif: 'ozel', durum: 'acik', revizyon: 1, vade: '2025-13-01', vadeSaati: null,
      atandi: false, atanabilir: true, baslik: { sinif: 'ozel', deger: 'x' }, govde: { sinif: 'ozel', deger: '' },
    };
    expect(NotListeSonucuSemasi.safeParse({ ogeler: [oge] }).success).toBe(true);
  });
});
