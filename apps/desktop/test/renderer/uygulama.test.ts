// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KayitliOlay } from '@ofis/contracts';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { sahteKopru, type SahteKopru } from './yardimci.js';
import { sekmeyeGit } from './sekmeGit.js';
import { sahteYuzey } from './yardimci.js';

// Gerçek xterm yerine sahte yüzey: Görevler ve Terminal görünümü paneli jsdom'da kurulabilsin.
vi.mock('../../src/renderer/sekmeler/terminal/xtermKur.js', () => ({ xtermKur: () => sahteYuzey() }));

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

function ac(ek: Record<string, () => unknown> = {}, hazirla?: (k: SahteKopru) => void): SahteKopru {
  const kopru = sahteKopru({
    'ofis.durum': () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: false }),
    'kurum.eslemeKartlari': () => [],
    ...ek,
  });
  hazirla?.(kopru);
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  render(createElement(Uygulama));
  return kopru;
}

describe('panel kabuğu', () => {
  it('grup şeridi eksiksiz; ok tuşlarıyla sekmeler arasında odak ve seçim değişir', async () => {
    ac();
    const sekmeler = await screen.findAllByRole('tab');
    expect(sekmeler.map((s) => s.textContent)).toEqual(['İş Kabul', 'Görevler', 'Canlı akış', 'Teslim']);
    expect(sekmeler[0]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(sekmeler[0] as HTMLElement, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Görevler' }).getAttribute('aria-selected')).toBe('true');
    sekmeyeGit('Finans');
    expect(screen.getByRole('tab', { name: 'Finans' }).getAttribute('aria-selected')).toBe('true');
    sekmeyeGit('Teslim');
    expect(await screen.findByText('Henüz bildirim yok.')).toBeTruthy();
  });

  it('⌘1–⌘6 kurum seçer; Finans sekmesi Meanval dışında notu gösterir', async () => {
    const kopru = ac({ 'finans.yenile': () => { throw new Error('çağrılmamalı'); } });
    expect((await screen.findByRole('radio', { name: 'Tümü' })).getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(window, { key: '3', metaKey: true });
    expect(screen.getByRole('radio', { name: 'Kişisel' }).getAttribute('aria-checked')).toBe('true');
    sekmeyeGit('Finans');
    expect(screen.getByText("Müşteri finansı yalnız Meanval'de tutulur.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "Meanval'e geç" }));
    expect(screen.getByRole('radio', { name: 'Meanval' }).getAttribute('aria-checked')).toBe('true');
    expect(kopru.cagrilar.some((c) => c.method === 'finans.yenile' && (c.params as { elle: boolean }).elle === undefined)).toBe(false);
    fireEvent.keyDown(window, { key: '1', metaKey: true });
    expect(screen.getByRole('radio', { name: 'Tümü' }).getAttribute('aria-checked')).toBe('true');
  });

  it('üst bar: Meanval logosu var; kayıt modu düğmesi yok ve host\'a mod isteği gitmez (K1)', async () => {
    const kopru = ac();
    await screen.findByRole('radiogroup', { name: 'Kurum' });
    expect(document.querySelector('.ust-bar h1 svg.marka-logo')).not.toBeNull();
    expect(screen.queryByRole('button', { name: /Kayıt modu/ })).toBeNull();
    expect(kopru.cagrilar.some((c) => c.method === 'kayitModu.ayarla')).toBe(false);
  });

  it('kurumu belirsiz proje varsa ilk açılışta eşleme kartı öne çıkar', async () => {
    ac({ 'kurum.eslemeKartlari': () => [{ kartId: '123e4567-e89b-42d3-a456-426614174001', projeId: 'belirsiz', onerilenKurumId: 'meanval', secenekler: ['meanval', 'diger'] }] });
    await waitFor(() => expect(screen.getByRole('tab', { name: /Kurum eşleme/ }).getAttribute('aria-selected')).toBe('true'));
    expect(await screen.findByText('belirsiz')).toBeTruthy();
  });

  it('ofis.yaml kurumları YAML sırası ve rengiyle gelir; seçim yeniden bağlanışta Tümü\'ne sıfırlanmaz', async () => {
    const girdi = {
      kurumlar: [
        { id: 'okul-ornek', ad: 'Okul Örnek', renk: '#112233' },
        { id: 'meanval', ad: 'Meanval', renk: '#2F80ED' },
        { id: 'kisisel', ad: 'Kişisel', renk: '#56CCF2' },
      ],
      odalar: [{ id: 'yonetim', ad: 'Genel Müdür' }],
      calisanlar: [{ id: 'genel-mudur', oda: 'yonetim', tur: 'yonetim' }],
      projeler: [],
    };
    const kopru = ac({ 'sahne.yerlesim': () => ({ girdi, kayitModu: false, calisiyor: [], observedAt: 1 }) });
    kopru.baglantiGonder({ durum: 'bagli', hostVersion: '0.0.0', protocolVersion: 1 });
    await waitFor(() => expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['Tümü', 'Okul Örnek', 'Meanval', 'Kişisel']));
    // Renk: ilk çip YAML'daki renkle (jsdom hex'i rgb'ye çevirir).
    const nokta = screen.getByRole('radio', { name: 'Okul Örnek' }).querySelector<HTMLElement>('.nokta');
    expect(nokta?.style.background).toBe('rgb(17, 34, 51)');
    fireEvent.keyDown(window, { key: '2', metaKey: true });
    expect(screen.getByRole('radio', { name: 'Okul Örnek' }).getAttribute('aria-checked')).toBe('true');
    // Kopuş + yeniden bağlanış (bağlantı revizyonu): seçim korunur.
    kopru.baglantiGonder({ durum: 'kopuk', neden: 'soket kapandı', sonrakiDenemeMs: 2000 });
    kopru.baglantiGonder({ durum: 'bagli', hostVersion: '0.0.0', protocolVersion: 1 });
    await waitFor(() => expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['Tümü', 'Okul Örnek', 'Meanval', 'Kişisel']));
    expect(screen.getByRole('radio', { name: 'Okul Örnek' }).getAttribute('aria-checked')).toBe('true');
  });

  it('host bağlı değilken bağlantı mesajı ve yeniden bağlan düğmesi görünür', async () => {
    const kopru = ac();
    kopru.baglantiGonder({ durum: 'kopuk', neden: 'soket kapandı', sonrakiDenemeMs: 2000 });
    expect(await screen.findByText(/Host'a bağlanılamıyor/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Yeniden bağlan' })).toBeTruthy();
  });

  describe('Terminal görünümü', () => {
    const TERM = '11111111-1111-4111-8111-111111111111';
    const OTURUM = '22222222-2222-4222-8222-222222222222';
    const HEDEF = { tur: 'proje' as const, projeId: 'alfa', ad: 'Alfa' };
    const terminalIsleyicileri = {
      'terminal.liste': () => ({ oturumlar: [{ termId: TERM, sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-is', durum: 'canli', baslangic: 1, sonEtkinlik: 10 }] }),
      'terminal.kabukListe': () => ({ oturumlar: [] }),
      'terminal.abone': () => ({ ok: true, nesil: 1, eksikGecmis: false }),
      'terminal.birak': () => ({ ok: true }),
      'terminal.onay': () => ({ ok: true }),
      'terminal.yaz': () => ({ ok: true }),
      'terminal.boyut': () => ({ ok: true }),
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
    };
    const dugme = () => screen.getByRole('button', { name: 'Terminal' });
    const gorunumAcik = () => document.querySelector('#panel-terminal:not([hidden]) > .trm-gorunum') !== null;

    it('Terminal düğmesi Sahne anahtarının hemen solunda; tıklayınca açılır, sekme seçince kapanır', async () => {
      ac(terminalIsleyicileri);
      await screen.findByRole('radiogroup', { name: 'Kurum' });
      const d = dugme();
      expect(d.className).toContain('terminal-anahtari');
      expect(d.getAttribute('aria-pressed')).toBe('false');
      const sahne = d.parentElement?.querySelector('.sahne-anahtari');
      if (sahne) expect(d.nextElementSibling).toBe(sahne);
      fireEvent.click(d);
      expect(dugme().getAttribute('aria-pressed')).toBe('true');
      await waitFor(() => expect(gorunumAcik()).toBe(true));
      expect(document.querySelector('#panel-gorevler')?.hasAttribute('hidden')).toBe(true);
      fireEvent.click(screen.getByRole('tab', { name: 'Görevler' }));
      expect(dugme().getAttribute('aria-pressed')).toBe('false');
      expect(document.querySelector('#panel-terminal')?.hasAttribute('hidden')).toBe(true);
    });

    it('Terminal → Görevler → Terminal geçişinde aynı termId\'ye aynı anda tek abonelik', async () => {
      const kopru = ac(terminalIsleyicileri);
      await screen.findByRole('radiogroup', { name: 'Kurum' });
      const bakiye = () => {
        let n = 0; let en = 0;
        for (const c of kopru.cagrilar) {
          if (c.method === 'terminal.abone') n += 1;
          else if (c.method === 'terminal.birak') n -= 1;
          en = Math.max(en, n);
        }
        return { n, en };
      };
      const abone = () => kopru.cagrilar.filter((c) => c.method === 'terminal.abone').length;
      fireEvent.click(dugme());
      await waitFor(() => expect(gorunumAcik()).toBe(true));
      await waitFor(() => expect(bakiye().n).toBe(1));
      fireEvent.click(screen.getByRole('tab', { name: 'Görevler' }));
      await waitFor(() => expect(abone()).toBe(2));
      fireEvent.click(dugme());
      await waitFor(() => expect(abone()).toBe(3));
      fireEvent.click(screen.getByRole('tab', { name: 'Görevler' }));
      await waitFor(() => expect(abone()).toBe(4));
      expect(bakiye()).toEqual({ n: 1, en: 1 });
    });

    it('Composer\'dan terminal açılınca görünüm açıksa Görevler\'e atlanmaz', async () => {
      const T2 = '33333333-3333-4333-8333-333333333333';
      ac({
        ...terminalIsleyicileri,
        'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
        'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
        'terminal.secim': () => ({ hedef: HEDEF, hesapId: 'claude-is', hesapAd: 'İş', saglayici: 'claude', hassasiyet: 'is', guven: 'acik' }),
        'terminal.isVer': () => ({ termId: T2, sessionId: OTURUM, yeni: true, hedef: HEDEF }),
      });
      await screen.findByRole('radiogroup', { name: 'Kurum' });
      fireEvent.click(dugme());
      await waitFor(() => expect(gorunumAcik()).toBe(true));
      fireEvent.change(await screen.findByLabelText('Görev metni'), { target: { value: 'yeni iş' } });
      const git = screen.getByRole('button', { name: 'Terminalde aç' }) as HTMLButtonElement;
      await waitFor(() => expect(git.disabled).toBe(false));
      fireEvent.click(git);
      await waitFor(() => expect(screen.getByRole('button', { name: /Alfa/ })).toBeTruthy());
      expect(gorunumAcik()).toBe(true);
      expect(dugme().getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('tab', { name: 'Görevler' }).getAttribute('aria-selected')).not.toBe('true');
    });

    describe('ayrık pencere', () => {
      /** Köprünün pencere üyeleri: `itle` ana pencereye ayrık durumu iter. */
      function pencereli() {
        const pencere = vi.fn<(e: string, t?: string) => Promise<{ ok: true }>>(() => Promise.resolve({ ok: true }));
        const dinleyiciler = new Set<(d: { ayrik: boolean }) => void>();
        const hazirla = (k: SahteKopru) => Object.assign(k, {
          pencereTuru: 'ana',
          terminalPenceresi: pencere,
          terminalPenceresiDurumu: (cb: (d: { ayrik: boolean }) => void) => {
            dinleyiciler.add(cb);
            cb({ ayrik: false });
            return () => void dinleyiciler.delete(cb);
          },
        });
        const itle = (ayrik: boolean) => act(() => { for (const cb of dinleyiciler) cb({ ayrik }); });
        return { pencere, hazirla, itle };
      }

      it('"Ayrı pencerede aç" ayir ister; ayrık durum görünümü kapatır, hiç panel/abonelik yok, Terminal düğmesi öne getirir', async () => {
        const p = pencereli();
        const kopru = ac(terminalIsleyicileri, p.hazirla);
        await screen.findByRole('radiogroup', { name: 'Kurum' });
        fireEvent.click(dugme());
        fireEvent.click(await screen.findByRole('button', { name: 'Ayrı pencerede aç' }));
        expect(p.pencere).toHaveBeenCalledWith('ayir');
        p.itle(true);
        await waitFor(() => expect(gorunumAcik()).toBe(false));
        const abone = kopru.cagrilar.filter((c) => c.method === 'terminal.abone').length;
        const birak = kopru.cagrilar.filter((c) => c.method === 'terminal.birak').length;
        fireEvent.click(screen.getByRole('tab', { name: 'Görevler' }));
        expect(await screen.findByText(/Terminaller ayrı pencerede/)).toBeTruthy();
        await new Promise((r) => setTimeout(r, 30));
        expect(document.querySelector('.trm-panel-kap')).toBeNull();
        expect(kopru.cagrilar.filter((c) => c.method === 'terminal.abone').length).toBe(abone);
        expect(abone - birak).toBe(0);
        fireEvent.click(dugme());
        expect(p.pencere).toHaveBeenLastCalledWith('goster');
        expect(gorunumAcik()).toBe(false);
      });

      it('ayrıkken Görevler kartından "Terminalde devam et" oturumu ayrık pencerede gösterir', async () => {
        const T3 = '44444444-4444-4444-8444-444444444444';
        const p = pencereli();
        const kopru = ac({
          ...terminalIsleyicileri,
          'kosu.hariciYap': () => ({ kosuId: 'r1', durum: 'external', komutDosyasi: '/x/r.command', terminal: { sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-is' } }),
          'terminal.surdur': () => ({ termId: T3 }),
        }, p.hazirla);
        await screen.findByRole('radiogroup', { name: 'Kurum' });
        p.itle(true);
        const o = (id: number, type: string, ek: Record<string, unknown> = {}) =>
          ({ id, ts: 1000 + id, type, gorevId: 'g1', runId: 'r1', calisanId: 'c1', ...ek }) as unknown as KayitliOlay;
        act(() => {
          for (const x of [o(11, 'gorev.olustu'), o(12, 'gorev.basladi'), o(13, 'adim.basladi', { adimId: 'a1', provider: 'claude' }),
            o(14, 'gorev.hata', { durum: 'hata', neden: 'interrupted' })]) kopru.olayGonder(x);
        });
        fireEvent.click(screen.getByRole('tab', { name: 'Görevler' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Terminalde devam et' }));
        await waitFor(() => expect(p.pencere).toHaveBeenCalledWith('goster', T3));
        expect(kopru.cagrilar.some((c) => c.method === 'terminal.abone')).toBe(false);
      });

      it('ayrıkken Composer\'dan açılan iş ayrık pencerede gösterilir, Görevler\'e geçilmez', async () => {
        const T2 = '33333333-3333-4333-8333-333333333333';
        const p = pencereli();
        const kopru = ac({
          ...terminalIsleyicileri,
          'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: null }),
          'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
          'terminal.secim': () => ({ hedef: HEDEF, hesapId: 'claude-is', hesapAd: 'İş', saglayici: 'claude', hassasiyet: 'is', guven: 'acik' }),
          'terminal.isVer': () => ({ termId: T2, sessionId: OTURUM, yeni: true, hedef: HEDEF }),
        }, p.hazirla);
        await screen.findByRole('radiogroup', { name: 'Kurum' });
        p.itle(true);
        fireEvent.change(await screen.findByLabelText('Görev metni'), { target: { value: 'yeni iş' } });
        const git = screen.getByRole('button', { name: 'Terminalde aç' }) as HTMLButtonElement;
        await waitFor(() => expect(git.disabled).toBe(false));
        fireEvent.click(git);
        await waitFor(() => expect(p.pencere).toHaveBeenCalledWith('goster', T2));
        expect(screen.getByRole('tab', { name: 'Görevler' }).getAttribute('aria-selected')).not.toBe('true');
        expect(kopru.cagrilar.some((c) => c.method === 'terminal.abone')).toBe(false);
      });
    });
  });
});
