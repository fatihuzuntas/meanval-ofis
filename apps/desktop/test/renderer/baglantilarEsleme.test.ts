// @vitest-environment jsdom
// K2 telefon eşlemesi: derin bağlantı ve /start kodu metin olarak görünür, 2 sn'de bir yoklanır,
// sonuç gelince ya da bileşen sökülünce yoklama durur; sökülürken açık eşleme iptal edilir.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Baglantilar } from '../../src/renderer/sekmeler/Baglantilar.js';
import { ofisIle, sahteKopru, type SahteKopru } from './yardimci.js';

vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => true }));

const SIMDI = Date.UTC(2026, 10, 23, 9, 0);
const ESLEME_ID = '5b0c7a1e-2f43-4d8a-9c61-0e7f3a2b4c5d';
const KOD = 'Ab3dEf6hIj9_';
const BAGLANTI = `https://t.me/ofis_deneme_bot?start=${KOD}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(SIMDI);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const ilerle = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const cagrilar = (k: SahteKopru, method: string) => k.cagrilar.filter((c) => c.method === method);

let yoklamaYaniti: { durum: string; sohbetEtiketi: string | null };

async function ac() {
  yoklamaYaniti = { durum: 'bekliyor', sohbetEtiketi: null };
  const kopru = sahteKopru({
    'baglanti.durum': () => ({
      telegram: {
        yapilandirma: 'etkin', bot: 'var', botAdi: 'ofis_deneme_bot', sohbet: 'yok', sohbetEtiketi: null,
        pin: 'yok', dinleme: 'dinliyor', oturum: 'kapali',
      },
      coolify: [],
    }),
    'baglanti.telegramEslemeBaslat': () => ({
      eslemeId: ESLEME_ID, kod: KOD, botAdi: 'ofis_deneme_bot', derinBaglanti: BAGLANTI, sonGecerlilik: SIMDI + 10 * 60_000,
    }),
    'baglanti.telegramEslemeDurum': () => yoklamaYaniti,
    'baglanti.telegramEslemeIptal': () => ({ tamam: true }),
  });
  const sonuc = ofisIle(createElement(Baglantilar, { aktif: true }), { kopru });
  await ilerle(0);
  fireEvent.click(screen.getByRole('button', { name: 'Telefonu eşle' }));
  await ilerle(0);
  return { kopru, ...sonuc };
}

describe('Telefon eşlemesi', () => {
  it('derin bağlantı, /start kodu ve kalan süre metin olarak görünür', async () => {
    await ac();
    const kart = screen.getByRole('region', { name: 'Telegram' });
    expect(within(kart).getByText(BAGLANTI)).toBeTruthy();
    expect(within(kart).getByText(`/start ${KOD}`)).toBeTruthy();
    expect(kart.textContent).toContain('Kalan süre: 10:00');
    // Pano yoksa (jsdom) kopyala düğmesi çizilmez; QR ya da bağlantı açan öğe yok.
    expect(within(kart).queryByRole('button', { name: /kopyala/ })).toBeNull();
    expect(kart.querySelector('a, img, canvas')).toBeNull();
    await ilerle(5000);
    expect(kart.textContent).toContain('Kalan süre: 9:55');
  });

  it('eslendi dönünce sohbet etiketi görünür, durum yenilenir ve yoklama durur', async () => {
    const { kopru } = await ac();
    await ilerle(2000);
    expect(cagrilar(kopru, 'baglanti.telegramEslemeDurum')).toEqual([
      { method: 'baglanti.telegramEslemeDurum', params: { eslemeId: ESLEME_ID } },
    ]);
    const durumOnce = cagrilar(kopru, 'baglanti.durum').length;
    yoklamaYaniti = { durum: 'eslendi', sohbetEtiketi: '••1234' };
    await ilerle(2000);
    expect(screen.getByText('Sohbet bağlandı: ••1234')).toBeTruthy();
    expect(screen.getByText(/Bildirim politikası kartı yeni sohbet için yeniden kabul ister/)).toBeTruthy();
    expect(screen.queryByText(BAGLANTI)).toBeNull();
    expect(cagrilar(kopru, 'baglanti.durum').length).toBeGreaterThan(durumOnce);
    const yoklamalar = cagrilar(kopru, 'baglanti.telegramEslemeDurum').length;
    await ilerle(10_000);
    expect(cagrilar(kopru, 'baglanti.telegramEslemeDurum')).toHaveLength(yoklamalar);
    expect(cagrilar(kopru, 'baglanti.telegramEslemeIptal')).toHaveLength(0);
  });

  it('süresi dolunca metin görünür ve yoklama durur', async () => {
    const { kopru } = await ac();
    yoklamaYaniti = { durum: 'suresi_doldu', sohbetEtiketi: null };
    await ilerle(2000);
    expect(screen.getByRole('alert').textContent).toBe('Eşleme kodunun süresi doldu; yeniden başlat.');
    await ilerle(10_000);
    expect(cagrilar(kopru, 'baglanti.telegramEslemeDurum')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Telefonu eşle' })).toBeTruthy();
  });

  it('İptal düğmesi iptal gönderir ve yoklamayı durdurur', async () => {
    const { kopru } = await ac();
    fireEvent.click(screen.getByRole('button', { name: 'İptal' }));
    await ilerle(0);
    expect(cagrilar(kopru, 'baglanti.telegramEslemeIptal')).toEqual([
      { method: 'baglanti.telegramEslemeIptal', params: { eslemeId: ESLEME_ID } },
    ]);
    expect(screen.getByText('Eşleme iptal edildi.')).toBeTruthy();
    await ilerle(10_000);
    expect(cagrilar(kopru, 'baglanti.telegramEslemeDurum')).toHaveLength(0);
  });

  it('bileşen sökülünce yoklama durur ve açık eşleme iptal edilir', async () => {
    const { kopru, unmount } = await ac();
    await ilerle(2000);
    expect(cagrilar(kopru, 'baglanti.telegramEslemeDurum')).toHaveLength(1);
    unmount();
    expect(cagrilar(kopru, 'baglanti.telegramEslemeIptal')).toEqual([
      { method: 'baglanti.telegramEslemeIptal', params: { eslemeId: ESLEME_ID } },
    ]);
    await ilerle(10_000);
    expect(cagrilar(kopru, 'baglanti.telegramEslemeDurum')).toHaveLength(1);
  });

  it('eşleme bittikten sonra sökülünce iptal gönderilmez', async () => {
    const { kopru, unmount } = await ac();
    yoklamaYaniti = { durum: 'eslendi', sohbetEtiketi: '••1234' };
    await ilerle(2000);
    unmount();
    expect(cagrilar(kopru, 'baglanti.telegramEslemeIptal')).toHaveLength(0);
  });
});
