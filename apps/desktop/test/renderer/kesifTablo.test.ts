// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { KesifAlani } from '@ofis/contracts';
import { Kesif } from '../../src/renderer/sekmeler/ortamlar/Kesif.js';
import { ofisIle, olay, sahteKopru, SahteHata } from './yardimci.js';

afterEach(cleanup);
const alan = (ad: string, ek: Partial<KesifAlani> = {}): KesifAlani => ({
  alan: ad, kaynaklar: ['elle'], elle: true, kurumIdler: [], uyari: 'yaklasiyor', ns: [], mx: [], adresler: [],
  kayitBitisGun: null, kayitFarkiGun: null,
  sicil: { durum: 'tamam', kaynak: 'rdap', bitis: '2026-12-18T00:00:00Z', bitisGun: '2026-12-18', kalanGun: 24,
    kayitSirketi: 'Örnek', dogrulamaAt: 100, sonDenemeAt: 100, hata: null, bayat: false }, ...ek,
});
const liste = (alanlar: KesifAlani[], gizli = false) => ({ gizli, alanlar, observedAt: null, taraniyor: false, uyariEsigiGun: 45, bootstrapTarihi: '2026-01-01' });
const kur = (isleyiciler: Parameters<typeof sahteKopru>[0]) => {
  const kopru = sahteKopru(isleyiciler);
  return { kopru, ...ofisIle(createElement(Kesif, { kurumId: 'ark', arama: '', eslesmeDegisti: () => undefined }), { kopru }) };
};
describe('Keşif tablosu', () => {
  it('uyarıları, eski doğrulanmış tarihi ve sicil durumlarını gösterir', async () => {
    const a = alan('atlas.com');
    const b = alan('eski.com', { elle: false, uyari: 'gecti', sicil: { ...a.sicil, durum: 'hata', hata: 'zaman_asimi', bayat: true, kalanGun: -1 } });
    const c = alan('ornek.tr', { uyari: 'bilinmiyor', sicil: { ...a.sicil, durum: 'desteklenmiyor', bitis: null, bitisGun: null, kalanGun: null } });
    const { kopru } = kur({ 'kesif.liste': () => liste([a, b, c]) });
    await screen.findByText('atlas.com');
    expect(screen.getByText('1 alan adının bitişine 45 günden az kaldı')).toBeTruthy();
    expect(screen.getByText('1 alan adının bitişi geçti')).toBeTruthy();
    const satirlar = within(screen.getByRole('table')).getAllByRole('row');
    expect(within(satirlar[1]!).getByText('24 gün kaldı').closest('[data-ton]')?.getAttribute('data-ton')).toBe('uyari');
    expect(within(satirlar[1]!).getByText('atlas.com')).toBeTruthy();
    expect(screen.getByText('1 gün önce geçti')).toBeTruthy();
    expect(screen.getByText('Eski veri')).toBeTruthy();
    expect(screen.getByText('Sorgu zaman aşımına uğradı')).toBeTruthy();
    expect(within(satirlar[2]!).getByText('2026-12-18')).toBeTruthy();
    expect(screen.getByText('Sicil sorgulanamıyor')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sil: eski.com' })).toBeNull();
    expect(kopru.cagrilar[0]).toEqual({ method: 'kesif.liste', params: { kurumId: 'ark' } });
  });
  it('ekleme, hata, silme ve tarama isteklerini iletir; olay yeniler', async () => {
    const { kopru, olaylar } = kur({ 'kesif.liste': () => liste([alan('ornek.com')]),
      'kesif.alanEkle': () => { throw new SahteHata('alan_var', 'hata'); },
      'kesif.alanSil': () => ({ alan: 'ornek.com' }), 'kesif.tara': () => ({ baslatildi: true, alanSayisi: 1 }) });
    await screen.findByText('ornek.com');
    fireEvent.change(screen.getByLabelText('Alan adı'), { target: { value: 'ORNEK.COM' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ekle' }));
    await screen.findByText('Bu alan adı zaten izleniyor.');
    expect(kopru.cagrilar).toContainEqual({ method: 'kesif.alanEkle', params: { alan: 'ORNEK.COM' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sil: ornek.com' }));
    await waitFor(() => expect(kopru.cagrilar).toContainEqual({ method: 'kesif.alanSil', params: { alan: 'ornek.com' } }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Şimdi tara' })).not.toHaveProperty('disabled', true));
    fireEvent.click(screen.getByRole('button', { name: 'Şimdi tara' }));
    await waitFor(() => expect(kopru.cagrilar).toContainEqual({ method: 'kesif.tara', params: {} }));
    const once = kopru.cagrilar.filter((c) => c.method === 'kesif.liste').length;
    act(() => olaylar.ekle(olay('kesif.guncellendi', { alanSayisi: 1, uyariSayisi: 0, hataSayisi: 0 })));
    await waitFor(() => expect(kopru.cagrilar.filter((c) => c.method === 'kesif.liste').length).toBeGreaterThan(once));
  });
  it('kırpılmış listeyi belirtir', async () => {
    kur({ 'kesif.liste': () => ({ ...liste([alan('ornek.com')]), kirpildi: true }) });
    expect(await screen.findByText('Liste çok uzun; sondaki alanların ayrıntısı gösterilmiyor')).toBeTruthy();
  });
  it('kayıt modunda alanları gizler', async () => {
    kur({ 'kesif.liste': () => liste([], true) });
    expect(await screen.findByText('Kayıt modunda gizli')).toBeTruthy();
    expect(screen.queryByLabelText('Alan adı')).toBeNull();
  });
});
