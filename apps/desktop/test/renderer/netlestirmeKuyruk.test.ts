// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { Netlestirme } from '../../src/renderer/sekmeler/musteriler/netlestirme/Netlestirme.js';
import { ofisIle, sahteKopru } from './yardimci.js';
afterEach(cleanup);
it('adayları topluca eler ve geri alır', async () => {
  let elendi = false; const oge = { kume: 'repo:a/b', baslik: 'Örnek iş', durum: 'acik', kartDurumu: null, siraPuani: 200, uyeSayisi: 1, turler: ['repo'], yenidenAcildi: false, yeniKanit: false, bekleyenMakbuz: false, elemeNedeni: null, bitisGun: null, kalanGun: null, canli: false, showcaseMusteriId: null };
  const kopru = sahteKopru({ 'netlestirme.kuyruk': (p) => { const kapsam = (p as { kapsam: string }).kapsam; return ({ gizli: false, kapsam, sayilar: { acik: 1, ertelenen: 0, elenen: 0, yazildi: 0 }, ogeler: (kapsam === 'elenen') === elendi ? [oge] : [] }); }, 'musteri.liste': () => ({ gizli: false, durum: 'guncel', kesitAt: null, cekildiAt: null, nesil: 1, esitleniyor: false, sonHata: null, musteriler: [] }), 'netlestirme.topluEle': () => { elendi = true; return { elenenKumeler: [oge.kume], elenenAdayAdedi: 1 }; }, 'netlestirme.geriAl': () => { elendi = false; return { acilanKumeler: [oge.kume], acilanAdayAdedi: 1 }; } });
  ofisIle(createElement(Netlestirme, { aktif: true }), { kopru }); await screen.findByRole('button', { name: 'Örnek iş' });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seç: Örnek iş' })); fireEvent.click(screen.getByRole('button', { name: 'Seçilenleri ele' }));
  await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'netlestirme.topluEle')).toBe(true));
  fireEvent.change(screen.getByLabelText('Görünüm'), { target: { value: 'elenen' } }); await screen.findByRole('button', { name: 'Örnek iş' });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seç: Örnek iş' })); fireEvent.click(screen.getByRole('button', { name: 'Seçilenleri geri al' }));
  await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'netlestirme.geriAl')).toBe(true));
});
