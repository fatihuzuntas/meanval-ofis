// Canlı tur bulgu 5: limitte koşu `rate_limit` + `error` ile biter; sıra ne olursa olsun karakter "Limit doldu" kalır.
import type { Olay } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { SahneModeli } from '../src/index.js';
import type { KarakterIstegi, ModelCiktisi } from '../src/index.js';

const kosu = { provider: 'codex', accountId: 'h1', runId: 'r1', seq: 0, ts: 0 } as const;
const limit = { ...kosu, type: 'rate_limit', status: 'rejected', window: 'codex' } as Olay;
const limitHatasi = { ...kosu, type: 'error', mesaj: 'usage limit', kurtarilabilir: true, kod: 'limit' } as Olay;
const adimLimit = {
  type: 'adim.hata', ts: 0, gorevId: 'g', adimId: 'a', runId: 'r1', calisanId: 'seo', durum: 'limit_bekliyor', neden: 'limitli',
} as Olay;

function modelKur(): SahneModeli {
  const m = new SahneModeli({ gmId: 'gm', calisanlar: ['seo'], projeler: [], saatDilimi: 'Europe/Istanbul' });
  m.uygula({ type: 'adim.basladi', ts: 0, gorevId: 'g', adimId: 'a', runId: 'r1', calisanId: 'seo' } as Olay);
  m.uygula({ ...kosu, type: 'started' } as Olay);
  return m;
}

/** Olayları sırayla uygular; karakterin son görsel durumunu döndürür. */
function sonDurum(m: SahneModeli, olaylar: readonly Olay[]): KarakterIstegi | undefined {
  let son: KarakterIstegi | undefined;
  for (const o of olaylar) {
    const c: ModelCiktisi[] = m.uygula(o);
    for (const x of c) if (x.tur === 'karakter' && x.karakterId === 'seo') son = x;
  }
  return son;
}

describe('limit sırası (canlı tur bulgu 5)', () => {
  it('Codex sırası: error (limit) → rate_limit → adim.hata limitli: "Hata" değil, limit', () => {
    const k = sonDurum(modelKur(), [limitHatasi, limit, adimLimit]);
    expect(k?.gosterim).toMatchObject({ durum: 'limit' });
    expect(k?.gosterim.balon).toMatch(/^Limit doldu/);
  });

  it('kapanış hatası koddan limitse rate_limit gelmese de limit gösterilir', () => {
    const k = sonDurum(modelKur(), [limitHatasi]);
    expect(k?.gosterim.durum).toBe('limit');
  });

  it('agy sırası: rate_limit → error (limitli) → adim.hata: limit kalır, hata çıktısı yok', () => {
    const m = modelKur();
    const ilk = sonDurum(m, [{ ...limit, resetsAt: Date.UTC(2026, 10, 22, 11, 30) } as Olay]);
    expect(ilk?.gosterim).toMatchObject({ durum: 'limit', balon: 'Limit doldu · 14:30' });
    const sonra = sonDurum(m, [{ ...limitHatasi, kod: 'limitli' } as Olay, adimLimit]);
    // Limitteki karakter yeniden çizilmez; balondaki sıfırlanma saati korunur.
    expect(sonra).toBeUndefined();
  });

  it('kodsuz hatadan sonra aynı koşunun reddedilen limiti de limittir (savunma)', () => {
    const m = modelKur();
    expect(sonDurum(m, [{ ...limitHatasi, kod: 'saglayici_hatasi' } as Olay])?.gosterim.durum).toBe('hata');
    expect(sonDurum(m, [limit])?.gosterim.durum).toBe('limit');
  });

  it('yeni koşu başlamışsa eski koşunun geç limiti yok sayılır', () => {
    const m = modelKur();
    sonDurum(m, [{ ...limitHatasi, kod: 'saglayici_hatasi' } as Olay]);
    m.uygula({ type: 'adim.basladi', ts: 1, gorevId: 'g2', adimId: 'b', runId: 'r2', calisanId: 'seo' } as Olay);
    expect(sonDurum(m, [limit])).toBeUndefined();
  });

  it('limit dışı hatalar ve görev hatası "Hata" kalır', () => {
    const m = modelKur();
    sonDurum(m, [limit]);
    const k = sonDurum(m, [{ type: 'gorev.hata', ts: 2, gorevId: 'g', calisanId: 'seo', durum: 'hata', neden: 'denemeBitti' } as Olay]);
    expect(k?.gosterim.durum).toBe('hata');
    const n = modelKur();
    expect(sonDurum(n, [{ ...adimLimit, durum: 'hata', neden: 'hata' } as Olay])?.gosterim.durum).toBe('hata');
  });
});
