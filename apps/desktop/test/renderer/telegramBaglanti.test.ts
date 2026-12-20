// @vitest-environment jsdom
// Telegram bağlantı sorunu (sır yok, dinleme duruyor) Teslim'deki politika kartında görünür.
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { PolitikaKabulu } from '../../src/renderer/sekmeler/PolitikaKarti.js';
import { ofisIle, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const H = Array(4).fill('a'.repeat(16)).join('-');
const ZAMAN = 1_800_000_000_000;
const onizleme = (baglanti?: unknown) => ({
  kanal: 'telegram', configHash: H, alici: 'Telegram sohbeti ••4321', olaylar: ['gunluk_ozet'], ucuncuTaraf: true, kabul: null,
  ...(baglanti === undefined ? {} : { baglanti }),
});

describe('Telegram bağlantı durumu', () => {
  it('bot sırrı bulunamazsa kartta görünür uyarı var', async () => {
    ofisIle(createElement(PolitikaKabulu), { kopru: sahteKopru({
      'bildirim.politikaKabul': () => onizleme({ sir: 'bot_yok', dinleme: 'kapali', sonHata: null }),
    }) });
    const durum = await screen.findByText(/Bot anahtarı Keychain’de bulunamadı/);
    expect(durum.textContent).toContain('Telegram’a mesaj gönderilemiyor');
  });

  it('gelen dinleme hata veriyorsa zamanıyla görünür', async () => {
    ofisIle(createElement(PolitikaKabulu), { kopru: sahteKopru({
      'bildirim.politikaKabul': () => onizleme({ sir: 'hazir', dinleme: 'hatali', sonHata: ZAMAN }),
    }) });
    expect(await screen.findByText(/Telegram’dan gelen yanıtlar alınamıyor/)).toBeTruthy();
  });

  it('bağlantı sağlamsa uyarı yok', async () => {
    ofisIle(createElement(PolitikaKabulu), { kopru: sahteKopru({
      'bildirim.politikaKabul': () => onizleme({ sir: 'hazir', dinleme: 'dinliyor', sonHata: null }),
    }) });
    await screen.findByRole('region', { name: 'Bildirim politikası' });
    expect(screen.getByText(/Telegram bağlantısı hazır/)).toBeTruthy();
  });

  it('sohbet kimliği yoksa kart kaybolmaz, nedeni söyler', async () => {
    ofisIle(createElement(PolitikaKabulu), { kopru: sahteKopru({
      'bildirim.politikaKabul': () => { throw new SahteHata('alici_yok', 'Telegram sohbet kimliği Keychain’de yok ya da geçersiz'); },
    }) });
    const kart = await screen.findByRole('region', { name: 'Bildirim politikası' });
    expect(kart.textContent).toContain('Sohbet kimliği Keychain’de bulunamadı');
  });

  it('kanal kapalıysa (politika yok) kart görünmez', async () => {
    const { container } = ofisIle(createElement(PolitikaKabulu), { kopru: sahteKopru({
      'bildirim.politikaKabul': () => { throw new SahteHata('politika_yok', 'Kanal etkin değil'); },
    }) });
    await waitFor(() => expect(container.textContent).toBe(''));
  });
});
