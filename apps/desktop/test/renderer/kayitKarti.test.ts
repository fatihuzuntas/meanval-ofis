// @vitest-environment jsdom
// "Kayıt düzeltme" kartı: tür etiketi, gövde özeti, Önizle akışı, not satırları ve Showcase hata metinleri.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { OneriOnizleme } from '@ofis/contracts';
import { OnayKutusu } from '../../src/renderer/sekmeler/OnayKutusu.js';
import { reddedilebilir, TUR_ETIKETLERI } from '../../src/renderer/sekmeler/onay/onayMantik.js';
import { degisiklikMetinleri, guncellemeAdi } from '../../src/renderer/sekmeler/onay/KayitKartGovdesi.js';
import { kartHataMetni, onizlemeSatirlari } from '../../src/renderer/sekmeler/onay/onizlemeGosterim.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const M1 = '11111111-1111-4111-8111-111111111111';
const H1 = '22222222-2222-4222-8222-222222222222';
const SIFIR = { yillik_ucret_ihlali: 0, yenileme_taslagi: 0, fiyat: 0, tahsilat: 0, kayit_duzeltme: 1 };

const veri = {
  tur: 'kayit_duzeltme', eylem: 'showcase_kayit_duzeltme',
  musteri: { mod: 'mevcut', musteriId: M1, iliski: 'ortak_uzerinden' },
  guncellemeler: [{ hizmetId: H1, set: { hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri', tutarKurus: 150050, paraBirimi: 'TRY' } }, { hizmetId: M1, set: { aktif: false } }],
  yeniHizmetler: [{
    tur: 'alan_adi', etiket: null, tanimlayici: 'yeni.com', saglayici: 'GoDaddy', donemBaslangic: null, donemBitis: '2027-06-01', donemYil: 1,
    tutarKurus: null, paraBirimi: 'TRY', hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri',
  }],
};
const kart = { id: 7, tur: 'kayit_duzeltme', durum: 'acik', musteriId: M1, hizmetId: null, varlik: 'Örnek Ltd', veri, kanitOzeti: 'Eksik bilgi düzeltmesi', bekleyenMakbuz: false, hata: null, olusturmaAt: 1, guncellemeAt: 1, kararAt: null };

describe('kayit_duzeltme kartı', () => {
  it('tür etiketi, gövde özeti ve Önizle düğmesi; Reddet mümkündür', async () => {
    const kopru = sahteKopru({ 'oneri.liste': () => ({ gizli: false, kartlar: [kart], acikSayilari: { kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 0, ...SIFIR } }) });
    ofisIle(createElement(OnayKutusu, { aktif: true, onSayi: () => undefined }), { kopru });
    const baslik = await screen.findByRole('heading', { name: 'Kayıt düzeltme' });
    const kutu = baslik.closest('li') as HTMLElement;
    expect(within(kutu).getByText(/Mevcut müşteri · İlişki: Ortak üzerinden/)).toBeTruthy();
    expect(within(kutu).getByText('2 hizmet güncellenecek')).toBeTruthy();
    expect(within(kutu).getByText(/Hesap sahibi: Biz · Ödeyen: Biz · Yansıtma: Ayrı/)).toBeTruthy();
    expect(within(kutu).getByText(/Hizmet 22222222: Tutar: .*Hesap sahibi: Biz/)).toBeTruthy();
    expect(within(kutu).getByText(/Hizmet 11111111/).textContent).toMatch(/Pasife alınacak/);
    expect(within(kutu).getByText('1 yeni hizmet')).toBeTruthy();
    expect(within(kutu).getByText(/Alan adı yenileme · yeni\.com/)).toBeTruthy();
    expect(within(kutu).getByRole('button', { name: 'Önizle' })).toBeTruthy();
    expect(within(kutu).getByRole('button', { name: 'Reddet' })).toBeTruthy();
  });

  it('Önizle yalnız oneri.onizle çağırır ve uyarı satırlarını vurgular', async () => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } });
    const onizleme = {
      onayId: '33333333-3333-4333-8333-333333333333', hash: 'abcdefghijklmnop', beklenenRevizyon: 4,
      degisiklik: { eylem: 'showcase_kayit_duzeltme', hizmetId: null, alanlar: [
        { alan: 'relationship', onceki: null, yeni: 'ortak_uzerinden' }, { alan: 'charge_mode', onceki: 'dogrulanacak', yeni: 'ayri' },
        { alan: 'is_active', onceki: 'true', yeni: 'false' }, { alan: 'acik_odeme_notu', onceki: null, yeni: '2' },
        { alan: 'alacak_tutari_notu', onceki: null, yeni: 'yalnız tutarı boş açık alacak' },
      ] },
    };
    const kopru = sahteKopru({
      'oneri.liste': () => ({ gizli: false, kartlar: [kart], acikSayilari: { kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 0, ...SIFIR } }),
      'oneri.onizle': () => onizleme,
    });
    ofisIle(createElement(OnayKutusu, { aktif: true, onSayi: () => undefined }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Önizle' }));
    await waitFor(() => expect(screen.getByText(/İlişki: — → Ortak üzerinden/)).toBeTruthy());
    expect(kopru.cagrilar).toContainEqual({ method: 'oneri.onizle', params: { oneriId: 7 } });
    expect(screen.getByText(/Yansıtma: Doğrulanacak → Ayrı/)).toBeTruthy();
    expect(screen.getByText(/Etkin: Evet → Hayır/)).toBeTruthy();
    const uyari = screen.getByText(/pasife alınan hizmetin açık ödemesi var/).closest('li') as HTMLElement;
    expect(uyari.getAttribute('data-ton')).toBe('uyari');
    expect((screen.getByText(/Not: alacaklara etkisi/).closest('li') as HTMLElement).getAttribute('data-ton')).toBe('uyari');
    expect(kopru.cagrilar.some((c) => c.method === 'oneri.uygula')).toBe(false);
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  });
});

describe('gösterim yardımcıları', () => {
  it('tür etiketi ve reddedilebilirlik', () => {
    expect(TUR_ETIKETLERI.kayit_duzeltme).toBe('Kayıt düzeltme');
    expect(reddedilebilir(kart as never)).toBe(true);
  });

  it('not satırları uyarı işaretlenir, tutar/etiket çevrilir', () => {
    const o = { degisiklik: { eylem: 'x', hizmetId: null, alanlar: [
      { alan: 'acik_odeme_notu', onceki: null, yeni: '3' }, { alan: 'alacak_tutari_notu', onceki: null, yeni: 'not' }, { alan: 'amount_minor', onceki: null, yeni: '150050' },
      { alan: 'payer', onceki: 'bilinmiyor', yeni: 'biz' },
    ] } } as unknown as OneriOnizleme;
    const s = onizlemeSatirlari(o, 'TRY');
    expect(s[0]?.uyari).toBe(true);
    expect(s[1]?.uyari).toBe(true);
    expect(s[2]?.uyari).toBeUndefined();
    expect(s[2]?.yeni).toMatch(/1\.500,50/);
    expect(s[3]).toMatchObject({ etiket: 'Ödeyen', onceki: 'Bilinmiyor', yeni: 'Biz' });
  });

  it.each([
    ['open_payment_exists', /açık ödemesi var/], ['ownership_invalid', /tutarsız/], ['identifier_conflict', /alan adı/],
    ['slug_conflict', /kısa ad/], ['customer_archived', /arşivli/], ['invalid_request', /geçersiz buldu/],
  ])('%s hata metni Türkçe', (kod, desen) => {
    expect(kartHataMetni(kod)).toMatch(desen);
  });
});

describe('Onay kutusu: uygulama sonrası kart hatası', () => {
  it('oneri.uygula ok ama kart durumu hata ise Türkçe neden uyarı olarak gösterilir', async () => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } });
    const onizleme = { onayId: '33333333-3333-4333-8333-333333333333', hash: 'abcdefghijklmnop', beklenenRevizyon: 4, degisiklik: { eylem: 'showcase_kayit_duzeltme', hizmetId: null, alanlar: [] } };
    const kopru = sahteKopru({
      'oneri.liste': () => ({ gizli: false, kartlar: [kart], acikSayilari: { kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 0, ...SIFIR } }),
      'oneri.onizle': () => onizleme,
      'oneri.uygula': () => ({ kart: { ...kart, durum: 'hata', hata: 'invalid_request' } }),
    });
    ofisIle(createElement(OnayKutusu, { aktif: true, onSayi: () => undefined }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Önizle' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Onayla ve uygula' }));
    const uyari = await screen.findByRole('alert');
    expect(uyari.textContent).toMatch(/geçersiz buldu/);
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  });
});

describe('güncelleme satırları', () => {
  it('hizmet adı: tanımlayıcı varsa o, yoksa kısa kimlik', () => {
    expect(guncellemeAdi({ hizmetId: H1, set: { tanimlayici: 'ornek.com' } })).toBe('ornek.com');
    expect(guncellemeAdi({ hizmetId: H1, set: { aktif: false } })).toBe('Hizmet 22222222');
  });

  it('tutar var para birimi yoksa TRY varsayılmaz', () => {
    const m = degisiklikMetinleri({ tutarKurus: 150050 }).join(' ');
    expect(m).toContain('1.500,50');
    expect(m).not.toMatch(/₺|TRY/);
    expect(degisiklikMetinleri({ tutarKurus: 150050, paraBirimi: 'USD' }).join(' ')).toMatch(/\$/);
    expect(degisiklikMetinleri({ tanimlayici: 'a.com' })).toEqual(['Tanımlayıcı: a.com']);
  });
});
