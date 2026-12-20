import { describe, expect, it } from 'vitest';
import {
  GOREV_HATA_KODLARI, GOREV_YANIT_SINIRI, GorevMesajParamsSemasi, GorevMesajSonucuSemasi,
  GorevYanitlaParamsSemasi, GorevYonlendirParamsSemasi, GorevYonlendirSonucuSemasi,
} from '../src/gorev.js';
import { KosuOlayiSemasi, TasiyiciYetenekleriSemasi } from '../src/kosu.js';
import { OlaySemasi } from '../src/olaylar.js';
import { MetodSemasi, SONUC_SOZLESMELERI } from '../src/rpc.js';

const YETENEK_TABANI = {
  kosuIciOnay: true,
  aracOlaylari: true,
  resume: true,
  usage: true,
  kotaYuzdesi: true,
  osSandbox: false,
};

const OLAY_TABANI = {
  ts: 1_700_000_000_000,
  provider: 'claude' as const,
  accountId: 'h1',
  runId: 'k1',
  seq: 1,
};

describe('Faz 2 müdahale sözleşmeleri', () => {
  it('GorevYanitlaParamsSemasi eski biçimi ve model/effort alanlarını kabul eder, yabancı anahtarı reddeder', () => {
    const eski = { gorevId: 'g1', mesaj: 'Devam et' };
    expect(GorevYanitlaParamsSemasi.parse(eski)).toEqual(eski);
    expect(GorevYanitlaParamsSemasi.parse({ ...eski, yineDeCalistir: true })).toEqual({ ...eski, yineDeCalistir: true });
    const tam = { ...eski, model: 'claude-opus-4-6[1m]', effort: 'high' as const };
    expect(GorevYanitlaParamsSemasi.parse(tam)).toEqual(tam);
    expect(GorevYanitlaParamsSemasi.safeParse({ ...eski, effort: 'ultra' }).success).toBe(false);
    expect(GorevYanitlaParamsSemasi.safeParse({ ...eski, model: ' bosluklu' }).success).toBe(false);
    expect(GorevYanitlaParamsSemasi.safeParse({ ...eski, fazladan: 1 }).success).toBe(false);
  });

  it('GorevYonlendirParamsSemasi ve GorevMesajParamsSemasi geçerli/geçersiz örnekleri ayırır', () => {
    expect(GOREV_HATA_KODLARI.mesajDesteklenmiyor).toBe('mesaj_desteklenmiyor');
    expect(GOREV_HATA_KODLARI.kosuAktifDegil).toBe('kosu_aktif_degil');
    expect(GOREV_HATA_KODLARI.kosuMesgul).toBe('kosu_mesgul');

    const yonlendir = {
      gorevId: 'g1',
      kosuId: 'k1',
      mesaj: 'Önce testleri koştur',
      yineDeCalistir: false,
      model: 'claude-sonnet-4-6',
      effort: 'medium' as const,
    };
    expect(GorevYonlendirParamsSemasi.parse(yonlendir)).toEqual(yonlendir);
    expect(GorevYonlendirParamsSemasi.parse({ gorevId: 'g1', mesaj: '  kısa  ' })).toEqual({ gorevId: 'g1', mesaj: 'kısa' });
    expect(GorevYonlendirParamsSemasi.safeParse({ gorevId: 'g1', mesaj: '   ' }).success).toBe(false);
    expect(GorevYonlendirParamsSemasi.safeParse({ gorevId: 'g1', mesaj: 'a'.repeat(GOREV_YANIT_SINIRI + 1) }).success)
      .toBe(false);
    expect(GorevYonlendirParamsSemasi.safeParse({ gorevId: 'g1', mesaj: 'ok', ek: 1 }).success).toBe(false);

    const mesaj = { gorevId: 'g1', kosuId: 'k1', mesaj: 'Bu dosyaya dokunma' };
    expect(GorevMesajParamsSemasi.parse(mesaj)).toEqual(mesaj);
    expect(GorevMesajParamsSemasi.safeParse({ gorevId: 'g1', mesaj: 'kosuId eksik' }).success).toBe(false);
    expect(GorevMesajParamsSemasi.safeParse({ gorevId: 'g1', kosuId: 'k1', mesaj: '' }).success).toBe(false);
    expect(GorevMesajParamsSemasi.safeParse({ gorevId: 'g1', kosuId: 'k1', mesaj: 'a'.repeat(GOREV_YANIT_SINIRI + 1) }).success)
      .toBe(false);
    expect(GorevMesajParamsSemasi.safeParse({ ...mesaj, ek: true }).success).toBe(false);
  });

  it('TasiyiciYetenekleriSemasi eski 6 alanlı nesneyi ve araMesaj alanını kabul eder', () => {
    expect(TasiyiciYetenekleriSemasi.parse(YETENEK_TABANI)).toEqual(YETENEK_TABANI);
    expect(TasiyiciYetenekleriSemasi.parse({ ...YETENEK_TABANI, araMesaj: true }))
      .toEqual({ ...YETENEK_TABANI, araMesaj: true });
    expect(TasiyiciYetenekleriSemasi.safeParse({ ...YETENEK_TABANI, bilinmeyen: true }).success).toBe(false);
  });

  it('KosuOlayiSemasi ve OlaySemasi bilgi olayında mesaj ve kesildi türlerini kabul eder', () => {
    for (const tur of ['mesaj', 'kesildi'] as const) {
      const olay = { ...OLAY_TABANI, type: 'bilgi' as const, tur, metin: 'kısa not' };
      expect(KosuOlayiSemasi.parse(olay)).toEqual(olay);
      expect(OlaySemasi.parse(olay)).toEqual(olay);
    }
    expect(KosuOlayiSemasi.safeParse({ ...OLAY_TABANI, type: 'bilgi', tur: 'bilinmeyen', metin: '' }).success).toBe(false);
  });

  it('SONUC_SOZLESMELERI gorev.yonlendir ve gorev.mesaj metotlarını adIcermez: true ile içerir', () => {
    for (const metot of ['gorev.yonlendir', 'gorev.mesaj'] as const) {
      expect(MetodSemasi.parse(metot)).toBe(metot);
      expect(SONUC_SOZLESMELERI[metot]?.adIcermez).toBe(true);
    }
    const yonlendirSonucu = {
      gorevId: 'g1', kosuId: 'k2', oncekiKosuId: 'k1', durum: 'calisiyor' as const, yol: 'canli' as const,
    };
    expect(SONUC_SOZLESMELERI['gorev.yonlendir']?.sema.parse(yonlendirSonucu)).toEqual(yonlendirSonucu);
    expect(GorevYonlendirSonucuSemasi.safeParse({ ...yonlendirSonucu, yol: 'diger' }).success).toBe(false);

    const mesajSonucu = { gorevId: 'g1', kosuId: 'k1', iletildi: true as const };
    expect(SONUC_SOZLESMELERI['gorev.mesaj']?.sema.parse(mesajSonucu)).toEqual(mesajSonucu);
    expect(GorevMesajSonucuSemasi.safeParse({ gorevId: 'g1', kosuId: 'k1', iletildi: false }).success).toBe(false);
  });
});
