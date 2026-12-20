// @vitest-environment jsdom
// Dalga 9: eski host'ta serbest metin kapalı ve "sağlayıcıya gönderilmez" sözü yok (Fable 2); teklif geçerliliği
// formdan girilir (canlı 4); eksik rozeti hangi alanın eksik olduğunu söyler (canlı 5).
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { IsKabul } from '../../src/renderer/sekmeler/IsKabul.js';
import { degerCoz } from '../../src/renderer/sekmeler/formCoz.js';
import { eksikRozetMetni, FORM_BASLADI_METNI, HOST_ESKI_METNI } from '../../src/renderer/sekmeler/intakeYardimci.js';
import { bosTaslak, durumYaniti, ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const DURUM = { hostVersion: '1.0.0', protocolVersion: 1, lastEventId: 0, kayitModu: false };
const GECERLILIK = { alan: 'gecerlilik', soru: 'Teklif kaç gün geçerli olsun?' };

function kopruKur(yeniHost: boolean) {
  return sahteKopru({
    'ofis.durum': () => DURUM,
    // Eski host `ofis.yetenekler` metodunu tanımaz (sahte köprü bilinmeyen_metod döner).
    ...(yeniHost ? { 'ofis.yetenekler': () => ({ intakeFinansYerel: true }) } : {}),
    'intake.baslat': () => ({ ...durumYaniti('o-9'), sorular: [GECERLILIK] }),
    'intake.yanitla': () => ({ ...durumYaniti('o-9'), sorular: [] }),
  });
}

describe('Fable 2: host yetenek bayrağı', () => {
  it('eski host: uyarı görünür, serbest metin gönderilemez, söz metni yok; form yolu çalışır', async () => {
    const kopru = kopruKur(false);
    ofisIle(createElement(IsKabul), { kopru });
    expect((await screen.findByText(HOST_ESKI_METNI)).textContent).toContain('Host eski sürüm; uygulamayı yeniden başlatın');
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Fiyat 15000' } });
    const baslat = screen.getByRole('button', { name: 'Başlat' }) as HTMLButtonElement;
    expect(baslat.disabled).toBe(true);
    fireEvent.submit(baslat.closest('form') as HTMLFormElement);
    fireEvent.click(screen.getByRole('button', { name: 'Formla başla' }));
    await screen.findByRole('form', { name: 'Eksik alanlar formu' });
    expect(kopru.cagrilar.filter((c) => c.method === 'intake.baslat').map((c) => c.params)).toEqual([{}]);
    expect(document.body.textContent).not.toMatch(/sağlayıcısına (gönderilmez|gitmez)|yerel kalır|maskelenir/);
  });

  it('eski host: yetenek yanıtı gelmeden basılan Başlat da metni göndermez, metin kutuda kalır', async () => {
    const kopru = kopruKur(false);
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Ahmet 45000 dedi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    await screen.findByText(HOST_ESKI_METNI);
    expect(kopru.cagrilar.some((c) => c.method === 'intake.baslat')).toBe(false);
    expect((screen.getByLabelText('Mesajınız') as HTMLTextAreaElement).value).toBe('Ahmet 45000 dedi');
  });

  it('yeni host: uyarı yok, söz metni görünür, serbest metin gider', async () => {
    const kopru = kopruKur(true);
    ofisIle(createElement(IsKabul), { kopru });
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'ofis.yetenekler')).toBe(true));
    fireEvent.click(await screen.findByRole('button', { name: 'Formla başla' }));
    expect(await screen.findByText(FORM_BASLADI_METNI)).toBeTruthy();
    expect(screen.queryByText(HOST_ESKI_METNI)).toBeNull();
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Kapsama blog eklendi' } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Gönder' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(kopru.cagrilar.some((c) => (c.params as { mesaj?: string }).mesaj === 'Kapsama blog eklendi')).toBe(true));
  });
});

describe('canlı 4: teklif geçerliliği formdan girilir', () => {
  it('gün sayısı ya da tarih kabul edilir, bozuk giriş reddedilir', () => {
    expect(degerCoz('gecerlilik', '30', 'TRY')).toEqual({ ok: true, deger: { gun: 30, tarih: null } });
    expect(degerCoz('gecerlilik', '2026-12-31', 'TRY')).toEqual({ ok: true, deger: { gun: null, tarih: '2026-12-31' } });
    for (const kotu of ['abc', '0', '4000', '31.12.2026']) expect(degerCoz('gecerlilik', kotu, 'TRY').ok).toBe(false);
  });

  it('formda giriş kutusu var; gönderilen değer host şemasına uygun', async () => {
    const kopru = kopruKur(true);
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Formla başla' }));
    const form = await screen.findByRole('form', { name: 'Eksik alanlar formu' });
    expect(within(form).queryByText('Bu alanı sohbet kutusundan yazın.')).toBeNull();
    fireEvent.change(within(form).getByLabelText(GECERLILIK.soru), { target: { value: '15' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Alanları gönder' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'intake.yanitla')?.params)
      .toEqual({ oturumId: 'o-9', alanlar: { gecerlilik: { gun: 15, tarih: null } } }));
  });
});

describe('canlı 5: eksik rozeti doğru alanı söyler', () => {
  it('yalnız eksik olanı adlandırır', () => {
    const t = bosTaslak();
    expect(eksikRozetMetni(t)).toBe('Başlangıç ve ödeme planı eksik');
    t.odemePlani = { deger: [{ key: 'a', tutarKurus: 100, paraBirimi: 'TRY', vade: null, aciklama: null }], kaynak: 'kullanici', durum: 'dolu' };
    expect(eksikRozetMetni(t)).toBe('Başlangıç eksik');
    t.baslangic = { deger: '2026-12-01', kaynak: 'kullanici', durum: 'dolu' };
    expect(eksikRozetMetni(t)).toBeNull();
    t.odemePlani = { deger: null, kaynak: 'cikarim', durum: 'bilinmiyor' };
    expect(eksikRozetMetni(t)).toBe('Ödeme planı eksik');
  });
});
