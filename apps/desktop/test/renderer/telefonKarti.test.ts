// @vitest-environment jsdom
// Telefon (Meanval Cep) kartı: kapalı ipucu, Mac anahtarı, QR → SAS → açık onay, süre dolumu, vazgeç,
// dialog onaylı cihaz iptali, söküm sonrası zamanlayıcı temizliği ve kayıt modunda yalnız iptal.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Baglantilar } from '../../src/renderer/sekmeler/Baglantilar.js';
import { ofisIle, sahteKopru, type Isleyici, type SahteKopru } from './yardimci.js';

vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => true }));

const SIMDI = Date.UTC(2026, 10, 23, 9, 0);
const MAC = `${'Zx9_'.repeat(10)}abc`;
const ESLEME_ID = 'AbCdEfGhIjKlMnOpQrStUv';
const QR_METNI = 'https://cep.ornek.test/#e=eyJ2IjoxLCJlIjoiQWJDZCJ9';
const CIHAZ = { kimlikKisa: 'Ab12Cd34', durum: 'etkin', eslendi: SIMDI - 86_400_000, pushVar: true } as const;

// jsdom'da showModal/close yok; tarayıcı davranışının asgarisi (open özniteliği).
const proto = HTMLDialogElement.prototype as unknown as Record<'showModal' | 'close', unknown>;
const asil = { showModal: proto.showModal, close: proto.close };
beforeAll(() => {
  proto.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  proto.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});
afterAll(() => {
  proto.showModal = asil.showModal;
  proto.close = asil.close;
});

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

function mobil(ek: Record<string, unknown> = {}) {
  return {
    etkin: true, roleUrl: 'https://cep.ornek.test', kopru: 'canli', macAnahtari: MAC, cihaz: null,
    bekleyenGiden: 0, sonBaglanti: null, ...ek,
  };
}

const baglantiDurumu = () => ({
  telegram: {
    yapilandirma: 'etkin', bot: 'var', botAdi: 'ofis_deneme_bot', sohbet: 'var', sohbetEtiketi: '••1234',
    pin: 'var', dinleme: 'dinliyor', oturum: 'kapali',
  },
  coolify: [],
});

let esleme: { durum: string; sas?: string; bitis: number };

async function ac(isleyiciler: Record<string, Isleyici>, kayitModu = false) {
  esleme = { durum: 'bekliyor', bitis: SIMDI + 5 * 60_000 };
  const kopru = sahteKopru({
    'baglanti.durum': baglantiDurumu,
    'mobil.durum': () => mobil(),
    'mobil.eslemeBaslat': () => ({ eslemeId: ESLEME_ID, qrMetni: QR_METNI, bitis: SIMDI + 5 * 60_000 }),
    'mobil.eslemeDurum': () => esleme,
    'mobil.eslemeOnayla': () => ({ tamam: true }),
    'mobil.eslemeIptal': () => ({ tamam: true }),
    'mobil.cihazIptal': () => ({ tamam: true }),
    ...isleyiciler,
  });
  const sonuc = ofisIle(createElement(Baglantilar, { aktif: true }), { kopru, kayitModu });
  await ilerle(0);
  return { kopru, ...sonuc };
}

const kart = () => screen.getByRole('region', { name: 'Telefon' });
const qr = () => within(kart()).queryByRole('img', { name: 'Telefon eşleme QR kodu' });

async function eslemeyiBaslat() {
  fireEvent.click(within(kart()).getByRole('button', { name: 'Telefonu eşle' }));
  await ilerle(0);
}

describe('Telefon kartı', () => {
  it('mobil kapalıysa ipucu görünür, eşleme düğmesi yok, hazırlıkta telefon kalemi yok', async () => {
    await ac({ 'mobil.durum': () => mobil({ etkin: false, roleUrl: null, kopru: 'kapali', macAnahtari: null }) });
    expect(kart().textContent).toContain("ofis.yaml içinde mobil.etkin: true ve roleUrl gerekli");
    expect(within(kart()).queryByRole('button', { name: 'Telefonu eşle' })).toBeNull();
    expect(within(kart()).getByRole('button', { name: 'Mac anahtarını hazırla' })).toBeTruthy();
    expect(screen.queryByText('Telefon eşli')).toBeNull();
  });

  it('Mac anahtarını hazırla: çağrı gider, durum yenilenir, kısaltılmış anahtar ve açıklama görünür', async () => {
    let anahtar: string | null = null;
    const { kopru } = await ac({
      'mobil.durum': () => mobil({ macAnahtari: anahtar, kopru: anahtar === null ? 'anahtar_yok' : 'canli' }),
      'mobil.anahtarHazirla': () => { anahtar = MAC; return { macAnahtari: MAC }; },
    });
    // Hazırlık özetinde eksik kalem ve adım
    const ozet = screen.getByRole('region', { name: 'Hazırlık özeti' });
    expect(within(ozet).getByText('Telefon eşli')).toBeTruthy();
    fireEvent.click(within(kart()).getByRole('button', { name: 'Mac anahtarını hazırla' }));
    await ilerle(0);
    expect(cagrilar(kopru, 'mobil.anahtarHazirla')).toEqual([{ method: 'mobil.anahtarHazirla', params: {} }]);
    expect(within(kart()).getByText('Mac anahtarı hazır.')).toBeTruthy();
    expect(within(kart()).getByText(`${MAC.slice(0, 8)}…${MAC.slice(-6)}`)).toBeTruthy();
    expect(kart().textContent).toContain('Rölenin ROLE_MAC_ANAHTARI değeri.');
    expect(within(kart()).getByRole('button', { name: 'Telefonu eşle' })).toBeTruthy();
  });

  it('eşle → QR → SAS görünür → açık onay doğru eslemeId+sas ile gider → başarı ve yenileme', async () => {
    const { kopru } = await ac({});
    expect(qr()).toBeNull();
    await eslemeyiBaslat();
    expect(qr()).not.toBeNull();
    expect(kart().textContent).toContain('Kalan süre: 5:00');
    await ilerle(1000);
    expect(cagrilar(kopru, 'mobil.eslemeDurum')[0]?.params).toEqual({ eslemeId: ESLEME_ID });
    expect(kart().textContent).toContain('Kalan süre: 4:59');

    esleme = { durum: 'sas', sas: '482915', bitis: SIMDI + 5 * 60_000 };
    await ilerle(1000);
    expect(qr()).toBeNull();
    const sas = within(kart()).getByText('482 915');
    expect(sas.closest('[aria-live="polite"]')).not.toBeNull();
    expect(kart().textContent).toContain('Telefonda da aynı sayı görünüyorsa onayla.');
    // SAS kendiliğinden onaylanmaz; yoklama sürse de onay çağrısı yok.
    await ilerle(3000);
    expect(cagrilar(kopru, 'mobil.eslemeOnayla')).toHaveLength(0);

    const durumOnce = cagrilar(kopru, 'mobil.durum').length;
    fireEvent.click(within(kart()).getByRole('button', { name: 'Eşleşiyor, onayla' }));
    await ilerle(0);
    expect(cagrilar(kopru, 'mobil.eslemeOnayla')).toEqual([
      { method: 'mobil.eslemeOnayla', params: { eslemeId: ESLEME_ID, sas: '482915' } },
    ]);
    expect(within(kart()).getByText('Telefon eşlendi.')).toBeTruthy();
    expect(cagrilar(kopru, 'mobil.durum').length).toBeGreaterThan(durumOnce);
    const yoklamalar = cagrilar(kopru, 'mobil.eslemeDurum').length;
    await ilerle(5000);
    expect(cagrilar(kopru, 'mobil.eslemeDurum')).toHaveLength(yoklamalar);
  });

  it('host suresi_doldu dönünce QR gizlenir, açıklama ve yeniden başlat görünür, yoklama durur', async () => {
    const { kopru } = await ac({});
    await eslemeyiBaslat();
    esleme = { durum: 'suresi_doldu', bitis: SIMDI + 5 * 60_000 };
    await ilerle(1000);
    expect(qr()).toBeNull();
    expect(within(kart()).getByRole('alert').textContent).toBe('Eşleme süresi doldu; yeniden başlat.');
    expect(within(kart()).getByRole('button', { name: 'Yeniden başlat' })).toBeTruthy();
    await ilerle(5000);
    expect(cagrilar(kopru, 'mobil.eslemeDurum')).toHaveLength(1);
  });

  it('host yanıt vermese de süre dolunca QR yerelde gizlenir', async () => {
    const { kopru } = await ac({});
    await eslemeyiBaslat();
    await ilerle(5 * 60_000);
    expect(qr()).toBeNull();
    expect(within(kart()).getByRole('alert').textContent).toBe('Eşleme süresi doldu; yeniden başlat.');
    const n = cagrilar(kopru, 'mobil.eslemeDurum').length;
    await ilerle(5000);
    expect(cagrilar(kopru, 'mobil.eslemeDurum')).toHaveLength(n);
  });

  it('Vazgeç eslemeIptal gönderir; Eşleşmiyor da iptal eder', async () => {
    const { kopru } = await ac({});
    await eslemeyiBaslat();
    fireEvent.click(within(kart()).getByRole('button', { name: 'Vazgeç' }));
    await ilerle(0);
    expect(cagrilar(kopru, 'mobil.eslemeIptal')).toEqual([{ method: 'mobil.eslemeIptal', params: { eslemeId: ESLEME_ID } }]);
    expect(qr()).toBeNull();
    expect(within(kart()).getByText('Eşleme iptal edildi.')).toBeTruthy();

    fireEvent.click(within(kart()).getByRole('button', { name: 'Yeniden başlat' }));
    await ilerle(0);
    esleme = { durum: 'sas', sas: '102030', bitis: SIMDI + 5 * 60_000 };
    await ilerle(1000);
    fireEvent.click(within(kart()).getByRole('button', { name: 'Eşleşmiyor, iptal' }));
    await ilerle(0);
    expect(cagrilar(kopru, 'mobil.eslemeIptal')).toHaveLength(2);
    expect(cagrilar(kopru, 'mobil.eslemeOnayla')).toHaveLength(0);
  });

  it('eşli cihaz: durum satırı, yeniden eşleme uyarısı; iptal yalnız dialog onayından sonra', async () => {
    let cihaz: unknown = CIHAZ;
    const { kopru } = await ac({
      'mobil.durum': () => mobil({ cihaz, bekleyenGiden: 3 }),
      'mobil.cihazIptal': () => { cihaz = { ...CIHAZ, durum: 'iptal' }; return { tamam: true }; },
    });
    expect(kart().textContent).toContain('Ab12Cd34');
    expect(kart().textContent).toContain('Bildirim aboneliği var');
    expect(kart().textContent).toContain('3 zarf');
    expect(kart().textContent).toContain('Yeni telefon eşlenince eski cihaz iptal edilir.');

    const pencere = kart().querySelector('dialog') as HTMLDialogElement;
    expect(pencere.open).toBe(false);
    fireEvent.click(within(kart()).getByRole('button', { name: 'Cihazı iptal et' }));
    expect(pencere.open).toBe(true);
    const dialog = screen.getByRole('dialog', { name: 'Telefon iptal edilsin mi?' });
    expect(dialog.textContent).toContain('Telefonun röle ve Mac erişimi hemen kesilir; bekleyen işler silinir');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    expect(pencere.open).toBe(false);
    expect(cagrilar(kopru, 'mobil.cihazIptal')).toHaveLength(0);

    fireEvent.click(within(kart()).getByRole('button', { name: 'Cihazı iptal et' }));
    fireEvent.click(within(pencere).getByRole('button', { name: 'İptal et' }));
    await ilerle(0);
    expect(cagrilar(kopru, 'mobil.cihazIptal')).toEqual([{ method: 'mobil.cihazIptal', params: {} }]);
    expect(within(kart()).getByText('Telefon iptal edildi.')).toBeTruthy();
    expect(within(kart()).queryByRole('button', { name: 'Cihazı iptal et' })).toBeNull();
  });

  it('söküm: zamanlayıcılar temizlenir, süren eşleme iptal edilmez', async () => {
    const { kopru, unmount } = await ac({});
    await eslemeyiBaslat();
    await ilerle(1000);
    unmount();
    const durumSayisi = cagrilar(kopru, 'mobil.durum').length;
    const yoklamaSayisi = cagrilar(kopru, 'mobil.eslemeDurum').length;
    expect(vi.getTimerCount()).toBe(0);
    await ilerle(20_000);
    expect(cagrilar(kopru, 'mobil.durum')).toHaveLength(durumSayisi);
    expect(cagrilar(kopru, 'mobil.eslemeDurum')).toHaveLength(yoklamaSayisi);
    expect(cagrilar(kopru, 'mobil.eslemeIptal')).toHaveLength(0);
  });

  it('mobil.durum 5 sn’de bir yoklanır; işleyici yoksa alert yok', async () => {
    const { kopru } = await ac({});
    const n = cagrilar(kopru, 'mobil.durum').length;
    await ilerle(5000);
    expect(cagrilar(kopru, 'mobil.durum').length).toBe(n + 1);
    cleanup();
    const bos = sahteKopru({ 'baglanti.durum': baglantiDurumu });
    ofisIle(createElement(Baglantilar, { aktif: true }), { kopru: bos });
    await ilerle(0);
    expect(kart().textContent).toContain('Telefon durumu okunamadı.');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Kayıt modunda telefon', () => {
  it('yalnız mobil.durum ve onaylı mobil.cihazIptal; QR ve eşleme düğmesi yok', async () => {
    const { kopru } = await ac({ 'mobil.durum': () => mobil({ cihaz: CIHAZ }) }, true);
    const bolum = screen.getByRole('region', { name: 'Telefon' });
    expect(bolum.classList.contains('t-kart')).toBe(false);
    expect(within(bolum).queryByRole('button', { name: /eşle/i })).toBeNull();
    expect(screen.queryByRole('img', { name: 'Telefon eşleme QR kodu' })).toBeNull();
    expect(bolum.textContent).not.toContain('Ab12Cd34');
    fireEvent.click(within(bolum).getByRole('button', { name: 'Cihazı iptal et' }));
    expect(cagrilar(kopru, 'mobil.cihazIptal')).toHaveLength(0);
    fireEvent.click(within(bolum).getByRole('button', { name: 'İptal et' }));
    await ilerle(0);
    await ilerle(20_000);
    expect(cagrilar(kopru, 'mobil.cihazIptal')).toHaveLength(1);
    expect(within(bolum).getByText('Telefon iptal edildi.')).toBeTruthy();
    const yontemler = new Set(kopru.cagrilar.map((c) => c.method));
    expect([...yontemler].sort()).toEqual(['mobil.cihazIptal', 'mobil.durum']);
  });

  it('eşli cihaz yoksa bölüm görünmez', async () => {
    const { kopru } = await ac({}, true);
    expect(screen.getByText('Bağlantılar kayıt modunda kapalı.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Telefon' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cihazı iptal et' })).toBeNull();
    expect([...new Set(kopru.cagrilar.map((c) => c.method))]).toEqual(['mobil.durum']);
  });
});
