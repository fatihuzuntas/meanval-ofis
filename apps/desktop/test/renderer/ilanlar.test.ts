// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { IlanDurumSonucu, IlanIsareti, IlanSatiri, IlanSuren } from '@ofis/contracts';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dizinKur, duzListe, paletSuz } from '../../src/renderer/kabuk/paletDizini.js';
import { Ilanlar } from '../../src/renderer/sekmeler/Kisisel/Ilanlar.js';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { ofisIle, olay, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const ZAMAN = Date.UTC(2026, 10, 27, 22);
const ADRES = 'https://kariyer.example/ilan/1';
const SUREN: IlanSuren = {
  taramaId: '11111111-1111-4111-8111-111111111111',
  termId: '22222222-2222-4222-8222-222222222222',
  sessionId: '33333333-3333-4333-8333-333333333333',
  hesapId: 'kisisel-claude',
  konu: 'is-arama',
};
const DURUM: IlanDurumSonucu = {
  etkin: true, hazir: { hesap: true, chrome: true, cv: false }, vadesiGeldi: false,
  sonTarama: ZAMAN, sonraki: ZAMAN + 3 * 86_400_000, suren: null, sayilar: { yeni: 1, uygun: 2, basvuruldu: 3 },
};
const ILAN: IlanSatiri = {
  anahtar: 'a'.repeat(43), puan: 84, kaynak: 'kariyer_net', durum: 'uygun',
  ilkGorulme: ZAMAN, sonGorulme: ZAMAN, basvuruAt: null,
  baslik: { sinif: 'ozel', deger: 'Yazılım Geliştirici' },
  sirket: { sinif: 'ozel', deger: 'Örnek Şirket' },
  konum: { sinif: 'ozel', deger: 'İstanbul' },
  url: { sinif: 'ozel', deger: ADRES }, eslesen: { sinif: 'ozel', deger: [] }, eksik: { sinif: 'ozel', deger: [] },
};

describe('Kişisel › İş ilanları', () => {
  it('bölüm seçilince durum, hazırlık ve ilan tablosunu gösterir', async () => {
    const kopru = sahteKopru({
      'ilan.durum': () => ({ ...DURUM, hazir: { hesap: false, chrome: false, cv: false } }),
      'ilan.liste': () => ({ ilanlar: [{ ...ILAN, durum: 'basvuruldu', basvuruAt: ZAMAN }], devami: true }),
    });
    ofisIle(createElement(Kisisel, { aktif: true, onTerminal: vi.fn() }), { kopru });
    expect(kopru.cagrilar.some(({ method }) => method.startsWith('ilan.'))).toBe(false);
    fireEvent.click(screen.getByRole('tab', { name: 'İş ilanları' }));
    const panel = screen.getByRole('tabpanel', { name: 'İş ilanları' });
    const tablo = await within(panel).findByRole('table', { name: 'İş ilanları' });
    expect(within(panel).getByText('Son görülen 1 ilan gösteriliyor. Daha eski ilanlar da var.')).toBeTruthy();
    expect(within(panel).getByText('İş taraması beklemede.')).toBeTruthy();
    expect(within(panel).getByText('Yeni 1 · Uygun 2 · Başvuruldu (beyan) 3')).toBeTruthy();
    const eksikler = within(panel).getByRole('list', { name: 'Hazırlık eksikleri' });
    expect(eksikler.textContent).toContain('Claude hesabı eksik.');
    expect(eksikler.textContent).toContain('Chrome eşlemesi eksik.');
    expect(eksikler.textContent).toContain('CV eksik.');
    for (const metin of ['Yazılım Geliştirici', 'Örnek Şirket', 'İstanbul', '84', 'Kariyer.net', 'Başvuruldu (beyan)', ADRES]) {
      expect(within(tablo).getByText(metin)).toBeTruthy();
    }
    expect(within(tablo).getByText(/İlk görülme 28 Kas 2026/)).toBeTruthy();
    expect(within(tablo).getByText(/Son görülme 28 Kas 2026/)).toBeTruthy();
    expect(within(tablo).getByText(/Başvuru \(beyan\) 28 Kas 2026/)).toBeTruthy();
    expect(panel.querySelector('[style]')).toBeNull();
  });

  it.each<{ dugme: string; isaret: IlanIsareti; etiket: string }>([
    { dugme: 'Başvuruldu', isaret: 'basvuruldu', etiket: 'Başvuruldu (beyan)' },
    { dugme: 'Vazgeç', isaret: 'vazgecildi', etiket: 'Vazgeçildi' },
    { dugme: 'Ele', isaret: 'elendi', etiket: 'Elendi' },
  ])('$dugme seçimi ilanı $isaret olarak işaretler ve listeyi yeniler', async ({ dugme, isaret, etiket }) => {
    let ilan = ILAN;
    const kopru = sahteKopru({
      'ilan.durum': () => DURUM,
      'ilan.liste': () => ({ ilanlar: [ilan], devami: false }),
      'ilan.isaretle': () => {
        ilan = { ...ilan, durum: isaret };
        return { anahtar: ilan.anahtar, durum: ilan.durum };
      },
    });
    ofisIle(createElement(Ilanlar, { aktif: true }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: dugme }));
    expect(await screen.findByRole('cell', { name: etiket })).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'ilan.isaretle', params: { anahtar: ILAN.anahtar, durum: isaret } });
  });

  it('Şimdi tara vade beklemeden doğru terminali açar ve süren taramada düğmeyi kapatır', async () => {
    let durum = DURUM;
    const onTerminal = vi.fn();
    const kopru = sahteKopru({
      'ilan.durum': () => durum, 'ilan.liste': () => ({ ilanlar: [], devami: false }),
      'ilan.baslat': () => {
        durum = { ...DURUM, suren: SUREN };
        return SUREN;
      },
    });
    ofisIle(createElement(Kisisel, { aktif: true, bolumIstegi: { bolum: 'ilan', sayac: 1 }, onTerminal }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Şimdi tara' }));
    expect(await screen.findByText('İş taraması sürüyor.')).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'ilan.baslat', params: {} });
    expect(onTerminal).toHaveBeenCalledWith({
      termId: SUREN.termId, sessionId: SUREN.sessionId, hesapId: SUREN.hesapId,
      hedef: { tur: 'kisisel', konu: SUREN.konu }, baslik: 'İş taraması',
    });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Şimdi tara' }).disabled).toBe(true);
  });

  it('komut paleti İş ilanları bölümüne gezinme eylemi verir', () => {
    const dizin = dizinKur({ sahne: null, kurumlar: [], sahneAcik: false, aksam: false, calisanlar: false });
    expect(duzListe(paletSuz(dizin, 'iş ilanları'))[0]).toMatchObject({
      etiket: 'Kişisel › İş ilanları', eylem: { tur: 'kisisel', bolum: 'ilan' },
    });
  });

  it('ilan olayında durumu ve listeyi yeniden okur', async () => {
    let ilanlar: IlanSatiri[] = [];
    let durum = DURUM;
    const kopru = sahteKopru({ 'ilan.durum': () => durum, 'ilan.liste': () => ({ ilanlar, devami: false }) });
    const { olaylar } = ofisIle(createElement(Ilanlar, { aktif: true }), { kopru });
    expect(await screen.findByText('Henüz ilan yok.')).toBeTruthy();
    ilanlar = [ILAN];
    durum = { ...DURUM, vadesiGeldi: true };
    act(() => olaylar.ekle(olay('ilan.guncellendi', { yeniSayisi: 1, uygunSayisi: 1, basvuruSayisi: 0, vadesiGeldi: true })));
    expect(await screen.findByText(ILAN.baslik.deger)).toBeTruthy();
    expect(await screen.findByText('İş taraması zamanı geldi.')).toBeTruthy();
  });

  it('geçerli adresi panoya yazar, geçersiz adresi göstermez', async () => {
    const yaz = vi.fn<(adres: string) => Promise<void>>().mockResolvedValue(undefined);
    const onceki = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: yaz } });
    try {
      const guvensizAdres = 'javascript:alert(1)';
      const kopru = sahteKopru({
        'ilan.durum': () => DURUM,
        'ilan.liste': () => ({
          ilanlar: [ILAN, { ...ILAN, anahtar: 'b'.repeat(43), url: { sinif: 'ozel', deger: guvensizAdres } }], devami: false,
        }),
      });
      ofisIle(createElement(Ilanlar, { aktif: true }), { kopru });
      fireEvent.click(await screen.findByRole('button', { name: 'Bağlantıyı kopyala' }));
      expect(await screen.findByText('Bağlantı kopyalandı.')).toBeTruthy();
      expect(yaz).toHaveBeenCalledWith(ADRES);
      expect(screen.queryByText(guvensizAdres)).toBeNull();
      expect(screen.getByText('Adres kullanılamıyor')).toBeTruthy();
    } finally {
      if (onceki === undefined) Reflect.deleteProperty(navigator, 'clipboard');
      else Object.defineProperty(navigator, 'clipboard', onceki);
    }
  });

  it('modül kapalıyken listeyi okumaz veya tarama önermez', async () => {
    const kopru = sahteKopru({ 'ilan.durum': () => ({ ...DURUM, etkin: false }) });
    ofisIle(createElement(Ilanlar, { aktif: true, onTerminal: vi.fn() }), { kopru });
    expect(await screen.findByText('İş ilanı takibi kapalı.')).toBeTruthy();
    expect(kopru.cagrilar.map(({ method }) => method)).toEqual(['ilan.durum']);
    expect(screen.queryByRole('button', { name: 'Şimdi tara' })).toBeNull();
  });

  it('kasa kilitlenince önceki ilanı DOM’dan kaldırır', async () => {
    let kilitli = false;
    const kopru = sahteKopru({
      'ilan.durum': () => DURUM,
      'ilan.liste': () => {
        if (kilitli) throw new SahteHata('kasa_kilitli', 'Kilitli');
        return { ilanlar: [ILAN], devami: false };
      },
    });
    ofisIle(createElement(Ilanlar, { aktif: true }), { kopru });
    expect(await screen.findByText(ILAN.baslik.deger)).toBeTruthy();
    kilitli = true;
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    await waitFor(() => expect(screen.queryByText(ILAN.baslik.deger)).toBeNull());
    expect(screen.getByText(/Kişisel kasa kilitli/)).toBeTruthy();
  });

  it.each([
    { aktif: false, kayitModu: false, modDogrulandi: true },
    { aktif: true, kayitModu: true, modDogrulandi: true },
    { aktif: true, kayitModu: false, modDogrulandi: false },
  ])('etkin veya mod kapısı kapalıyken ilan verisi istemez (%j)', async ({ aktif, kayitModu, modDogrulandi }) => {
    const kopru = sahteKopru({ 'ilan.durum': () => DURUM });
    ofisIle(createElement(Kisisel, { aktif, bolumIstegi: { bolum: 'ilan', sayac: 1 } }), { kopru, kayitModu, modDogrulandi });
    await act(async () => {});
    expect(kopru.cagrilar).toEqual([]);
    expect(screen.queryByRole('heading', { name: 'İş ilanları' })).toBeNull();
  });
});
