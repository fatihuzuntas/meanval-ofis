// @vitest-environment jsdom
// Kaynak durumu: `useKaynakDurumu` yoklaması (görünürken 30 sn, gizliyken durur), şerit görünürlük kuralı,
// ayrıntı metinleri ve bellek kritikte sahne tuvalinin sökülmesi.
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KaynakDurumSonucu } from '@ofis/contracts';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import {
  BellekKademeBaglami, KAYNAK_YOKLAMA_MS, KaynakBaglami, KaynakSaglayici, scrollbackSec, useBellekKademesi, useKaynak,
  useKaynakDurumu,
} from '../../src/renderer/durum/kaynakDurumu.js';
import { baytMetni, gunlukSatirlari, kaynakSeridi, olcumSatirlari } from '../../src/renderer/ortak/kaynakGosterim.js';
import { KaynakSeridi } from '../../src/renderer/ortak/KaynakSeridi.js';
import { sahteKopru, type SahteKopru } from './yardimci.js';

const GIB = 1024 ** 3;

function kaynakDurumu(ek: { bellek?: 'normal' | 'uyari' | 'kritik'; disk?: 'normal' | 'uyari' | 'kritik'; bos?: number } = {}): KaynakDurumSonucu {
  return {
    bellek: { kademe: ek.bellek ?? 'normal', basincDuzeyi: ek.bellek === 'kritik' ? 4 : 1, takasKullanilanBayt: 2 * GIB, takasToplamBayt: 4 * GIB },
    disk: { kademe: ek.disk ?? 'normal', bosBayt: ek.bos ?? 120 * GIB },
    host: { rssBayt: 180 * 1024 * 1024 },
    terminal: { canli: 2, kabuk: 1, duraklamaSayisi: 3, duraklamaToplamMs: 1500 },
    olculdu: '2026-12-10T10:00:00.000Z',
    gunluk: [
      { zaman: '2026-12-10T09:58:00.000Z', tur: 'bellek_kademe', ayrinti: 'normal → uyari' },
      { zaman: '2026-12-10T09:59:00.000Z', tur: 'pty_durakladi' },
    ],
  };
}

let gorunurluk: DocumentVisibilityState = 'visible';
beforeEach(() => {
  gorunurluk = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => gorunurluk });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function belgeyi(durum: DocumentVisibilityState) {
  gorunurluk = durum;
  document.dispatchEvent(new Event('visibilitychange'));
}

const yoklamaSayisi = (k: SahteKopru) => k.cagrilar.filter((c) => c.method === 'kaynak.durum').length;

describe('useKaynakDurumu', () => {
  it('görünürken hemen ve 30 sn’de bir yoklar; gizliyken durur, görünür olunca hemen yeniden okur', async () => {
    vi.useFakeTimers();
    const kopru = sahteKopru({ 'kaynak.durum': () => kaynakDurumu({ disk: 'uyari' }) });
    const istemci = new RpcIstemcisi(kopru);
    const { result } = renderHook(() => useKaynakDurumu(istemci, true));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(yoklamaSayisi(kopru)).toBe(1);
    expect(result.current?.disk.kademe).toBe('uyari');

    await act(async () => { await vi.advanceTimersByTimeAsync(KAYNAK_YOKLAMA_MS); });
    expect(yoklamaSayisi(kopru)).toBe(2);

    act(() => belgeyi('hidden'));
    await act(async () => { await vi.advanceTimersByTimeAsync(KAYNAK_YOKLAMA_MS * 3); });
    expect(yoklamaSayisi(kopru)).toBe(2);

    act(() => belgeyi('visible'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(yoklamaSayisi(kopru)).toBe(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(KAYNAK_YOKLAMA_MS); });
    expect(yoklamaSayisi(kopru)).toBe(4);
  });

  it('bağlantı yoksa çağırmaz ve null; host hata verirse null', async () => {
    const kopru = sahteKopru({});
    const istemci = new RpcIstemcisi(kopru);
    const kopuk = renderHook(() => useKaynakDurumu(istemci, false));
    expect(kopuk.result.current).toBeNull();
    expect(yoklamaSayisi(kopru)).toBe(0);
    const bagli = renderHook(() => useKaynakDurumu(istemci, true));
    await vi.waitFor(() => expect(yoklamaSayisi(kopru)).toBe(1));
    expect(bagli.result.current).toBeNull();
  });

  it('KaynakSaglayici iki bağlamı doldurur; kademe bağlamı ilkel değer taşır', async () => {
    const kopru = sahteKopru({ 'kaynak.durum': () => kaynakDurumu({ bellek: 'kritik' }) });
    const istemci = new RpcIstemcisi(kopru);
    const okunan: { kademe: string; var: boolean }[] = [];
    function Okuyucu() {
      okunan.push({ kademe: useBellekKademesi(), var: useKaynak() !== null });
      return null;
    }
    render(createElement(KaynakSaglayici, { istemci, bagli: true, children: createElement(Okuyucu) }));
    await vi.waitFor(() => expect(okunan.at(-1)).toEqual({ kademe: 'kritik', var: true }));
  });

  it('bellek baskısında yeni xterm geçmişi 2000, normalde 10.000', () => {
    expect(scrollbackSec('normal')).toBe(10_000);
    expect(scrollbackSec('uyari')).toBe(2_000);
    expect(scrollbackSec('kritik')).toBe(2_000);
  });
});

describe('kaynak şeridi kuralları', () => {
  it('ikisi de normalse şerit yok', () => {
    expect(kaynakSeridi(kaynakDurumu())).toBeNull();
  });

  it('disk uyarıda boş alanı Türkçe ondalıkla yazar; bellek uyarı ayrı satır; kritik yoksa ton uyarı', () => {
    const s = kaynakSeridi(kaynakDurumu({ disk: 'uyari', bos: 6.6 * GIB, bellek: 'uyari' }));
    expect(s?.ton).toBe('uyari');
    expect(s?.satirlar).toEqual([
      'Disk dolmak üzere: 6,6 GB boş — yeni terminal ve görevler 5 GB altında durur',
      'Bellek baskısı yüksek — gizli terminallerin çizimi hafifletildi',
    ]);
  });

  it('disk ya da bellek kritikse ton hata', () => {
    expect(kaynakSeridi(kaynakDurumu({ disk: 'kritik', bos: 3 * GIB }))?.ton).toBe('hata');
    expect(kaynakSeridi(kaynakDurumu({ bellek: 'kritik' }))?.satirlar[0]).toMatch(/^Bellek kritik/);
  });

  it('ölçümler ve günlük (en yenisi üstte, sınırlı)', () => {
    const d = kaynakDurumu();
    const olcum = Object.fromEntries(olcumSatirlari(d).map((o) => [o.ad, o.deger]));
    expect(olcum['Bellek']).toBe('Normal (düzey 1)');
    expect(olcum['Takas']).toBe('2,0 GB / 4,0 GB');
    expect(olcum['Host belleği (RSS)']).toBe('180 MB');
    expect(olcum['Canlı terminal / kabuk']).toBe('2 / 1');
    expect(olcum['Çıktı duraklatma']).toBe('3 kez, toplam 1,5 sn');
    const g = gunlukSatirlari(d);
    expect(g.map((x) => x.metin)).toEqual(['Terminal çıktısı duraklatıldı', 'Bellek kademesi: normal → uyari']);
    expect(gunlukSatirlari(d, 1)).toHaveLength(1);
    expect(baytMetni(null)).toBe('bilinmiyor');
  });
});

describe('KaynakSeridi bileşeni', () => {
  const ciz = (d: KaynakDurumSonucu | null) => render(createElement(KaynakBaglami.Provider, { value: d }, createElement(KaynakSeridi)));

  it('durum yok ya da normal: hiçbir şey çizilmez', () => {
    ciz(null);
    expect(screen.queryByRole('region', { name: 'Kaynak uyarısı' })).toBeNull();
    cleanup();
    ciz(kaynakDurumu());
    expect(screen.queryByRole('region', { name: 'Kaynak uyarısı' })).toBeNull();
  });

  it('kritikte hata tonlu şerit ve açılır Ayrıntı (ölçümler + günlük)', () => {
    ciz(kaynakDurumu({ disk: 'kritik', bos: 4 * GIB }));
    const serit = screen.getByRole('region', { name: 'Kaynak uyarısı' });
    expect(serit.getAttribute('data-ton')).toBe('hata');
    expect(screen.getByText(/Disk dolu \(5 GB altı\): 4,0 GB boş/)).toBeTruthy();
    fireEvent.click(screen.getByText('Ayrıntı'));
    expect(screen.getByText('Boş disk')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Kaynak günlüğü' })).toBeTruthy();
  });
});

describe('bellek kademesi bağlamı', () => {
  it('sağlayıcı yoksa normal', () => {
    const { result } = renderHook(() => useBellekKademesi());
    expect(result.current).toBe('normal');
    const sarili = renderHook(() => useBellekKademesi(), {
      wrapper: ({ children }) => createElement(BellekKademeBaglami.Provider, { value: 'uyari' }, children),
    });
    expect(sarili.result.current).toBe('uyari');
  });
});
