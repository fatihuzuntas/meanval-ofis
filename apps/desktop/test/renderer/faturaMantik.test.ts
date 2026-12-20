import { describe, expect, it } from 'vitest';
import { BOS_FATURA_FORMU, faturaGirdisi } from '../../src/renderer/sekmeler/onay/faturaMantik.js';
describe('fatura girdisi', () => {
  it('belge numarasını normalize eder ve KDV tutarını kuruşa çevirir', () => {
    expect(faturaGirdisi('showcase_fatura_kesildi', { ...BOS_FATURA_FORMU, belgeNo: '  abc-123  ', tarih: '2026-11-25', kdvOrani: '20', kdvTutar: '1.234,50' })).toEqual({ ok: true, girdi: { eylem: 'showcase_fatura_kesildi', belgeTuru: 'e_arsiv', belgeNo: 'ABC-123', tarih: '2026-11-25', ettn: null, kdvOraniBp: 2000, kdvKurus: 123450 } });
  });
  it('geçersiz numara, ETTN ve gerekçeyi reddeder', () => {
    expect(faturaGirdisi('showcase_fatura_kesildi', { ...BOS_FATURA_FORMU, belgeNo: 'x!', tarih: '2026-11-25', ettn: 'yanlis' }).ok).toBe(false);
    expect(faturaGirdisi('showcase_fatura_iptal', { ...BOS_FATURA_FORMU, gerekce: 'az' }).ok).toBe(false);
  });
  it('gizli kalan hatalı KDV değeri iptal ve gerekmez eylemlerini engellemez', () => {
    const d = { ...BOS_FATURA_FORMU, kdvTutar: '1,2,3', kdvOrani: 'x', gerekce: 'Belge yeniden düzenlenecek' };
    expect(faturaGirdisi('showcase_fatura_iptal', d)).toEqual({ ok: true, girdi: { eylem: 'showcase_fatura_iptal', gerekce: 'Belge yeniden düzenlenecek' } });
    expect(faturaGirdisi('showcase_fatura_gerekmez', d).ok).toBe(true);
    expect(faturaGirdisi('showcase_fatura_kesildi', { ...d, belgeNo: 'A1', tarih: '2026-11-25' })).toEqual({ ok: false, hata: 'Geçerli bir KDV tutarı gir.' });
  });
  it('muafiyeti kaldırma ve çok alacaklı taslağı üretir', () => {
    expect(faturaGirdisi('showcase_fatura_gerekmez_kaldir', BOS_FATURA_FORMU)).toEqual({ ok: true, girdi: { eylem: 'showcase_fatura_gerekmez_kaldir' } });
    expect(faturaGirdisi('showcase_fatura_taslak', { ...BOS_FATURA_FORMU, ekOdemeIdleri: ['11111111-1111-4111-8111-111111111111'], not: ' not ' }).ok).toBe(true);
  });
});
