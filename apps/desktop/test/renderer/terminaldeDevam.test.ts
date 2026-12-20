// @vitest-environment jsdom
// "Terminalde devam et": host terminal kaynağı verirse oturum gömülü terminalde sürdürülür ve sekme açılır;
// kaynak yoksa, geri çağrı yoksa, kayıt modunda ya da terminal reddedilirse komut dosyası davranışı kalır.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { KayitliOlay } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GorevKarti } from '../../src/renderer/sekmeler/gorev/GorevKarti.js';
import { gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import type { TerminalSekmesi } from '../../src/renderer/sekmeler/terminal/TerminalPaneli.js';
import { ofisIle, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const OTURUM = '0b5c2f9e-1d3a-4c8b-9e7f-2a6d4b8c1e30';
const TERM = '7d1e4a2b-3c5f-4e6a-8b9c-0d1e2f3a4b5c';
const HEDEF = { tur: 'proje', projeId: 'kukla', ad: 'Kukla' } as const;
const o = (id: number, type: string, ek: Record<string, unknown> = {}): KayitliOlay =>
  ({ id, ts: 1000 + id, type, gorevId: 'g1', runId: 'r1', calisanId: 'c1', ...ek }) as unknown as KayitliOlay;
const kesik = (): KayitliOlay[] => [
  o(1, 'gorev.olustu'), o(2, 'gorev.basladi'), o(3, 'adim.basladi', { adimId: 'a1', provider: 'claude' }),
  o(4, 'gorev.hata', { durum: 'hata', neden: 'interrupted' }),
];
const harici = (terminal?: unknown) => () => ({
  kosuId: 'r1', durum: 'external', komutDosyasi: '/x/resume.command', ...(terminal === undefined ? {} : { terminal }),
});
const KAYNAK = { sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-ana' };

function kart(isleyiciler: Parameters<typeof sahteKopru>[0], onTerminal?: (s: TerminalSekmesi) => void, kayitModu = false) {
  const [g] = gorevKayitlari(kesik());
  const kopru = sahteKopru(isleyiciler);
  ofisIle(createElement(GorevKarti, { g: g!, onTerminal }), { kopru, ...(kayitModu ? { kayitModu } : {}) });
  fireEvent.click(screen.getByRole('button', { name: 'Terminalde devam et' }));
  return kopru;
}

describe('Terminalde devam et', () => {
  it('kaynak varsa koşu harici yapılır, sonra terminal.surdur ile sekme açılır', async () => {
    const ac = vi.fn();
    const kopru = kart({ 'kosu.hariciYap': harici(KAYNAK), 'terminal.surdur': () => ({ termId: TERM }) }, ac);
    await waitFor(() => expect(ac).toHaveBeenCalledTimes(1));
    const sira = kopru.cagrilar.map((c) => c.method);
    expect(sira.indexOf('kosu.hariciYap')).toBeGreaterThanOrEqual(0);
    expect(sira.indexOf('kosu.hariciYap')).toBeLessThan(sira.indexOf('terminal.surdur'));
    expect(kopru.cagrilar.find((c) => c.method === 'terminal.surdur')?.params).toEqual(KAYNAK);
    expect(ac).toHaveBeenCalledWith({ termId: TERM, sessionId: OTURUM, hedef: HEDEF, hesapId: 'claude-ana', baslik: 'Kukla', uzaktan: false });
    expect(await screen.findByText('Koşu sana bırakıldı; oturum gömülü terminalde açıldı.')).toBeTruthy();
  });

  it('kaynak yoksa ya da geri çağrı yoksa terminal açılmaz, komut dosyası gösterilir', async () => {
    const ac = vi.fn();
    kart({ 'kosu.hariciYap': harici() }, ac);
    expect(await screen.findByText(/Terminalde çalıştır: \/x\/resume\.command/)).toBeTruthy();
    expect(ac).not.toHaveBeenCalled();
    cleanup();
    const kopru = kart({ 'kosu.hariciYap': harici(KAYNAK) });
    expect(await screen.findByText(/Terminalde çalıştır/)).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'terminal.surdur')).toBe(false);
  });

  it('kayıt modunda terminal.surdur çağrılmaz, yol gösterilmez', async () => {
    const ac = vi.fn();
    const kopru = kart({ 'kosu.hariciYap': harici(KAYNAK) }, ac, true);
    expect(await screen.findByText('Koşu sana bırakıldı; komut dosyası yazıldı.')).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'terminal.surdur')).toBe(false);
    expect(ac).not.toHaveBeenCalled();
  });

  it('terminal reddederse hata ve komut dosyası birlikte gösterilir', async () => {
    const ac = vi.fn();
    kart({
      'kosu.hariciYap': harici(KAYNAK),
      'terminal.surdur': () => { throw new SahteHata('hedef_gecersiz', 'Oturum bu klasöre ait değil'); },
    }, ac);
    expect((await screen.findByRole('alert')).textContent).toContain('Gömülü terminal açılamadı');
    expect(await screen.findByText(/Terminalde çalıştır/)).toBeTruthy();
    expect(ac).not.toHaveBeenCalled();
  });
});
