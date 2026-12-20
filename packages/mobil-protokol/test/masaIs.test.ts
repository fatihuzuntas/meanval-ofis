// Masaüstü görevi yükleri (Faz 5): is.durdur, is.liste, kota.ozet şemaları, sınıf ve birleşim anahtarı.
import { describe, expect, it } from 'vitest';
import {
  birlesimHamAnahtari,
  CANLI_TURLER,
  IS_YANIT_SINIRI,
  kimlikUret,
  MacYukSemasi,
  TERMINAL_ARAC_AD_EN_COK,
  TERMINAL_SATIR_EN_COK,
  TERMINAL_SIRADA_EN_COK,
  TelYukSemasi,
  TUR_SINIFI,
  type MacYuk,
} from '../src/index.js';

const ID = kimlikUret();
const soru = { sorular: [{ soru: 'Hangisi?', coklu: false, secenekler: [{ etiket: 'A' }] }] };
const isSatiri = { gorevId: 'g1', asama: 'calisiyor', gizli: false, olusturuldu: 1, guncellendi: 2 };
const pencere = { ad: '5 saat', kullanim: 0.4, sifirlanma: 1000 };
const hesap = { id: 'claude-1', saglayici: 'claude', saglik: 'iyi', limitBitis: null, bayat: false, pencereler: [pencere] };

describe('is.durdur', () => {
  it.each([
    { tur: 'is.durdur', islemId: ID, gorevId: 'g1' },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g'.repeat(64), metin: 'Şunu yap' },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g1', metin: 'x'.repeat(IS_YANIT_SINIRI) },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g1', kosul: { acikArac: 123 } },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g1', kosul: { dongu: true, acikArac: 0 } },
  ])('kabul: %j', (y) => {
    expect(TelYukSemasi.safeParse(y).success).toBe(true);
  });

  it.each([
    { tur: 'is.durdur', islemId: ID, gorevId: '' },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g'.repeat(65) },
    { tur: 'is.durdur', islemId: 'kisa', gorevId: 'g1' },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g1', metin: '   ' },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g1', metin: 'x'.repeat(IS_YANIT_SINIRI + 1) },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g1', kosul: {} },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g1', kosul: { dongu: false } },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g1', kosul: { acikArac: -1 } },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g1', kosul: { sirada: 1 } },
    { tur: 'is.durdur', islemId: ID, gorevId: 'g1', fazla: 1 },
  ])('red: %j', (y) => {
    expect(TelYukSemasi.safeParse(y).success).toBe(false);
  });

  it('metin kırpılır; sınıf anlik', () => {
    expect(TelYukSemasi.parse({ tur: 'is.durdur', islemId: ID, gorevId: 'g1', metin: '  dur  ' })).toMatchObject({ metin: 'dur' });
    expect(TUR_SINIFI['is.durdur']).toBe('anlik');
  });
});

describe('is.liste', () => {
  const liste = (isler: unknown[]) => ({ tur: 'is.liste', modRev: 0, rev: 3, isler });

  it('yalın, dolu ve gizli satır kabul edilir', () => {
    const dolu = {
      ...isSatiri, baslik: 'Başlık', projeId: 'ai-ofis', adimlar: [{ calisanId: 'fable', durum: 'calisiyor' }],
      ozet: 'x'.repeat(1000), soru,
    };
    expect(MacYukSemasi.safeParse(liste([])).success).toBe(true);
    expect(MacYukSemasi.safeParse(liste([isSatiri, dolu, { ...isSatiri, gizli: true }])).success).toBe(true);
    expect(MacYukSemasi.safeParse(liste(Array.from({ length: 30 }, () => isSatiri))).success).toBe(true);
  });

  it.each([
    { ...isSatiri, fazla: 1 },
    { ...isSatiri, asama: 'bilinmiyor' },
    { ...isSatiri, gizli: undefined },
    { ...isSatiri, gorevId: '' },
    { ...isSatiri, baslik: 'x'.repeat(201) },
    { ...isSatiri, ozet: 'x'.repeat(1001) },
    { ...isSatiri, projeId: '-kotu' },
    { ...isSatiri, olusturuldu: -1 },
    { ...isSatiri, guncellendi: 1.5 },
    { ...isSatiri, adimlar: Array.from({ length: 21 }, () => ({ calisanId: 'a', durum: 'x' })) },
    { ...isSatiri, adimlar: [{ calisanId: 'a', durum: 'x'.repeat(41) }] },
    { ...isSatiri, soru: { sorular: [] } },
  ])('satır red: %j', (satir) => {
    expect(MacYukSemasi.safeParse(liste([satir])).success).toBe(false);
  });

  it('31 satır ve bilinmeyen üst alan reddedilir', () => {
    expect(MacYukSemasi.safeParse(liste(Array.from({ length: 31 }, () => isSatiri))).success).toBe(false);
    expect(MacYukSemasi.safeParse({ ...liste([]), fazla: 1 }).success).toBe(false);
    expect(MacYukSemasi.safeParse({ tur: 'is.liste', modRev: 0, isler: [] }).success).toBe(false);
  });
});

describe('kota.ozet', () => {
  const ozet = (hesaplar: unknown[]) => ({ tur: 'kota.ozet', modRev: 0, rev: 1, guncellendi: 5, hesaplar });

  it('kabul: boş, dolu, null alanlar ve grup', () => {
    expect(MacYukSemasi.safeParse(ozet([])).success).toBe(true);
    const tam = { ...hesap, limitBitis: 9, pencereler: [pencere, { ad: 'hafta', kullanim: null, sifirlanma: null, grup: 'opus' }] };
    expect(MacYukSemasi.safeParse(ozet([hesap, tam, { ...hesap, saglayici: 'agy', pencereler: [] }])).success).toBe(true);
    expect(MacYukSemasi.safeParse(ozet(Array.from({ length: 20 }, () => hesap))).success).toBe(true);
  });

  it.each([
    { ...hesap, fazla: 1 },
    { ...hesap, etiket: 'kullanici@ornek.com' },
    { ...hesap, id: '' },
    { ...hesap, saglayici: 'gemini' },
    { ...hesap, saglik: 'x'.repeat(41) },
    { ...hesap, bayat: 'hayir' },
    { ...hesap, limitBitis: 1.5 },
    { ...hesap, pencereler: Array.from({ length: 13 }, () => pencere) },
    { ...hesap, pencereler: [{ ...pencere, kullanim: -0.1 }] },
    { ...hesap, pencereler: [{ ...pencere, ad: 'x'.repeat(65) }] },
    { ...hesap, pencereler: [{ ...pencere, fazla: 1 }] },
  ])('hesap red: %j', (h) => {
    expect(MacYukSemasi.safeParse(ozet([h])).success).toBe(false);
  });

  it('21 hesap ve eksik guncellendi reddedilir', () => {
    expect(MacYukSemasi.safeParse(ozet(Array.from({ length: 21 }, () => hesap))).success).toBe(false);
    expect(MacYukSemasi.safeParse({ tur: 'kota.ozet', modRev: 0, rev: 1, hesaplar: [] }).success).toBe(false);
  });
});

describe('sınıf ve birleşim', () => {
  it('is.liste ve kota.ozet durum sınıfında, birleşir, canlı değil', () => {
    expect(TUR_SINIFI['is.liste']).toBe('durum');
    expect(TUR_SINIFI['kota.ozet']).toBe('durum');
    const l: MacYuk = MacYukSemasi.parse({ tur: 'is.liste', modRev: 0, rev: 1, isler: [] });
    const k: MacYuk = MacYukSemasi.parse({ tur: 'kota.ozet', modRev: 0, rev: 1, guncellendi: 0, hesaplar: [] });
    expect(birlesimHamAnahtari(l)).toBe('masa');
    expect(birlesimHamAnahtari(k)).toBe('kota');
    expect(CANLI_TURLER.has('is.liste')).toBe(false);
    expect(CANLI_TURLER.has('kota.ozet')).toBe(false);
    expect([...CANLI_TURLER]).toEqual(['is.olay', 'terminal.ekran']);
  });
});

describe('is.yanitla gordu', () => {
  const yanit = { tur: 'is.yanitla', islemId: ID, gorevId: 'g1', metin: 'Devam' } as const;

  it('isteğe bağlı negatif olmayan tamsayı; alansız eski yük geçerli', () => {
    expect(TelYukSemasi.parse(yanit)).toEqual(yanit);
    expect(TelYukSemasi.parse({ ...yanit, gordu: 0 })).toEqual({ ...yanit, gordu: 0 });
    for (const gordu of [-1, 1.5, '2', null]) expect(TelYukSemasi.safeParse({ ...yanit, gordu }).success).toBe(false);
  });
});

describe('is.liste terminaller', () => {
  const termId = '11111111-1111-4111-8111-111111111111';
  const satir = { termId, durum: 'calisiyor', gizli: false, hedefTur: 'proje', projeId: 'ai-ofis', uzaktan: true, olusturuldu: 1, guncellendi: 2 };
  const liste = (terminaller?: unknown[]) => ({ tur: 'is.liste', modRev: 0, rev: 1, isler: [], ...(terminaller === undefined ? {} : { terminaller }) });

  it('terminallersiz eski yük, geçerli, gizli, kişisel ve biten satır kabul', () => {
    expect(MacYukSemasi.safeParse(liste()).success).toBe(true);
    expect(MacYukSemasi.safeParse(liste([])).success).toBe(true);
    const gizli = { termId, durum: 'onayBekliyor', gizli: true, uzaktan: false, olusturuldu: 1, guncellendi: 2 };
    const kisisel = { termId, durum: 'calisiyor', gizli: false, hedefTur: 'kisisel', uzaktan: true, olusturuldu: 1, guncellendi: 2 };
    const biten = { ...satir, durum: 'kesildi', uzaktan: false };
    expect(MacYukSemasi.safeParse(liste([satir, gizli, kisisel, biten])).success).toBe(true);
    expect(MacYukSemasi.safeParse(liste(Array.from({ length: TERMINAL_SATIR_EN_COK }, () => satir))).success).toBe(true);
  });

  it('yanitBekliyor ve geçerli adres kabul, geçersiz/gizli/biten satırda adres red', () => {
    const adres = 'https://claude.ai/code/session_AbCd1234Ef';
    expect(MacYukSemasi.safeParse(liste([{ ...satir, durum: 'yanitBekliyor', adres }])).success).toBe(true);
    expect(MacYukSemasi.safeParse(liste([{ ...satir, adres }])).success).toBe(true);
    for (const kotu of ['http://claude.ai/code/session_AbCd1234Ef', 'https://claude.ai/code/session_kisa', 'https://example.com/code/session_AbCd1234Ef']) {
      expect(MacYukSemasi.safeParse(liste([{ ...satir, adres: kotu }])).success).toBe(false);
    }
    const gizli = { termId, durum: 'yanitBekliyor', gizli: true, uzaktan: false, olusturuldu: 1, guncellendi: 2 };
    expect(MacYukSemasi.safeParse(liste([gizli])).success).toBe(true);
    expect(MacYukSemasi.safeParse(liste([{ ...gizli, adres }])).success).toBe(false);
    expect(MacYukSemasi.safeParse(liste([{ ...satir, durum: 'bitti', uzaktan: false, adres }])).success).toBe(false);
  });

  it.each([
    { ...satir, fazla: 1 },
    { ...satir, baslik: 'Soru' },
    { ...satir, termId: 'kisa' },
    { ...satir, durum: 'bilinmiyor' },
    { ...satir, gizli: true, hedefTur: undefined, uzaktan: false },
    { termId, durum: 'calisiyor', gizli: true, projeId: 'ai-ofis', uzaktan: false, olusturuldu: 1, guncellendi: 2 },
    { termId, durum: 'calisiyor', gizli: true, uzaktan: true, olusturuldu: 1, guncellendi: 2 },
    { ...satir, durum: 'bitti' },
    { ...satir, hedefTur: 'kisisel' },
    { ...satir, olusturuldu: -1 },
  ])('satır red: %j', (t) => {
    expect(MacYukSemasi.safeParse(liste([t])).success).toBe(false);
  });

  it('meşgul alanları: canlı satırda kabul, gizli/biten satırda ve sınır dışında red', () => {
    const mesgul = { sonOlay: 5, acikArac: { ad: 'Bash', baslangic: 3 }, sirada: 2, dongu: true, teslimSorunu: true };
    expect(MacYukSemasi.safeParse(liste([{ ...satir, ...mesgul }])).success).toBe(true);
    expect(MacYukSemasi.safeParse(liste([satir])).success).toBe(true);
    const gizli = { termId, durum: 'calisiyor', gizli: true, uzaktan: false, olusturuldu: 1, guncellendi: 2 };
    for (const [ad, deger] of Object.entries(mesgul)) {
      expect(MacYukSemasi.safeParse(liste([{ ...gizli, [ad]: deger }])).success).toBe(false);
      expect(MacYukSemasi.safeParse(liste([{ ...satir, durum: 'bitti', uzaktan: false, [ad]: deger }])).success).toBe(false);
      expect(MacYukSemasi.safeParse(liste([{ ...satir, durum: 'kesildi', uzaktan: false, [ad]: deger }])).success).toBe(false);
    }
    for (const kotu of [
      { sirada: 0 }, { sirada: TERMINAL_SIRADA_EN_COK + 1 }, { sirada: 1.5 },
      { acikArac: { ad: '', baslangic: 1 } }, { acikArac: { ad: 'a'.repeat(TERMINAL_ARAC_AD_EN_COK + 1), baslangic: 1 } },
      { acikArac: { ad: 'Bash', baslangic: 1, fazla: 1 } }, { dongu: false }, { teslimSorunu: false }, { sonOlay: -1 },
    ]) {
      expect(MacYukSemasi.safeParse(liste([{ ...satir, ...kotu }])).success).toBe(false);
    }
  });

  it(`${TERMINAL_SATIR_EN_COK + 1} satır reddedilir`, () => {
    expect(MacYukSemasi.safeParse(liste(Array.from({ length: TERMINAL_SATIR_EN_COK + 1 }, () => satir))).success).toBe(false);
  });
});
