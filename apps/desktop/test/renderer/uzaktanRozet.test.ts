// @vitest-environment jsdom
// Bulgu P2-11 (dalga 17): telefondan gelen çalıştırma isteği (uzaktan onay kartı) Canlı akış sekme rozetinde sayılır;
// kullanıcı başka sekmedeyken de bekleyen onayı görür. Kayıt modunda sayı görünür, içerik (komut, proje) rozette yok.
import { cleanup, render, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { sahteKopru } from './yardimci.js';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

function istek(no: number, ek: Record<string, unknown> = {}) {
  const simdi = Date.now();
  return {
    istekId: `123e4567-e89b-42d3-a456-42661417430${no}`, projeId: 'Proje 1', profilId: 'dev', neden: 'dis_eylem', ts: simdi,
    sonGecerlilik: simdi + 600_000, guvenlikNedeni: null, plan: null, onaylanabilir: true, ...ek,
  };
}

function ac(kayitModu: boolean, istekler: unknown[]): void {
  const kopru = sahteKopru({
    'ofis.durum': () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu }),
    'kurum.eslemeKartlari': () => [],
    'calistir.uzaktanListe': () => ({ istekler }),
  });
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  render(createElement(Uygulama));
}

const rozet = (): string | null => document.querySelector('#sekme-canli .t-rozet')?.textContent ?? null;

describe('bulgu P2-11 · uzaktan onay rozeti', () => {
  it('İş Kabul açıkken bekleyen uzaktan istek Canlı akış rozetinde sayılır; süresi dolan sayılmaz', async () => {
    ac(false, [istek(1), istek(2), istek(3, { sonGecerlilik: Date.now() - 1 })]);
    await waitFor(() => expect(rozet()).toBe('2'));
  });

  it('kayıt modunda sayı görünür, rozet yalnız sayı taşır', async () => {
    ac(true, [istek(1)]);
    await waitFor(() => expect(rozet()).toBe('1'));
    expect(document.querySelector('#sekme-canli')?.textContent).toBe('Canlı akış1');
  });

  it('istek yokken rozet yok', async () => {
    ac(false, []);
    await waitFor(() => expect(document.querySelector('#panel-canli')).not.toBeNull());
    expect(rozet()).toBeNull();
  });
});
