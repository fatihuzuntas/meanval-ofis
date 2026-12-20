import { describe, expect, it } from 'vitest';
import {
  DEFTER_METOTLARI, DefterKaydetParamsSemasi, DefterListeParamsSemasi, DefterSatiriSemasi, KISISEL_METOTLAR, MetodSemasi,
} from '../src/index.js';

const ID = '11111111-1111-4111-8111-111111111111';

describe('defter sözleşmeleri', () => {
  it('defter.* metotları kayıtlı, kişisel sayılmaz', () => {
    for (const m of DEFTER_METOTLARI) {
      expect(MetodSemasi.safeParse(m).success, m).toBe(true);
      expect(KISISEL_METOTLAR.has(m), m).toBe(false);
    }
  });

  it('güncelleme revizyonsuz, bilinmeyen tür, eksik zorunlu alan ve fazladan alan reddedilir', () => {
    const ok = { projeId: 'lig', zaman: 1, baslik: 'Sunucu', girdi: { tur: 'sunucu', panelId: 'p', asama: 'planlandi' } };
    expect(DefterKaydetParamsSemasi.safeParse(ok).success).toBe(true);
    expect(DefterKaydetParamsSemasi.safeParse({ ...ok, id: ID }).success).toBe(false);
    expect(DefterKaydetParamsSemasi.safeParse({ ...ok, id: ID, revizyon: 1 }).success).toBe(true);
    expect(DefterKaydetParamsSemasi.safeParse({ ...ok, girdi: { tur: 'fatura' } }).success).toBe(false);
    expect(DefterKaydetParamsSemasi.safeParse({ ...ok, girdi: { tur: 'sunucu', panelId: 'p', asama: 'kapali' } }).success).toBe(false);
    expect(DefterKaydetParamsSemasi.safeParse({ ...ok, baslik: '  ' }).success).toBe(false);
    expect(DefterKaydetParamsSemasi.safeParse({ ...ok, ek: 1 }).success).toBe(false);
    const oturum = { tur: 'arayuz_oturumu', saglayici: 'claude', arayuz: 'claude-desktop', konu: 'Tasarım' };
    expect(DefterKaydetParamsSemasi.safeParse({ ...ok, girdi: oturum }).success).toBe(true);
    expect(DefterKaydetParamsSemasi.safeParse({ ...ok, girdi: { ...oturum, arayuz: 'cursor' } }).success).toBe(false);
  });

  it('liste limiti 1–500', () => {
    expect(DefterListeParamsSemasi.safeParse({ projeId: 'p', limit: 500 }).success).toBe(true);
    expect(DefterListeParamsSemasi.safeParse({ projeId: 'p', limit: 501 }).success).toBe(false);
    expect(DefterListeParamsSemasi.safeParse({ projeId: 'p', limit: 0 }).success).toBe(false);
  });

  it('satır içeriği otomatik ve elle türleri ayırt eder', () => {
    const taban = { id: 'oto:git_ilk:p', kaynak: 'otomatik', zaman: 1, baslik: null, revizyon: null };
    expect(DefterSatiriSemasi.safeParse({ ...taban, icerik: { tur: 'git_ilk' } }).success).toBe(true);
    expect(DefterSatiriSemasi.safeParse({ ...taban, icerik: { tur: 'not', metin: 'x' } }).success).toBe(true);
    expect(DefterSatiriSemasi.safeParse({ ...taban, icerik: { tur: 'bilinmez' } }).success).toBe(false);
  });
});
