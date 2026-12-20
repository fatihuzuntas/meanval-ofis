// @vitest-environment jsdom
// Görev kartı akışı: tampondaki koşu olayları + `gorev.akis` geçmişi (id tekilleşmesi, sayfalama, kayıt modu).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { KayitliOlay } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { OfisBaglamiNesnesi, type OfisBaglami } from '../../src/renderer/durum/baglam.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { kurumListesi, TUMU } from '../../src/renderer/ortak/kurumlar.js';
import { AKIS_GECMIS_TAVAN, akisGecmisiniCek, akisOlaylariniBirlestir } from '../../src/renderer/sekmeler/gorev/akisGecmisi.js';
import { akisSatirlari } from '../../src/renderer/sekmeler/gorev/akisSatirlari.js';
import { GorevKarti } from '../../src/renderer/sekmeler/gorev/GorevKarti.js';
import { gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { sahteKopru, SahteHata } from './yardimci.js';

afterEach(cleanup);

const ofis = (id: number, type: string, ek: Record<string, unknown> = {}): KayitliOlay =>
  ({ id, ts: 1000 + id, type, gorevId: 'g1', runId: 'r1', calisanId: 'c1', ...ek }) as unknown as KayitliOlay;
const metin = (id: number, text: string, runId = 'r1'): KayitliOlay =>
  ({ id, ts: 1000 + id, type: 'text', provider: 'claude', accountId: 'h1', runId, seq: id, text }) as KayitliOlay;
const metinler = (bas: number, son: number, onek: string): KayitliOlay[] =>
  Array.from({ length: son - bas + 1 }, (_, i) => metin(bas + i, `${onek} ${bas + i}`));

describe('akisOlaylariniBirlestir', () => {
  it('id ile tekilleşir, canlı örnek kalır, ofis olayı düşer, sıra artandır', () => {
    const sonuc = akisOlaylariniBirlestir(
      [metin(5, 'canlı 5'), ofis(6, 'gorev.bitti'), metin(7, 'canlı 7')],
      [metin(2, 'geçmiş 2'), metin(5, 'geçmiş 5')],
    );
    expect(sonuc.map((o) => o.id)).toEqual([2, 5, 7]);
    expect(sonuc.find((o) => o.id === 5)).toMatchObject({ text: 'canlı 5' });
  });
});

describe('akisGecmisiniCek', () => {
  it('dahaVar bitene kadar onceId ile geriye sayfalar, sonuç artan sırada', async () => {
    const kopru = sahteKopru({
      'gorev.akis': (p) => {
        const { onceId } = p as { onceId?: number };
        return onceId === undefined
          ? { olaylar: [metin(3, 'c'), metin(4, 'd')], dahaVar: true }
          : { olaylar: [metin(1, 'a'), metin(2, 'b')], dahaVar: false };
      },
    });
    const s = await akisGecmisiniCek(new RpcIstemcisi(kopru), 'g1');
    expect(s?.ok && s.veri.map((o) => o.id)).toEqual([1, 2, 3, 4]);
    expect(kopru.cagrilar.map((c) => c.params)).toEqual([
      { gorevId: 'g1', sinir: 1000 }, { gorevId: 'g1', sinir: 1000, onceId: 3 },
    ]);
  });

  it('tavanda durur', async () => {
    let sonId = 100_000;
    const kopru = sahteKopru({
      'gorev.akis': (p) => {
        const { sinir } = p as { sinir: number };
        sonId -= sinir;
        return { olaylar: Array.from({ length: sinir }, (_, i) => metin(sonId + i, 'x')), dahaVar: true };
      },
    });
    const s = await akisGecmisiniCek(new RpcIstemcisi(kopru), 'g1');
    expect(s?.ok && s.veri.length).toBe(AKIS_GECMIS_TAVAN);
    expect(kopru.cagrilar).toHaveLength(AKIS_GECMIS_TAVAN / 1000);
  });

  it('hata ve geçersiz yanıt hata döner', async () => {
    const hatali = sahteKopru({ 'gorev.akis': () => { throw new SahteHata('ic_hata', 'olmadı'); } });
    expect(await akisGecmisiniCek(new RpcIstemcisi(hatali), 'g1')).toMatchObject({ ok: false, kod: 'ic_hata' });
    const bozuk = sahteKopru({ 'gorev.akis': () => ({ olaylar: [ofis(1, 'gorev.bitti')], dahaVar: false }) });
    expect(await akisGecmisiniCek(new RpcIstemcisi(bozuk), 'g1')).toMatchObject({ ok: false, kod: 'yanit_gecersiz' });
  });
});

describe('limit kapanışı', () => {
  it('ham mesaj ve hata satırı yok; normal modda uyarı notu, kayıt modunda hiçbir şey', () => {
    const hata = { ...metin(2, ''), type: 'error', kod: 'limit', mesaj: "You've hit your usage limit" } as unknown as KayitliOlay;
    expect(akisSatirlari([hata])).toEqual([expect.objectContaining({ tur: 'not', seviye: 'uyari' })]);
    expect(JSON.stringify(akisSatirlari([hata]))).not.toContain('usage limit');
    expect(akisSatirlari([hata], { kayitModu: true })).toEqual([]);
  });
});

describe('gorevKayitlari akisOlaylari', () => {
  it('yalnız koşu olayları, yalnız kimliği bilinen koşudan', () => {
    const [g] = gorevKayitlari([
      ofis(1, 'gorev.olustu'), ofis(2, 'adim.basladi', { adimId: 'a1' }), metin(3, 'bizim'), metin(4, 'yabancı', 'r9'),
      ofis(5, 'gorev.bitti'),
    ]);
    expect(g?.akisOlaylari.map((o) => o.id)).toEqual([3]);
  });
});

describe('GorevKarti akışı', () => {
  // Canlı tampon: 10..25 (16 satır); geçmiş: 3..10 (10 çakışır).
  const canli = [ofis(1, 'gorev.olustu'), ofis(2, 'gorev.basladi'), ...metinler(10, 25, 'canlı')];
  const gecmis = [...metinler(3, 9, 'geçmiş'), metin(10, 'geçmiş 10')];

  function kur(kayitModu: boolean) {
    const kopru = sahteKopru({ 'gorev.akis': () => ({ olaylar: gecmis, dahaVar: false }) });
    const istemci = new RpcIstemcisi(kopru);
    const [g] = gorevKayitlari(canli).map((k) => ({ ...k, hassasiyet: 'is' as const }));
    const ciz = (mod: boolean) => {
      const baglam: OfisBaglami = {
        istemci, olaylar: new OlayDeposu(), kayitModu: mod, kurum: TUMU, kurumlar: kurumListesi(new Map()),
        secKurum: () => undefined, kurumBildir: () => undefined,
      };
      return createElement(OfisBaglamiNesnesi.Provider, { value: baglam }, createElement(GorevKarti, { g: g! }));
    };
    const r = render(ciz(kayitModu));
    return { kopru, yeniden: (mod: boolean) => r.rerender(ciz(mod)) };
  }

  it('Tümünü göster geçmişi çeker; canlıyla id üzerinden birleşir, çakışan id bir kez', async () => {
    const { kopru } = kur(false);
    expect(screen.getByText('canlı 25')).toBeTruthy();
    expect(screen.queryByText('canlı 10')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü göster' }));
    expect(await screen.findByText('geçmiş 3')).toBeTruthy();
    expect(screen.getByText('canlı 10')).toBeTruthy();
    expect(screen.queryByText('geçmiş 10')).toBeNull();
    expect(screen.getAllByRole('listitem').filter((li) => li.classList.contains('akis-metin'))).toHaveLength(23);
    expect(kopru.cagrilar.filter((c) => c.method === 'gorev.akis')).toHaveLength(1);
  });

  it('kayıt modunda içerik yok ve geçmiş çekilmez; mod değişince yerel geçmiş atılır', async () => {
    const { kopru, yeniden } = kur(false);
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü göster' }));
    expect(await screen.findByText('geçmiş 3')).toBeTruthy();
    act(() => yeniden(true));
    expect(screen.getByText('Kayıt modunda akış gizli')).toBeTruthy();
    expect(screen.queryByText(/canlı|geçmiş/)).toBeNull();
    act(() => yeniden(false));
    expect(screen.queryByText('geçmiş 3')).toBeNull();
    expect(screen.getByText('canlı 25')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tümünü göster' })).toBeTruthy();
    await waitFor(() => expect(kopru.cagrilar.filter((c) => c.method === 'gorev.akis')).toHaveLength(1));
  });

  it('kayıt modunda açılan kart gorev.akis çağırmaz', () => {
    const { kopru } = kur(true);
    expect(screen.getByText('Kayıt modunda akış gizli')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Tümünü göster/ })).toBeNull();
    expect(kopru.cagrilar.some((c) => c.method === 'gorev.akis')).toBe(false);
  });
});
