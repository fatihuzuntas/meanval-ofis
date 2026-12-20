import { OneriGirdisiSemasi, type FaturaBelgeTuru, type FaturaEylemi, type OneriGirdisi } from '@ofis/contracts';
import { kurusaCevir } from '../../ortak/bicim.js';

export interface FaturaFormDegerleri {
  belgeTuru: FaturaBelgeTuru; belgeNo: string; tarih: string; ettn: string; kdvOrani: string; kdvTutar: string;
  gerekce: string; not: string; ekOdemeIdleri: string[];
}
export const BOS_FATURA_FORMU: FaturaFormDegerleri = {
  belgeTuru: 'e_arsiv', belgeNo: '', tarih: '', ettn: '', kdvOrani: '', kdvTutar: '', gerekce: '', not: '', ekOdemeIdleri: [],
};
export const FATURA_EYLEM_ETIKETLERI: Record<FaturaEylemi, string> = {
  showcase_fatura_taslak: 'Fatura taslağı hazırla', showcase_fatura_gerekmez: 'Fatura gerekmez',
  showcase_fatura_gerekmez_kaldir: 'Muafiyeti kaldır', showcase_fatura_kesildi: 'Fatura kesildi', showcase_fatura_iptal: 'Faturayı iptal et',
  showcase_fatura_toplu_gerekmez: 'Hepsini "fatura gerekmez" işaretle',
};
/** Toplu kartın önerilen gerekçesi (Kullanıcı düzenleyebilir). */
export const TOPLU_GEREKCE = 'Geçmiş ödeme; fatura kesilmedi.';
export function faturaGirdisi(eylem: FaturaEylemi, d: FaturaFormDegerleri): { ok: true; girdi: OneriGirdisi } | { ok: false; hata: string } {
  let ham: unknown;
  switch (eylem) {
    case 'showcase_fatura_taslak': ham = { eylem, belgeTuru: d.belgeTuru, ekOdemeIdleri: d.ekOdemeIdleri, not: d.not.trim() || null }; break;
    case 'showcase_fatura_gerekmez': case 'showcase_fatura_iptal': case 'showcase_fatura_toplu_gerekmez': ham = { eylem, gerekce: d.gerekce.trim() }; break;
    case 'showcase_fatura_gerekmez_kaldir': ham = { eylem }; break;
    case 'showcase_fatura_kesildi': {
      // KDV alanları yalnız bu formda görünür; diğer eylemlerde gizli kalan değer engel olmaz.
      const oran = d.kdvOrani.trim().replace(',', '.');
      const bp = oran === '' ? null : /^\d{1,3}(\.\d{1,2})?$/.test(oran) ? Math.round(Number(oran) * 100) : NaN;
      const kdv = d.kdvTutar.trim() === '' ? null : kurusaCevir(d.kdvTutar);
      if (d.kdvTutar.trim() !== '' && kdv === null) return { ok: false, hata: 'Geçerli bir KDV tutarı gir.' };
      ham = { eylem, belgeTuru: d.belgeTuru, belgeNo: d.belgeNo.trim().toLocaleUpperCase('en-US'), tarih: d.tarih, ettn: d.ettn.trim() || null, kdvOraniBp: bp, kdvKurus: kdv };
      break;
    }
  }
  const s = OneriGirdisiSemasi.safeParse(ham);
  return s.success ? { ok: true, girdi: s.data } : { ok: false, hata: 'Alanları kontrol et; gerekçe en az 3 karakter olmalı, belge numarası ve ETTN geçerli biçimde girilmeli.' };
}
