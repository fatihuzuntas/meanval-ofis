// @vitest-environment jsdom
// K2 Bağlantılar sekmesi: kayıt modunda kapalı, durum çizimi, sır formları (ön denetim, alan boşaltma,
// sırrın DOM'a yansımaması), PIN ve Coolify anahtarları. Ağ yok; sahte köprü.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Baglantilar } from '../../src/renderer/sekmeler/Baglantilar.js';
import { ofisIle, SahteHata, sahteKopru, type Isleyici, type SahteKopru } from './yardimci.js';

vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => true }));

afterEach(cleanup);

const BOT_TOKEN = `1234567890:AAH${'k'.repeat(32)}`;
const COOLIFY_TOKEN = `7|${'q'.repeat(40)}`;

function durum(ek: { telegram?: Record<string, unknown>; coolify?: unknown[] } = {}) {
  return {
    telegram: {
      yapilandirma: 'etkin', bot: 'var', botAdi: 'ofis_deneme_bot', sohbet: 'var', sohbetEtiketi: '••1234',
      pin: 'yok', dinleme: 'dinliyor', oturum: 'kapali', ...ek.telegram,
    },
    coolify: ek.coolify ?? [{ panelId: 'meanval', kurumId: 'meanval', okuma: 'yok', yazma: 'var' }],
  };
}

function ac(isleyiciler: Record<string, Isleyici> = {}, kayitModu = false): SahteKopru {
  const kopru = sahteKopru({ 'baglanti.durum': () => durum(), ...isleyiciler });
  ofisIle(createElement(Baglantilar, { aktif: true }), { kopru, kayitModu });
  return kopru;
}

const cagrilar = (k: SahteKopru, method: string) => k.cagrilar.filter((c) => c.method === method);
const telegram = () => screen.findByRole('region', { name: 'Telegram' });
const coolify = () => screen.findByRole('region', { name: 'Coolify panelleri' });

function gonder(alan: HTMLElement, deger: string) {
  fireEvent.change(alan, { target: { value: deger } });
  const form = alan.closest('form');
  if (form === null) throw new Error('form yok');
  fireEvent.submit(form);
}

describe('Bağlantılar sekmesi', () => {
  it('aktif değilken hiçbir şey çizmez', () => {
    const kopru = sahteKopru({ 'baglanti.durum': () => durum() });
    const { container } = ofisIle(createElement(Baglantilar, { aktif: false }), { kopru });
    expect(container.textContent).toBe('');
    expect(kopru.cagrilar.some((c) => c.method.startsWith('baglanti.'))).toBe(false);
  });

  it('kayıt modunda kapalı: baglanti.* çağrısı yok, bot adı ve panel görünmez', async () => {
    const kopru = ac({}, true);
    expect(await screen.findByText('Bağlantılar kayıt modunda kapalı.')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(kopru.cagrilar.some((c) => c.method.startsWith('baglanti.'))).toBe(false);
    expect(document.body.textContent).not.toContain('ofis_deneme_bot');
    expect(document.body.textContent).not.toContain('meanval');
    expect(screen.queryByLabelText(/Bot anahtarı/)).toBeNull();
  });

  it('durum çizimi: bot adı, sohbet etiketi, PIN yok, panel listesi', async () => {
    ac();
    const kart = await telegram();
    expect(kart.textContent).toContain('@ofis_deneme_bot');
    expect(kart.textContent).toContain('Sohbet ••1234');
    expect(kart.textContent).toContain('PIN belirlenmedi');
    expect(kart.textContent).toContain('Gelen mesajlar dinleniyor');
    expect(kart.textContent).toContain('Telefon oturumu kapalı');
    expect(kart.textContent).not.toContain('etkin değil');
    const panel = within(await coolify()).getByRole('group', { name: 'meanval' });
    expect(panel.textContent).toContain('Okuma anahtarı: Yok');
    expect(panel.textContent).toContain('Yazma anahtarı: Kayıtlı');
    expect(panel.textContent).toContain('Yazma anahtarı deploy/yeniden başlatma içindir.');
  });

  it('yapılandırma kapalıysa ipucu görünür; bot yoksa eşleme düğmesi devre dışı', async () => {
    ac({ 'baglanti.durum': () => durum({ telegram: { yapilandirma: 'kapali', bot: 'yok', botAdi: null, sohbet: 'yok', sohbetEtiketi: null } }) });
    const kart = await telegram();
    expect(kart.textContent).toContain('ofis.yaml içinde telegram bloğu etkin değil; komutlar ve bildirimler çalışmaz');
    expect(kart.textContent).toContain('Bot anahtarı yok');
    expect((within(kart).getByRole('button', { name: 'Telefonu eşle' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('girdi alanları parola türünde, otomatik doldurma kapalı', async () => {
    ac();
    await telegram();
    for (const alan of [screen.getByLabelText('Bot anahtarı (BotFather token)'), screen.getByLabelText('PIN (4-12 rakam)')]) {
      expect(alan.getAttribute('type')).toBe('password');
      expect(alan.getAttribute('autocomplete')).toBe('off');
      expect(alan.getAttribute('spellcheck')).toBe('false');
      expect(alan.getAttribute('autocapitalize')).toBe('off');
    }
  });
});

describe('Bot token formu', () => {
  it('geçersiz biçimde köprü çağrılmaz ve alan boşalır', async () => {
    const kopru = ac();
    await telegram();
    const alan = screen.getByLabelText('Bot anahtarı (BotFather token)') as HTMLInputElement;
    gonder(alan, 'kisa:token');
    expect(await screen.findByText('Token biçimi geçersiz.')).toBeTruthy();
    expect(cagrilar(kopru, 'baglanti.telegramBotYaz')).toHaveLength(0);
    expect(alan.value).toBe('');
    expect(document.body.textContent).not.toContain('kisa:token');
  });

  it('geçerli token gönderilir, alan boşalır, token metinde hiç geçmez', async () => {
    const kopru = ac({ 'baglanti.telegramBotYaz': () => ({ botAdi: 'yeni_ofis_bot' }) });
    await telegram();
    const alan = screen.getByLabelText('Bot anahtarı (BotFather token)') as HTMLInputElement;
    gonder(alan, BOT_TOKEN);
    expect(await screen.findByText('Bot doğrulandı: @yeni_ofis_bot')).toBeTruthy();
    expect(cagrilar(kopru, 'baglanti.telegramBotYaz')).toEqual([{ method: 'baglanti.telegramBotYaz', params: { token: BOT_TOKEN } }]);
    expect(alan.value).toBe('');
    expect(document.body.textContent).not.toContain(BOT_TOKEN);
    expect(document.body.innerHTML).not.toContain(BOT_TOKEN);
    // Başarıdan sonra durum yenilenir.
    await waitFor(() => expect(cagrilar(kopru, 'baglanti.durum').length).toBeGreaterThanOrEqual(2));
  });

  it('host reddederse Türkçe mesaj; ham kod ve token görünmez, alan boş', async () => {
    ac({ 'baglanti.telegramBotYaz': () => { throw new SahteHata('telegram_reddetti', 'Telegram anahtarı reddetti'); } });
    await telegram();
    const alan = screen.getByLabelText('Bot anahtarı (BotFather token)') as HTMLInputElement;
    gonder(alan, BOT_TOKEN);
    const uyari = await screen.findByRole('alert');
    expect(uyari.textContent).toMatch(/Telegram bu bot anahtarını reddetti/);
    expect(document.body.textContent).not.toContain('telegram_reddetti');
    expect(document.body.innerHTML).not.toContain(BOT_TOKEN);
    expect(alan.value).toBe('');
  });

  it('bot silme iki adımlı', async () => {
    const kopru = ac({ 'baglanti.sirSil': () => ({ tamam: true }) });
    const kart = await telegram();
    fireEvent.click(within(kart).getByRole('button', { name: 'Bot anahtarı sil' }));
    expect(cagrilar(kopru, 'baglanti.sirSil')).toHaveLength(0);
    expect(within(kart).getByText('Silmek istediğine emin misin?')).toBeTruthy();
    fireEvent.click(within(kart).getByRole('button', { name: 'Vazgeç' }));
    expect(within(kart).queryByText('Silmek istediğine emin misin?')).toBeNull();
    fireEvent.click(within(kart).getByRole('button', { name: 'Bot anahtarı sil' }));
    fireEvent.click(within(kart).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(cagrilar(kopru, 'baglanti.sirSil')).toEqual([
      { method: 'baglanti.sirSil', params: { hedef: { tur: 'telegram.bot' } } },
    ]));
  });
});

describe('PIN formu', () => {
  function pinGir(pin: string, tekrar: string) {
    const a = screen.getByLabelText('PIN (4-12 rakam)') as HTMLInputElement;
    const b = screen.getByLabelText('PIN tekrar') as HTMLInputElement;
    fireEvent.change(a, { target: { value: pin } });
    fireEvent.change(b, { target: { value: tekrar } });
    const form = a.closest('form');
    if (form === null) throw new Error('form yok');
    fireEvent.submit(form);
    return [a, b] as const;
  }

  it('3 haneli PIN ve uyuşmayan tekrar çağrı yapmaz', async () => {
    const kopru = ac();
    await telegram();
    const [a, b] = pinGir('123', '123');
    expect(await screen.findByText('PIN 4-12 haneli rakam olmalı.')).toBeTruthy();
    expect(a.value).toBe('');
    expect(b.value).toBe('');
    pinGir('482915', '482916');
    expect(await screen.findByText('PIN ve tekrarı uyuşmuyor.')).toBeTruthy();
    expect(cagrilar(kopru, 'baglanti.telegramPinAyarla')).toHaveLength(0);
  });

  it('geçerli PIN gönderilir ve alanlar boşalır', async () => {
    const kopru = ac({ 'baglanti.telegramPinAyarla': () => ({ tamam: true }) });
    await telegram();
    const [a, b] = pinGir('482915', '482915');
    expect(await screen.findByText('PIN kaydedildi.')).toBeTruthy();
    expect(cagrilar(kopru, 'baglanti.telegramPinAyarla')).toEqual([
      { method: 'baglanti.telegramPinAyarla', params: { pin: '482915' } },
    ]);
    expect(a.value).toBe('');
    expect(b.value).toBe('');
    expect(document.body.innerHTML).not.toContain('482915');
  });
});

describe('Coolify anahtarları', () => {
  it('panel yoksa açıklama görünür', async () => {
    ac({ 'baglanti.durum': () => durum({ coolify: [] }) });
    expect((await coolify()).textContent).toContain('ofis.yaml içinde Coolify paneli tanımlı değil.');
  });

  it('geçerli token gönderilir, sürüm metni görünür, alan boşalır', async () => {
    const kopru = ac({ 'baglanti.coolifyYaz': () => ({ surum: '4.0.0-beta.420' }) });
    const panel = within(await coolify()).getByRole('group', { name: 'meanval' });
    const alan = within(panel).getByLabelText('Okuma anahtarı (API token)') as HTMLInputElement;
    gonder(alan, COOLIFY_TOKEN);
    expect(await within(panel).findByText('Panel yanıt verdi (sürüm 4.0.0-beta.420); anahtar kaydedildi.')).toBeTruthy();
    expect(cagrilar(kopru, 'baglanti.coolifyYaz')).toEqual([
      { method: 'baglanti.coolifyYaz', params: { panelId: 'meanval', tur: 'okuma', token: COOLIFY_TOKEN } },
    ]);
    expect(alan.value).toBe('');
    expect(document.body.innerHTML).not.toContain(COOLIFY_TOKEN);
  });

  it('geçersiz biçimde çağrı yok; hata yolunda ham kod görünmez', async () => {
    const kopru = ac({ 'baglanti.coolifyYaz': () => { throw new SahteHata('coolify_reddetti', 'reddedildi'); } });
    const panel = within(await coolify()).getByRole('group', { name: 'meanval' });
    const alan = within(panel).getByLabelText('Yazma anahtarı (API token)') as HTMLInputElement;
    gonder(alan, 'a b');
    expect(await within(panel).findByText('Token biçimi geçersiz.')).toBeTruthy();
    expect(cagrilar(kopru, 'baglanti.coolifyYaz')).toHaveLength(0);
    gonder(alan, COOLIFY_TOKEN);
    expect(await within(panel).findByText('Coolify paneli bu anahtarı reddetti.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('coolify_reddetti');
    expect(alan.value).toBe('');
  });

  it('yazma anahtarını silme iki adımlı', async () => {
    const kopru = ac({ 'baglanti.sirSil': () => ({ tamam: true }) });
    const panel = within(await coolify()).getByRole('group', { name: 'meanval' });
    // Okuma anahtarı yok: sil düğmesi yalnız yazma için var.
    expect(within(panel).queryByRole('button', { name: 'Okuma anahtarı sil' })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Yazma anahtarı sil' }));
    expect(cagrilar(kopru, 'baglanti.sirSil')).toHaveLength(0);
    fireEvent.click(within(panel).getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(cagrilar(kopru, 'baglanti.sirSil')).toEqual([
      { method: 'baglanti.sirSil', params: { hedef: { tur: 'coolify', panelId: 'meanval', anahtar: 'yazma' } } },
    ]));
  });
});
