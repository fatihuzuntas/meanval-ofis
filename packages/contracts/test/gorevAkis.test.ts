import { describe, expect, it } from 'vitest';
import {
  GOREV_AKIS_EN_COK, GOREV_AKIS_SONUC_SOZLESMESI, GorevAkisParamsSemasi, GorevAkisSonucuSemasi,
} from '../src/gorevAkis.js';
import { MetodSemasi, SONUC_SOZLESMELERI } from '../src/rpc.js';

const metin = { id: 7, ts: 1, provider: 'claude', accountId: 'h', runId: 'k', seq: 0, type: 'text', text: 'merhaba' };

describe('gorev.akis sözleşmesi', () => {
  it('metot listede; sonuç sözleşmesi kayıtta verilir, mod geçişinde ret', () => {
    expect(MetodSemasi.parse('gorev.akis')).toBe('gorev.akis');
    expect(SONUC_SOZLESMELERI['gorev.akis']).toBeUndefined();
    expect(GOREV_AKIS_SONUC_SOZLESMESI).toEqual({ sema: GorevAkisSonucuSemasi, adIcermez: true, modGecisindeRet: true });
  });

  it('parametreleri doğrular: görev kimliği, pozitif onceId, 1..1000 sinir', () => {
    expect(GorevAkisParamsSemasi.parse({ gorevId: 'g' })).toEqual({ gorevId: 'g' });
    expect(GorevAkisParamsSemasi.parse({ gorevId: 'g', onceId: 5, sinir: GOREV_AKIS_EN_COK })).toEqual({
      gorevId: 'g', onceId: 5, sinir: 1000,
    });
    for (const p of [
      { gorevId: '' }, { gorevId: 'g'.repeat(201) }, { gorevId: 'g', onceId: 0 }, { gorevId: 'g', onceId: 1.5 },
      { gorevId: 'g', sinir: 0 }, { gorevId: 'g', sinir: 1001 }, { gorevId: 'g', ek: true }, {},
    ]) expect(GorevAkisParamsSemasi.safeParse(p).success).toBe(false);
  });

  it('sonuç yalnız kayıtlı koşu olayı taşır', () => {
    expect(GorevAkisSonucuSemasi.parse({ olaylar: [metin], dahaVar: false }).olaylar).toHaveLength(1);
    expect(GorevAkisSonucuSemasi.safeParse({ olaylar: [{ ...metin, id: undefined }], dahaVar: false }).success).toBe(false);
    expect(GorevAkisSonucuSemasi.safeParse({ olaylar: [{ id: 3, ts: 1, type: 'gorev.olustu' }], dahaVar: false }).success).toBe(false);
    expect(GorevAkisSonucuSemasi.safeParse({ olaylar: [], dahaVar: false, ek: 1 }).success).toBe(false);
  });
});
