// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { IlanDurumSonucu, IlanSuren } from '@ofis/contracts';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IlanSeridi } from '../../src/renderer/ortak/IlanSeridi.js';
import { ofisIle, olay, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const SUREN: IlanSuren = {
  taramaId: '11111111-1111-4111-8111-111111111111',
  termId: '22222222-2222-4222-8222-222222222222',
  sessionId: '33333333-3333-4333-8333-333333333333',
  hesapId: 'kisisel-claude',
  konu: 'is-arama',
};
const DURUM: IlanDurumSonucu = {
  etkin: true, hazir: { hesap: true, chrome: true, cv: true }, vadesiGeldi: true,
  sonTarama: null, sonraki: null, suren: null, sayilar: { yeni: 0, uygun: 0, basvuruldu: 0 },
};
const SERIT_METNI = 'İş taraması başlayalım mı?';

function ilanOlayi(vadesiGeldi: boolean) {
  return olay('ilan.guncellendi', { yeniSayisi: 0, uygunSayisi: 0, basvuruSayisi: 0, vadesiGeldi });
}

describe('İş taraması şeridi', () => {
  it('vade geldiğinde açılır, tarama sürerken kapanır ve modül kapalıyken görünmez', async () => {
    let durum = { ...DURUM, vadesiGeldi: false };
    const kopru = sahteKopru({ 'ilan.durum': () => durum });
    const { olaylar } = ofisIle(createElement(IlanSeridi, { bagli: true, onTerminal: vi.fn() }), { kopru });
    await act(async () => {});
    expect(screen.queryByText(SERIT_METNI)).toBeNull();

    durum = DURUM;
    act(() => olaylar.ekle(ilanOlayi(true)));
    expect(await screen.findByText(SERIT_METNI)).toBeTruthy();

    durum = { ...DURUM, suren: SUREN };
    act(() => olaylar.ekle(ilanOlayi(true)));
    await waitFor(() => expect(screen.queryByText(SERIT_METNI)).toBeNull());

    durum = { ...DURUM, etkin: false };
    await act(async () => { olaylar.ekle(olay('config.degisti')); });
    expect(screen.queryByText(SERIT_METNI)).toBeNull();
  });

  it('Başlat bir kez çağırır ve dönen kişisel terminali açar', async () => {
    const onTerminal = vi.fn();
    let durum = DURUM;
    const kopru = sahteKopru({
      'ilan.durum': () => durum,
      'ilan.baslat': () => {
        durum = { ...DURUM, suren: SUREN };
        return SUREN;
      },
    });
    ofisIle(createElement(IlanSeridi, { bagli: true, onTerminal }), { kopru });
    const baslat = await screen.findByRole('button', { name: 'Başlat' });
    fireEvent.click(baslat);
    fireEvent.click(baslat);
    await waitFor(() => expect(onTerminal).toHaveBeenCalledTimes(1));
    expect(kopru.cagrilar.filter(({ method }) => method === 'ilan.baslat')).toEqual([{ method: 'ilan.baslat', params: {} }]);
    expect(onTerminal).toHaveBeenCalledWith({
      termId: SUREN.termId, sessionId: SUREN.sessionId, hesapId: SUREN.hesapId,
      hedef: { tur: 'kisisel', konu: SUREN.konu }, baslik: 'İş taraması',
    });
    await waitFor(() => expect(screen.queryByText(SERIT_METNI)).toBeNull());
  });

  it.each([['Sonra', 'sonra'], ['Bu turu atla', 'atla']])('%s seçimi %s kipini gönderir', async (ad, kip) => {
    let durum = DURUM;
    const onTerminal = vi.fn();
    const kopru = sahteKopru({
      'ilan.durum': () => durum,
      'ilan.ertele': () => {
        durum = { ...DURUM, vadesiGeldi: false, sonraki: 1_800_000_000_000 };
        return { vadesiGeldi: false, sonraki: durum.sonraki };
      },
    });
    ofisIle(createElement(IlanSeridi, { bagli: true, onTerminal }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: ad }));
    await waitFor(() => expect(screen.queryByText(SERIT_METNI)).toBeNull());
    expect(kopru.cagrilar).toContainEqual({ method: 'ilan.ertele', params: { kip } });
    expect(onTerminal).not.toHaveBeenCalled();
  });

  it.each(['ilan_kapali', 'kayit_modu', 'bilinmeyen_metod'])('%s durum ve başlatma hatalarını sessizce gizler', async (kod) => {
    let hata = true;
    const onTerminal = vi.fn();
    const kopru = sahteKopru({
      'ilan.durum': () => { if (hata) throw new SahteHata(kod, 'Gizli mesaj'); return DURUM; },
      'ilan.baslat': () => { throw new SahteHata(kod, 'Gizli mesaj'); },
    });
    const { olaylar } = ofisIle(createElement(IlanSeridi, { bagli: true, onTerminal }), { kopru });
    await act(async () => {});
    expect(screen.queryByText(SERIT_METNI)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();

    hata = false;
    act(() => olaylar.ekle(ilanOlayi(true)));
    fireEvent.click(await screen.findByRole('button', { name: 'Başlat' }));
    await waitFor(() => expect(screen.queryByText(SERIT_METNI)).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onTerminal).not.toHaveBeenCalled();
  });

  it('Chrome meşgul hatasını gösterir', async () => {
    const kopru = sahteKopru({
      'ilan.durum': () => DURUM,
      'ilan.baslat': () => { throw new SahteHata('chrome_mesgul', 'Ham hata'); },
    });
    ofisIle(createElement(IlanSeridi, { bagli: true, onTerminal: vi.fn() }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Başlat' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Chrome başka bir oturumda kullanılıyor.');
  });

  it.each([
    { bagli: false, kayitModu: false, modDogrulandi: true },
    { bagli: true, kayitModu: true, modDogrulandi: true },
    { bagli: true, kayitModu: false, modDogrulandi: false },
  ])('bağlantı veya kayıt modu kapısı kapalıyken hosta sormaz (%j)', async ({ bagli, kayitModu, modDogrulandi }) => {
    const kopru = sahteKopru({ 'ilan.durum': () => DURUM });
    ofisIle(createElement(IlanSeridi, { bagli, onTerminal: vi.fn() }), { kopru, kayitModu, modDogrulandi });
    await act(async () => {});
    expect(kopru.cagrilar).toEqual([]);
    expect(screen.queryByText(SERIT_METNI)).toBeNull();
  });
});
