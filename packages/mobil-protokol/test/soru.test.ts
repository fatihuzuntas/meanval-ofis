// Mac-önce soru çerçeveleri, kaynak olayı ve taşınan soru şemalarının barrel'den erişimi.
import { describe, expect, it } from 'vitest';
import {
  IstemciCercevesiSemasi, kimlikUret, MAC_CERCEVE_TURLERI, ONERILEN_IS_ONEKI, RoleCercevesiSemasi, SORU_OLAYLARI,
  SORU_PARCA_EN_COK, SORU_SISTEM_ISTEMI, SoruIstegiSemasi, SoruKaynakVerisiSemasi,
} from '../src/index.js';

const ID = kimlikUret();
const m = (rol: 'kullanici' | 'asistan', metin = 'soru') => ({ rol, metin });

describe('soru çerçeveleri', () => {
  it('soru.sor: SoruIstegi ile aynı sınırlar; soru.iptal', () => {
    expect(RoleCercevesiSemasi.safeParse({ t: 'soru.sor', soruId: ID, mesajlar: [m('kullanici')] }).success).toBe(true);
    expect(RoleCercevesiSemasi.safeParse({ t: 'soru.sor', soruId: ID, mesajlar: [m('kullanici'), m('asistan')] }).success).toBe(false);
    expect(RoleCercevesiSemasi.safeParse({ t: 'soru.sor', soruId: ID, mesajlar: [] }).success).toBe(false);
    const uzun = Array.from({ length: 6 }, () => m('kullanici', 'x'.repeat(7000)));
    expect(RoleCercevesiSemasi.safeParse({ t: 'soru.sor', soruId: ID, mesajlar: uzun }).success).toBe(false);
    expect(RoleCercevesiSemasi.safeParse({ t: 'soru.sor', soruId: 'kisa', mesajlar: [m('kullanici')] }).success).toBe(false);
    expect(RoleCercevesiSemasi.safeParse({ t: 'soru.iptal', soruId: ID }).success).toBe(true);
  });

  it('Mac çerçeveleri: kabul, ret nedeni, parça sınırı, bitti', () => {
    expect(IstemciCercevesiSemasi.safeParse({ t: 'soru.kabul', soruId: ID }).success).toBe(true);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'soru.ret', soruId: ID, neden: 'limitli' }).success).toBe(true);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'soru.ret', soruId: ID, neden: 'uydurma' }).success).toBe(false);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'soru.parca', soruId: ID, metin: 'x'.repeat(SORU_PARCA_EN_COK) }).success).toBe(true);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'soru.parca', soruId: ID, metin: 'x'.repeat(SORU_PARCA_EN_COK + 1) }).success).toBe(false);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'soru.parca', soruId: ID, metin: '' }).success).toBe(false);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'soru.bitti', soruId: ID, girdi: 3, cikti: 4 }).success).toBe(true);
    expect(IstemciCercevesiSemasi.safeParse({ t: 'soru.bitti', soruId: ID, girdi: -1, cikti: 4 }).success).toBe(false);
    for (const t of ['soru.kabul', 'soru.ret', 'soru.parca', 'soru.bitti'] as const) expect(MAC_CERCEVE_TURLERI.has(t)).toBe(true);
  });

  it('kaynak olayı ve taşınan şemalar', () => {
    expect(SORU_OLAYLARI).toContain('kaynak');
    expect(SoruKaynakVerisiSemasi.safeParse({ kaynak: 'mac' }).success).toBe(true);
    expect(SoruKaynakVerisiSemasi.safeParse({ kaynak: 'openai' }).success).toBe(false);
    expect(SoruKaynakVerisiSemasi.safeParse({ kaynak: 'gemini', ek: 1 }).success).toBe(false);
    expect(SoruIstegiSemasi.safeParse({ mesajlar: [m('kullanici')] }).success).toBe(true);
    expect(SORU_SISTEM_ISTEMI).toContain(`${ONERILEN_IS_ONEKI} <`);
  });
});
