// @vitest-environment jsdom
// Claude yetenekleri Faz 1 arayüzü: düşünme seçici, kullanım satırı, bilgi olayları, komut menüsü.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import type { KayitliOlay } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { gonderimIstegi, effortDesteklenir } from '../../src/renderer/sekmeler/composer/kime.js';
import { GorevKarti } from '../../src/renderer/sekmeler/gorev/GorevKarti.js';
import { gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { belirtecMetni, kullanimMetni } from '../../src/renderer/sekmeler/gorev/kosuBilgisi.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const o = (id: number, type: string, ek: Record<string, unknown> = {}): KayitliOlay =>
  ({ id, ts: 1000 + id, type, gorevId: 'g1', runId: 'r1', calisanId: 'c1', ...ek }) as unknown as KayitliOlay;
const olaylar = (provider = 'claude'): KayitliOlay[] => [
  o(1, 'gorev.olustu'), o(2, 'gorev.basladi'),
  o(3, 'usage', { in: 1000, out: 100, costUsd: 0.05, provider }),
  o(4, 'usage', { in: 12_300, out: 1100, costUsd: 0.12 }),
  o(5, 'bilgi', { tur: 'sikistirma', metin: 'x', onceToken: 9000, sonraToken: 1200 }),
  o(6, 'bilgi', { tur: 'mcp', metin: 'sunucu-a bağlanamadı' }),
  o(7, 'bilgi', { tur: 'yapilacaklar', metin: '', yapilacaklar: [
    { metin: 'Testleri yaz', durum: 'bitti' }, { metin: 'Kodu düzelt', durum: 'suruyor' }, { metin: 'Raporla', durum: 'bekliyor' },
  ] }),
  o(8, 'gorev.bitti'),
];
const kadro = (saglayici: string) => () => ({
  calisanlar: [{ id: 'c1', takmaAd: 'c1', saglayici, hesapId: 'h1', tur: 'rol' }], hesaplar: [],
});

describe('kullanım ve bilgi olayları', () => {
  it('son usage değeri gösterilir, toplanmaz', () => {
    const [g] = gorevKayitlari(olaylar());
    expect(g?.bilgiler.kullanim).toEqual({ giris: 12_300, cikis: 1100, maliyet: 0.12 });
    expect(kullanimMetni(g!.bilgiler.kullanim!)).toBe('≈ $0,12 · 12,3k giriş / 1,1k çıkış token');
    expect(belirtecMetni(950)).toBe('950');
  });

  it('görev kartı satırı, rozeti, MCP uyarısını ve yapılacakları çizer', () => {
    const [g] = gorevKayitlari(olaylar());
    ofisIle(createElement(GorevKarti, { g: g! }), { kopru: sahteKopru({}) });
    const satir = screen.getByText(/Son koşu: ≈ \$0,12/);
    expect(satir.getAttribute('title')).toBe('API eşdeğeri tahmin, fatura değil');
    expect(screen.getByText('Bağlam özetlendi (9k → 1,2k token)')).toBeTruthy();
    expect(screen.getByText(/MCP uyarısı: sunucu-a bağlanamadı/)).toBeTruthy();
    const liste = screen.getByRole('list', { name: 'Ajanın yapılacaklar listesi' });
    expect(within(liste).getAllByRole('listitem')).toHaveLength(3);
    expect(within(liste).getByText(/Sürüyor:/)).toBeTruthy();
  });
});

describe('komut menüsü', () => {
  function kart(liste: KayitliOlay[]) {
    const [g] = gorevKayitlari(liste);
    const kopru = sahteKopru({});
    ofisIle(createElement(GorevKarti, { g: g! }), { kopru });
    return { g: g!, kopru };
  }

  it('son koşu Claude ise var, metin kutusunu doldurur; kadro RPC çağrılmaz', async () => {
    const { g, kopru } = kart(olaylar());
    expect(g.sonSaglayici).toBe('claude');
    const menu = await screen.findByLabelText('Komutlar');
    fireEvent.change(menu, { target: { value: '/compact' } });
    expect((screen.getByLabelText(/Yanıt yaz/) as HTMLTextAreaElement).value).toBe('/compact ');
    expect(kopru.cagrilar.some((c) => c.method === 'calisan.liste')).toBe(false);
  });

  it('son koşu Codex ise, sağlayıcı bilinmiyorsa ya da görev hatayla bittiyse yok', () => {
    kart(olaylar('codex'));
    expect(screen.queryByLabelText('Komutlar')).toBeNull();
    cleanup();
    kart(olaylar().map((x) => ({ ...x, provider: undefined }) as unknown as KayitliOlay));
    expect(screen.queryByLabelText('Komutlar')).toBeNull();
    cleanup();
    kart([...olaylar().slice(0, -1), o(8, 'gorev.hata')]);
    expect(screen.queryByLabelText('Komutlar')).toBeNull();
  });

  it('zincirde menü ilk adımın değil son koşunun sağlayıcısına göre', () => {
    const iki = [...olaylar('claude'), o(9, 'gorev.basladi'), o(10, 'usage', { runId: 'r2', in: 1, out: 1, provider: 'codex' }), o(11, 'gorev.bitti', { runId: 'r2' })];
    const { g } = kart(iki);
    expect(g.sonRunId).toBe('r2');
    expect(screen.queryByLabelText('Komutlar')).toBeNull();
  });
});

describe('düşünme seçici', () => {
  it('effort gorev.olustur params içine gider; varsayılan gönderilmez', () => {
    const p = (effort: 'xhigh' | '') => gonderimIstegi({
      secim: { tur: 'calisan', id: 'c1' }, prompt: 'iş', projeId: '', model: '', effort, yine: false,
    }).params;
    expect(p('xhigh')['effort']).toBe('xhigh');
    expect('effort' in p('')).toBe(false);
  });

  it('Composer seçimi RPC çağrısına taşır', async () => {
    const kopru = sahteKopru({
      'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'calisan.liste': kadro('claude'),
      'gorev.olustur': () => ({ gorevId: 'g', kosuId: 'k', durum: 'kuyrukta' }),
    });
    ofisIle(createElement(Composer, { istek: { calisanId: 'c1', n: 1 } }), { kopru });
    fireEvent.change(await screen.findByLabelText('Düşünme'), { target: { value: 'high' } });
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'bir iş' } });
    fireEvent.click(screen.getByRole('button', { name: 'Görevi ver' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'gorev.olustur')).toBeTruthy());
    expect(kopru.cagrilar.find((c) => c.method === 'gorev.olustur')?.params).toMatchObject({ calisanId: 'c1', effort: 'high' });
  });

  it('desteklenmeyen effort model listesi varsa elenir', () => {
    const m = [{ deger: 'm1', effortlar: ['low', 'high'] }];
    expect(effortDesteklenir(m, 'm1', 'max')).toBe(false);
    expect(effortDesteklenir(m, 'm1', 'high')).toBe(true);
    expect(effortDesteklenir(null, 'm1', 'max')).toBe(true);
  });
});
