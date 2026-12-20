// @vitest-environment jsdom
// Görev kartı geçmişi: tampondan düşmüş görev, tampon kesiti geçince yeniden çekme, kararlı canlı dizi.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { KayitliOlay } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { OfisBaglamiNesnesi, type OfisBaglami } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { kurumListesi, TUMU } from '../../src/renderer/ortak/kurumlar.js';
import { ayniKimlikler, useKararliOlaylar } from '../../src/renderer/sekmeler/gorev/akisGecmisi.js';
import { GorevKarti } from '../../src/renderer/sekmeler/gorev/GorevKarti.js';
import { gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { sahteKopru } from './yardimci.js';

afterEach(cleanup);

const ofis = (id: number, type: string, ek: Record<string, unknown> = {}): KayitliOlay =>
  ({ id, ts: 1000 + id, type, gorevId: 'g1', runId: 'r1', calisanId: 'c1', ...ek }) as unknown as KayitliOlay;
const metin = (id: number, text: string, runId = 'r1'): KayitliOlay =>
  ({ id, ts: 1000 + id, type: 'text', provider: 'claude', accountId: 'h1', runId, seq: id, text }) as KayitliOlay;

function kur(canli: readonly KayitliOlay[], gecmis: readonly KayitliOlay[]) {
  const kopru = sahteKopru({ 'gorev.akis': () => ({ olaylar: gecmis, dahaVar: false }) });
  const istemci = new RpcIstemcisi(kopru);
  const depo = new OlayDeposu();
  for (const o of canli) depo.ekle(o);
  // Kart uzlaştırmadan gelir gibi sabit: tampon kayınca görev listede kalır.
  const [g] = gorevKayitlari(depo.olaylar).map((k) => ({ ...k, hassasiyet: 'is' as const }));
  const ciz = () => {
    const baglam: OfisBaglami = {
      istemci, olaylar: depo, kayitModu: false, kurum: TUMU, kurumlar: kurumListesi(new Map()),
      secKurum: () => undefined, kurumBildir: () => undefined,
    };
    return createElement(OfisBaglamiNesnesi.Provider, { value: baglam }, createElement(GorevKarti, { g: g! }));
  };
  const r = render(ciz());
  const akisCagrisi = () => kopru.cagrilar.filter((c) => c.method === 'gorev.akis').length;
  return { depo, akisCagrisi, yeniden: () => r.rerender(ciz()) };
}

describe('GorevKarti geçmişi', () => {
  it('tamponda satırı kalmamış görevin geçmişi istenebilir', async () => {
    const { akisCagrisi } = kur([ofis(1, 'gorev.olustu'), ofis(2, 'adim.basladi', { adimId: 'a1' })], [metin(1, 'dünkü iş')]);
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü göster' }));
    expect(await screen.findByText('dünkü iş')).toBeTruthy();
    expect(akisCagrisi()).toBe(1);
  });

  it('tümü açıkken tampon geçmişin kesitini geçince aradaki olaylar yeniden çekilir (bir kez)', async () => {
    const { depo, akisCagrisi, yeniden } = kur(
      [ofis(1, 'gorev.olustu'), ofis(2, 'adim.basladi', { adimId: 'a1' }), metin(3, 'canlı 3')],
      [metin(3, 'canlı 3'), metin(50, 'aradaki 50')],
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü göster' }));
    await waitFor(() => expect(akisCagrisi()).toBe(1));
    act(() => {
      for (let id = 4; id <= 700; id += 1) depo.ekle(ofis(id, 'gorev.olustu', { gorevId: `x${id}` }));
    });
    yeniden();
    await waitFor(() => expect(akisCagrisi()).toBe(2));
    expect(await screen.findByText('aradaki 50')).toBeTruthy();
    yeniden();
    expect(akisCagrisi()).toBe(2);
  });
});

describe('useKararliOlaylar', () => {
  it('kimlikler aynıysa önceki referans döner, değişince yenisi', () => {
    const a = [metin(1, 'a'), metin(2, 'b')];
    const { result, rerender } = renderHook((p: { d: readonly KayitliOlay[] }) => useKararliOlaylar(p.d), { initialProps: { d: a } });
    rerender({ d: [...a] });
    expect(result.current).toBe(a);
    const b = [...a, metin(3, 'c')];
    rerender({ d: b });
    expect(result.current).toBe(b);
    expect(ayniKimlikler(a, [metin(1, 'x'), metin(2, 'y')])).toBe(true);
    expect(ayniKimlikler(a, [metin(1, 'x'), metin(3, 'y')])).toBe(false);
  });
});
