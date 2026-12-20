// @vitest-environment jsdom
// Bağlantılar görünümü: hazırlık özeti, dört grup, rozetler, takvim/showcase kartları, kayıt modu.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Baglantilar } from '../../src/renderer/sekmeler/Baglantilar.js';
import { ofisIle, SahteHata, sahteKopru, type Isleyici, type SahteKopru } from './yardimci.js';

vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => true }));

afterEach(cleanup);

const BOT_TOKEN = `1234567890:AAH${'k'.repeat(32)}`;

function durum(ek: { telegram?: Record<string, unknown>; coolify?: unknown[]; showcase?: unknown } = {}) {
  return {
    telegram: {
      yapilandirma: 'etkin', bot: 'var', botAdi: 'ofis_deneme_bot', sohbet: 'var', sohbetEtiketi: '••1234',
      pin: 'var', dinleme: 'dinliyor', oturum: 'acik', ...ek.telegram,
    },
    coolify: ek.coolify ?? [{ panelId: 'meanval', kurumId: 'meanval', okuma: 'var', yazma: 'var' }],
    showcase: ek.showcase ?? { hedef: 'var', okuma: 'var', yazma: 'var' },
  };
}

const takvimYaniti = (ek: Record<string, unknown> = {}) => ({
  kaynaklar: [], olaylar: [], gorevler: [], eski: false, sonYenileme: null,
  mac: { takvim: 'tamam', animsatici: 'tamam' },
  google: { istemci: 'hazir', akis: 'yok', baglantilar: [{ id: '11111111-1111-4111-8111-111111111111', durum: 'bagli', yazma: true }] },
  ...ek,
});

function ac(isleyiciler: Record<string, Isleyici> = {}, kayitModu = false): SahteKopru {
  const kopru = sahteKopru({ 'baglanti.durum': () => durum(), 'takvim.liste': () => takvimYaniti(), ...isleyiciler });
  ofisIle(createElement(Baglantilar, { aktif: true }), { kopru, kayitModu });
  return kopru;
}

const ozet = () => screen.findByRole('region', { name: 'Hazırlık özeti' });
const kart = (ad: string) => screen.findByRole('region', { name: ad });

describe('Bağlantılar görünümü', () => {
  it('dört grup başlığı ve grup özeti', async () => {
    ac();
    await ozet();
    for (const ad of ['Mesajlaşma', 'Sunucular', 'Takvim', 'Diğer']) {
      expect(screen.getByRole('heading', { level: 3, name: ad })).toBeTruthy();
    }
    await waitFor(() => expect(screen.getAllByText(/\d+\/\d+ hazır/)).toHaveLength(4));
  });

  it('hazırlık özeti progress value/max ve tam hazırda "Sistem hazır"', async () => {
    ac();
    const bolge = await ozet();
    await waitFor(() => expect(within(bolge).getByText('Sistem hazır')).toBeTruthy());
    const p = within(bolge).getByLabelText('Hazır bağlantılar') as HTMLProgressElement;
    expect(p.max).toBeGreaterThan(0);
    expect(p.value).toBe(p.max);
    expect(within(bolge).queryByText('Sıradaki adımlar')).toBeNull();
  });

  it('eksik sabitte sıradaki adım düğmesi ilgili alana odaklar', async () => {
    ac({ 'baglanti.durum': () => durum({ telegram: { bot: 'yok', botAdi: null, sohbet: 'yok', sohbetEtiketi: null } }) });
    const bolge = await ozet();
    expect(within(bolge).getByText('Sıradaki adımlar')).toBeTruthy();
    fireEvent.click(within(bolge).getByRole('button', { name: /Bot anahtarını gir/ }));
    expect(document.activeElement).toBe(screen.getByLabelText('Bot anahtarı (BotFather token)'));
  });

  it('geçersiz Coolify anahtarı adımı kapalı formu açar ve odaklar', async () => {
    ac({ 'baglanti.durum': () => durum({ coolify: [{ panelId: 'meanval', kurumId: 'meanval', okuma: 'gecersiz', yazma: 'var' }] }) });
    const bolge = await ozet();
    const alan = await screen.findByLabelText(/Okuma anahtarı \(API token\)/);
    const acilir = alan.closest('details') as HTMLDetailsElement;
    expect(acilir.open).toBe(false);
    fireEvent.click(within(bolge).getByRole('button', { name: /Okuma anahtarını yenile/ }));
    expect(acilir.open).toBe(true);
    expect(document.activeElement).toBe(alan);
  });

  it('Telegram yapılandırması kapalıysa kart rozeti Bağlı demez', async () => {
    ac({ 'baglanti.durum': () => durum({ telegram: { yapilandirma: 'kapali', dinleme: 'kapali' } }) });
    const t = await kart('Telegram');
    const baslik = t.querySelector('.t-kart-ust') as HTMLElement;
    expect(within(baslik).queryByText('Bağlı')).toBeNull();
    expect(within(baslik).getByText('Kapalı')).toBeTruthy();
  });

  it('takvim hata verince eski bağlı veri kalsa da Kilitli görünür', async () => {
    let n = 0;
    ac({ 'takvim.liste': () => { if (n++ === 0) return takvimYaniti(); throw new SahteHata('kasa_kilitli', 'kilitli'); } });
    const t = await kart('Takvim bağlantıları');
    await waitFor(() => expect(t.textContent).toContain('Mac Takvim'));
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    await waitFor(() => expect(within(t).getByText('Kilitli')).toBeTruthy());
    expect(within(await ozet()).queryByText('Sistem hazır')).toBeNull();
  });

  it('takvim: Mac ve Google satırları', async () => {
    ac();
    const t = await kart('Takvim bağlantıları');
    await waitFor(() => expect(t.textContent).toContain('Mac Takvim'));
    expect(t.textContent).toContain('Anımsatıcılar');
    expect(t.textContent).toContain('1 hesap bağlı');
    expect(within(t).getByRole('button', { name: 'Kişisel sekmesinde aç' })).toBeTruthy();
    expect(t.textContent).not.toMatch(/@|gmail/);
  });

  it('takvim_kapali → Kapalı, alert yok; işleyici yoksa da alert yok', async () => {
    ac({ 'takvim.liste': () => { throw new SahteHata('takvim_kapali', 'kapali'); } });
    const t = await kart('Takvim bağlantıları');
    await waitFor(() => expect(within(t).getByText('Kapalı')).toBeTruthy());
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();
    const kopru = sahteKopru({ 'baglanti.durum': () => durum() });
    ofisIle(createElement(Baglantilar, { aktif: true }), { kopru });
    const t2 = await kart('Takvim bağlantıları');
    await waitFor(() => expect(t2.textContent).toContain('Takvim durumu okunamadı.'));
    expect(t2.textContent).not.toContain('bilinmeyen_metod');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('takvimde mac null → Henüz denenmedi', async () => {
    ac({ 'takvim.liste': () => takvimYaniti({ mac: null }) });
    const t = await kart('Takvim bağlantıları');
    await waitFor(() => expect(t.textContent).toContain('Henüz denenmedi'));
  });

  it('showcase: var, yok ve tanımsız dalları', async () => {
    ac();
    let s = await kart('Showcase');
    expect(s.textContent).toContain('Okuma anahtarı:');
    expect(s.textContent).not.toContain('Terminalde');
    cleanup();
    ac({ 'baglanti.durum': () => durum({ showcase: { hedef: 'var', okuma: 'yok', yazma: 'var' } }) });
    s = await kart('Showcase');
    expect(s.textContent).toContain('node tools/showcase-token.mjs okuma');
    expect(s.querySelector('code')).not.toBeNull();
    cleanup();
    ac({ 'baglanti.durum': () => durum({ showcase: { hedef: 'yok', okuma: 'yok', yazma: 'yok' } }) });
    s = await kart('Showcase');
    expect(s.textContent).toContain('ofis.yaml içinde crm adresi tanımlı değil.');
    cleanup();
    const eski: Record<string, unknown> = durum();
    delete eski.showcase;
    ac({ 'baglanti.durum': () => eski });
    s = await kart('Showcase');
    expect(s.textContent).toContain('Durum okunamadı.');
    cleanup();
    ac({ 'baglanti.durum': () => durum({ showcase: { hedef: 'var', okuma: 'var', yazma: 'var', defter: 'yok' } }) });
    s = await kart('Showcase');
    expect(s.textContent).toContain('Defter anahtarı:');
    expect(s.textContent).toContain('node tools/showcase-token.mjs defter');
    expect(s.textContent).not.toContain('--gelistirme');
    cleanup();
    // Geliştirme host'u: komut üretim anahtarına değil `ofis.dev.*` kaydına yazdırır.
    ac({ 'baglanti.durum': () => durum({ showcase: { hedef: 'var', okuma: 'var', yazma: 'var', defter: 'yok', gelistirme: true } }) });
    s = await kart('Showcase');
    expect(s.textContent).toContain('node tools/showcase-token.mjs defter --gelistirme');
    cleanup();
    ac({ 'baglanti.durum': () => durum({ showcase: { hedef: 'var', okuma: 'var', yazma: 'var', defter: 'var' } }) });
    s = await kart('Showcase');
    expect(s.textContent).toContain('Defter anahtarı:');
    expect(s.textContent).not.toContain('Terminalde');
  });

  it('her rozet data-ton, ikon ve metin taşır', async () => {
    ac({ 'baglanti.durum': () => durum({ telegram: { bot: 'gecersiz', pin: 'yok' } }) });
    await ozet();
    await waitFor(() => expect(document.querySelectorAll('.t-rozet').length).toBeGreaterThan(5));
    for (const r of document.querySelectorAll('.t-rozet')) {
      expect(r.getAttribute('data-ton')).toBeTruthy();
      expect(r.querySelector('svg')).not.toBeNull();
      expect((r.textContent ?? '').trim().length).toBeGreaterThan(0);
    }
  });

  it('Telegram kartında bağlantı, görsel ve canvas yok; PIN alanı gönderimden sonra boş', async () => {
    ac({ 'baglanti.durum': () => durum({ telegram: { pin: 'yok' } }) });
    const t = await kart('Telegram');
    expect(t.querySelector('a, img, canvas')).toBeNull();
    const alan = screen.getByLabelText('PIN (4-12 rakam)') as HTMLInputElement;
    fireEvent.change(alan, { target: { value: '12ab' } });
    fireEvent.submit(alan.closest('form') as HTMLFormElement);
    expect(await screen.findByText('PIN 4-12 haneli rakam olmalı.')).toBeTruthy();
    expect(alan.value).toBe('');
    const bot = screen.getByLabelText('Bot anahtarı (BotFather token)') as HTMLInputElement;
    fireEvent.change(bot, { target: { value: BOT_TOKEN } });
    fireEvent.submit(bot.closest('form') as HTMLFormElement);
    expect(bot.value).toBe('');
    expect(document.body.innerHTML).not.toContain(BOT_TOKEN);
  });

  it('kayıt modunda hiçbir çağrı ve grup/kart DOM’u yok', async () => {
    const kopru = ac({}, true);
    expect(await screen.findByText('Bağlantılar kayıt modunda kapalı.')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(kopru.cagrilar.filter((c) => c.method.startsWith('baglanti.') || c.method === 'takvim.liste')).toEqual([]);
    expect(document.querySelector('.t-grup, .t-kart')).toBeNull();
  });
});
