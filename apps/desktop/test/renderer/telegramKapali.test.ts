// @vitest-environment jsdom
// Telegram askıda (TELEGRAM_ACIK=false): masaüstü yüzeyleri Telegram'ı göstermez, politika kabulü çağrılmaz;
// PIN kartı Telefon PIN'i olarak çalışır.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { EtkinlestirmeKarti } from '../../src/renderer/sekmeler/KisiselKart.js';
import { Teslim } from '../../src/renderer/sekmeler/Teslim.js';
import { Baglantilar } from '../../src/renderer/sekmeler/Baglantilar.js';
import { PinKarti } from '../../src/renderer/sekmeler/baglantilar/PinKarti.js';
import { ofisIle, sahteKopru, type SahteKopru } from './yardimci.js';

// İlaç askıda (ILAC_ACIK=false); bu dosya ilaç arayüzünü dener.
vi.mock('../../src/renderer/ozellikler.js', async (orijinal) => ({ ...(await orijinal<typeof import('../../src/renderer/ozellikler.js')>()), ilacAcik: () => true }));

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const K1 = '11111111-1111-4111-8111-111111111111';
const bos = {
  'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
  'vade.liste': () => ({
    isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler: [],
    toplamlar: Object.fromEntries(['tahsil', 'yenile', 'ode'].map((a) => [a, {
      TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 }])),
    ipuclari: [],
  }),
};
const takvim = () => ({
  kaynaklar: [{ id: K1, tur: 'eventkit', icerik: 'takvim', sinif: 'ozel', telegramGorunumu: 'saat', mantiksalId: null, durum: 'tamam', sonBasari: 1, kullaniliyor: true, ad: { sinif: 'ozel', deger: 'iCloud · İş' } }],
  olaylar: [], gorevler: [], eski: false, sonYenileme: 1_700_000_000_000, mac: { takvim: 'tamam', animsatici: 'tamam' },
  google: { istemci: 'hazir', akis: 'yok', baglantilar: [] },
});
const oge = (ek: Record<string, unknown> = {}) => ({
  id: K1, kaynak: 'yerel', tur: 'yapilacak', sinif: 'saglik', durum: 'acik', revizyon: 1, vade: null, vadeSaati: null,
  atandi: false, atanabilir: false, baslik: { sinif: 'saglik', deger: 'Not' }, govde: { sinif: 'saglik', deger: 'a' }, ...ek,
});

async function bolum(kopru: SahteKopru, ad: string) {
  const s = ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
  fireEvent.click(await screen.findByRole('tab', { name: ad }));
  return s;
}
const telegramVar = (k: SahteKopru) => k.cagrilar.filter((c) => (c.params as { kanal?: string } | null)?.kanal === 'telegram');

describe('Telegram kapalı', () => {
  it('Teslim: Telegram politika kartı istenmez, Mac kartı istenir', async () => {
    const kopru = sahteKopru({ 'bildirim.politikaKabul': () => { throw new Error('yok'); } });
    const { container } = ofisIle(createElement(Teslim), { kopru });
    await waitFor(() => expect(kopru.cagrilar.some((c) => (c.params as { kanal?: string }).kanal === 'mac')).toBe(true));
    expect(telegramVar(kopru)).toHaveLength(0);
    expect(container.textContent).not.toMatch(/Telegram/i);
  });

  it('Takvim: Telegram sütunu, seçici ve ipucu yok; Sağlık onay kutusu var', async () => {
    const { container } = await bolum(sahteKopru({ ...bos, 'takvim.liste': takvim }), 'Takvim');
    await screen.findByRole('checkbox', { name: 'Sağlık' });
    expect(container.textContent).not.toMatch(/Telegram/i);
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('Takvim: Sağlık değişimi saklı telegramGorunumu değerini göndermeye devam eder', async () => {
    const kopru = sahteKopru({ ...bos, 'takvim.liste': takvim, 'takvim.kaynakAyarla': (p) => p });
    await bolum(kopru, 'Takvim');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Sağlık' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'takvim.kaynakAyarla')?.params)
      .toEqual({ id: K1, sinif: 'saglik', telegramGorunumu: 'saat', mantiksalId: null }));
  });

  it('Notlar: sağlık metni ve uyarı Telegram içermez', async () => {
    const { container } = await bolum(sahteKopru({ ...bos, 'not.liste': () => ({ ogeler: [oge()] }) }), 'Notlar');
    fireEvent.click(await screen.findByRole('button', { name: 'Düzenle' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Sağlık işaretli/ }));
    expect(screen.getByRole('alert').textContent).toContain('Sağlık işaretini kaldırıyorsun');
    expect(container.textContent).not.toMatch(/Telegram/i);
  });

  it('EtkinlestirmeKarti: Telegram yerine Mac + telefondaki Meanval metni', () => {
    const { container } = render(createElement(EtkinlestirmeKarti));
    expect(container.textContent).not.toMatch(/Telegram|Tel üstünde/i);
    expect(container.textContent).toContain('telefondaki Meanval');
    expect(container.textContent).toContain('Oturum açılışında başlat');
  });

  it('İlaç planı: kanal listesinde yalnız Mac bildirimi', async () => {
    const { container } = await bolum(sahteKopru({ ...bos, 'takvim.liste': takvim }), 'Bugün');
    await screen.findByRole('checkbox', { name: /Mac bildirimi/ });
    expect(screen.queryByRole('checkbox', { name: /Telegram/i })).toBeNull();
    expect(container.textContent).not.toMatch(/Telegram/i);
  });

  it('PinKarti: Telefon PIN’i olarak render olur ve kaydet telegramPinAyarla çağırır', async () => {
    const kopru = sahteKopru({ 'baglanti.telegramPinAyarla': () => ({ tamam: true }) });
    let yenilendi = 0;
    const { container } = ofisIle(createElement(PinKarti, {
      durum: { yapilandirma: 'etkin', bot: 'yok', botAdi: null, sohbet: 'yok', sohbetEtiketi: null, pin: 'yok', dinleme: 'kapali', oturum: 'kapali' },
      yenile: () => { yenilendi += 1; },
    }), { kopru });
    expect(screen.getByRole('region', { name: 'Telefon PIN’i' })).toBeTruthy();
    expect(container.querySelector('#baglanti-telegram-pin')).not.toBeNull();
    expect(container.textContent).not.toMatch(/Telegram|\/giris/i);
    fireEvent.change(container.querySelector('input[name="pin"]')!, { target: { value: '123456' } });
    fireEvent.change(container.querySelector('input[name="tekrar"]')!, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'PIN’i kaydet' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'baglanti.telegramPinAyarla')?.params).toEqual({ pin: '123456' }));
    await waitFor(() => expect(yenilendi).toBe(1));
  });

  it('Bağlantılar: Telegram metni, bot ve eşleme denetimi yok; PIN kaydı telegramPinAyarla çağırır', async () => {
    const telegram = { yapilandirma: 'etkin', bot: 'yok', botAdi: null, sohbet: 'yok', sohbetEtiketi: null, pin: 'yok', dinleme: 'kapali', oturum: 'kapali' };
    const kopru = sahteKopru({
      'baglanti.durum': () => ({ telegram, coolify: [] }),
      'takvim.liste': () => { throw new Error('yok'); },
      'mobil.durum': () => ({ etkin: false }),
      'baglanti.telegramPinAyarla': () => ({ tamam: true }),
    });
    const { container } = ofisIle(createElement(Baglantilar, { aktif: true }), { kopru });
    expect(await screen.findByRole('region', { name: 'Telefon PIN’i' })).toBeTruthy();
    expect(container.textContent).not.toMatch(/Telegram/i);
    expect(container.querySelector('#baglanti-telegram-bot')).toBeNull();
    expect(container.querySelector('#baglanti-telegram-sohbet')).toBeNull();
    expect(screen.queryByRole('button', { name: /eşleme/i })).toBeNull();
    fireEvent.change(container.querySelector('input[name="pin"]')!, { target: { value: '123456' } });
    fireEvent.change(container.querySelector('input[name="tekrar"]')!, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'PIN’i kaydet' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'baglanti.telegramPinAyarla')?.params).toEqual({ pin: '123456' }));
  });
});
