// @vitest-environment jsdom
// Canlı tur bulgu 7: limitteki adım Görevler kartında "Limit bekliyor" + sıfırlanma saati; kırmızı hata kutusu yok.
import { act, cleanup, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { KayitliOlay } from '@ofis/contracts';
import { zamanMetni } from '../../src/renderer/ortak/bicim.js';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const HESAP = 'hesap-kanarya-gizli';
const SIFIRLANMA = 1_700_000_900_000;
const kosu = { runId: 'r1', provider: 'codex', accountId: HESAP, seq: 0 };
const adim = { gorevId: 'g1', adimId: 'a1', runId: 'r1', calisanId: 'kodcu' };

/** Codex limit akışı: rate_limit (sıfırlanmasız) → error(limit) → hesap.durum → adim.hata(limit_bekliyor). */
function limitAkisi(ekLimit: Record<string, unknown> = {}): KayitliOlay[] {
  return [
    olay('gorev.basladi', { gorevId: 'g1', calisanId: 'kodcu', durum: 'suruyor' }),
    olay('adim.basladi', { ...adim, durum: 'basliyor' }),
    olay('started', kosu),
    olay('rate_limit', { ...kosu, status: 'rejected', window: 'codex', ...ekLimit }),
    olay('error', { ...kosu, mesaj: "You've hit your usage limit. Try again later.", kurtarilabilir: true, kod: 'limit' }),
    olay('hesap.durum', { hesapId: HESAP, durum: 'limitli', limitBitis: SIFIRLANMA }),
    olay('adim.hata', { ...adim, durum: 'limit_bekliyor', neden: 'limitli' }),
  ];
}

describe('Görevler: limitteki adım (canlı tur bulgu 7)', () => {
  it('adım "limit" olur, sıfırlanma hesabın limit bitişinden gelir, limit hatası hata listesine girmez', () => {
    const [g] = gorevKayitlari(limitAkisi());
    expect(g?.durum).toBe('suruyor');
    expect(g?.adimlar).toMatchObject([{ adimId: 'a1', durum: 'limit', limitBitis: SIFIRLANMA }]);
    expect(g?.hatalar).toEqual([]);
  });

  it('koşunun kendi sıfırlanma zamanı (resetsAt) önceliklidir', () => {
    const [g] = gorevKayitlari(limitAkisi({ resetsAt: SIFIRLANMA + 60_000 }));
    expect(g?.adimlar[0]?.limitBitis).toBe(SIFIRLANMA + 60_000);
  });

  it('limit kalkıp adım yeniden kuyruğa girince limit bilgisi düşer', () => {
    const olaylar = [...limitAkisi(), olay('adim.kuyrukta', { ...adim, runId: 'r2' })];
    const [g] = gorevKayitlari(olaylar);
    expect(g?.adimlar).toMatchObject([{ adimId: 'a1', durum: 'kuyrukta', limitBitis: null, runId: 'r2' }]);
  });

  it('kart "Limit bekliyor" ve sıfırlanma saatini gösterir; kırmızı hata kutusu ve "Hata" yok', () => {
    const { olaylar, container } = ofisIle(createElement(Gorevler), { kopru: sahteKopru() });
    act(() => { for (const o of limitAkisi()) olaylar.ekle(o); });
    expect(screen.getByText('1. Limit bekliyor')).toBeTruthy();
    expect(screen.getByText(`Sıfırlanma: ${zamanMetni(SIFIRLANMA)}`)).toBeTruthy();
    expect(container.querySelector('.kart-hata')).toBeNull();
    expect(container.textContent).not.toMatch(/Hata|usage limit/);
    expect(container.textContent).not.toContain('limit_bekliyor');
  });

  it('kayıt modunda da limit kartı çıkar; hesap kimliği DOM\'a girmez', () => {
    const { olaylar, container } = ofisIle(createElement(Gorevler), { kopru: sahteKopru(), kayitModu: true });
    act(() => { for (const o of limitAkisi()) olaylar.ekle(o); });
    expect(screen.getByText('1. Limit bekliyor')).toBeTruthy();
    expect(container.innerHTML).not.toContain(HESAP);
  });

  it('Y2: iptal edilen limitli görevde adım "Limit bekliyor" kalmaz, sıfırlanma bilgisi düşer', () => {
    const akis = limitAkisi();
    akis.push(olay('gorev.iptal', { gorevId: 'g1', calisanId: 'kodcu', durum: 'iptal', neden: 'iptal' }));
    const [g] = gorevKayitlari(akis);
    expect(g?.durum).toBe('iptal');
    expect(g?.adimlar).toMatchObject([{ adimId: 'a1', durum: 'iptal', limitBitis: null }]);
    const { olaylar, container } = ofisIle(createElement(Gorevler), { kopru: sahteKopru() });
    act(() => { for (const o of akis) olaylar.ekle(o); });
    expect(screen.getByText('1. İptal')).toBeTruthy();
    expect(container.textContent).not.toContain('Limit bekliyor');
    expect(container.textContent).not.toContain('Sıfırlanma');
  });

  it('görev nedeni ham anahtar değil, Türkçe gösterilir', () => {
    const { olaylar, container } = ofisIle(createElement(Gorevler), { kopru: sahteKopru() });
    act(() => olaylar.ekle(olay('gorev.hata', { gorevId: 'g9', calisanId: 'kodcu', durum: 'hata', neden: 'denemeBitti' })));
    expect(container.textContent).not.toContain('denemeBitti');
    expect(screen.getByText('Deneme hakkı bitti')).toBeTruthy();
  });
});
