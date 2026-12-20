// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { IsKabul } from '../../src/renderer/sekmeler/IsKabul.js';
import { doluTaslak, durumYaniti, kayitYaniti, ofisIle, olay, onizlemeYaniti, SahteHata, type SahteKopru } from './yardimci.js';
import { sahteKopru } from './isKabulKopru.js';

afterEach(cleanup);

function kopruKur(ek: Record<string, (p: unknown) => unknown> = {}): SahteKopru {
  return sahteKopru({
    'intake.baslat': () => durumYaniti('oturum-1', doluTaslak()),
    'intake.yanitla': () => durumYaniti('oturum-1', doluTaslak()),
    'intake.onizle': () => onizlemeYaniti(),
    'intake.onayHazirla': () => kayitYaniti(),
    ...ek,
  });
}

async function onayKartinaGel(kopru: SahteKopru, kayitModu = false) {
  const r = ofisIle(createElement(IsKabul), { kopru, kayitModu });
  fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Örnek Tekstil için site' } });
  fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
  await screen.findByRole('button', { name: 'Önizlemeyi yenile' });
  fireEvent.click(screen.getByRole('button', { name: 'Önizlemeyi yenile' }));
  await screen.findByText('Önizleme satırları');
  fireEvent.click(screen.getByRole('button', { name: 'Kayda hazırla' }));
  return r;
}

describe('İş Kabul', () => {
  it('sohbet başlar; eksik başlangıç/ödeme için sarı rozet çıkar', async () => {
    const kopru = kopruKur();
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Yeni iş var' } });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    expect(await screen.findByText('Başlangıç ve ödeme planı eksik')).toBeTruthy();
    expect(kopru.cagrilar.find((c) => c.method === 'intake.baslat')).toEqual({ method: 'intake.baslat', params: { mesaj: 'Yeni iş var' } });
    expect(screen.getByText('Örnek Tekstil')).toBeTruthy();
  });

  it('kayıt kartı onay bekler; kaydet yalnız karttaki kimlik/revizyon/hash ile gider', async () => {
    const kart = kayitYaniti();
    const kopru = kopruKur({
      'intake.onayHazirla': () => kart,
      'intake.kaydet': () => ({ ...kart, asama: 'kaydedildi', revizyon: 2 }),
    });
    await onayKartinaGel(kopru);
    expect(await screen.findByText('Canlı CRM veritabanına yazılır')).toBeTruthy();
    expect(screen.queryByText(/CRM'e kaydedildi/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: "Onayla ve CRM'e yaz" }));
    await screen.findByText("CRM'e kaydedildi.");
    const kaydet = kopru.cagrilar.find((c) => c.method === 'intake.kaydet');
    expect(kaydet?.params).toEqual({ oturumId: 'oturum-1', revizyon: 1, hash: kart.kart.hash, onayId: kart.kart.onayId });
    const hazirla = kopru.cagrilar.find((c) => c.method === 'intake.onayHazirla');
    expect(hazirla?.params).toMatchObject({ kurumId: 'meanval', niyet: 'is_kabul', yayin: false, musteri: { tur: 'yeni', slug: 'ornek-tekstil' } });
  });

  it('CRM hatasında "kaydedildi" görünmez', async () => {
    const kopru = kopruKur({
      'intake.kaydet': () => kayitYaniti({ asama: 'hata', revizyon: 2, hata: { kod: 'crm_erisilemiyor', httpDurum: 503 } }),
    });
    await onayKartinaGel(kopru);
    fireEvent.click(await screen.findByRole('button', { name: "Onayla ve CRM'e yaz" }));
    await screen.findByText(/CRM şu an erişilemiyor/);
    expect(screen.queryByText(/kaydedildi/i)).toBeNull();
    expect(screen.getByText('Kayıt başarısız')).toBeTruthy();
  });

  it('RPC hatasında ("kaydediliyor" iyimserliği geri alınır) başarı yazısı çıkmaz', async () => {
    const kopru = kopruKur({ 'intake.kaydet': () => { throw new SahteHata('ic_hata', 'Sunucu hatası'); } });
    await onayKartinaGel(kopru);
    fireEvent.click(await screen.findByRole('button', { name: "Onayla ve CRM'e yaz" }));
    await screen.findByText(/Sunucu hatası/);
    expect(screen.queryByText(/kaydedildi/i)).toBeNull();
    expect(screen.getByRole('button', { name: "Onayla ve CRM'e yaz" })).toBeTruthy();
  });

  it('ikinci iş kartı iki seçenek sunar; seçim yapılmadan kayıt düğmesi yok', async () => {
    const kart = kayitYaniti({ ikinciIs: ['append_proposal_payments', 'vazgec'] });
    const kopru = kopruKur({
      'intake.onayHazirla': () => kart,
      'intake.ikinciIs': () => ({ ...kart, asama: 'kaydedildi', revizyon: 2, ikinciIs: undefined }),
    });
    await onayKartinaGel(kopru);
    const grup = await screen.findByRole('group', { name: 'Aynı müşteride ikinci iş' });
    expect(within(grup).getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: "Onayla ve CRM'e yaz" })).toBeNull();
    fireEvent.click(within(grup).getByRole('button', { name: 'Yalnız teklif ve ödeme ekle' }));
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'intake.ikinciIs')).toBe(true));
    expect(kopru.cagrilar.find((c) => c.method === 'intake.ikinciIs')?.params).toMatchObject({ karar: 'append_proposal_payments', revizyon: 1 });
  });

  it('eski revizyonlu kayıt yanıtı mevcut kartı ezmez', async () => {
    const kopru = kopruKur({
      'intake.onayHazirla': () => kayitYaniti({ revizyon: 5 }),
      'intake.durum': () => kayitYaniti({ revizyon: 1, asama: 'hata', hata: { kod: 'crm_erisilemiyor' } }),
    });
    const { olaylar } = await onayKartinaGel(kopru);
    await screen.findByRole('button', { name: "Onayla ve CRM'e yaz" });
    olaylar.ekle(olay('crm.error'));
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'intake.durum' && (c.params as { oturumId?: string }).oturumId !== undefined)).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole('button', { name: "Onayla ve CRM'e yaz" })).toBeTruthy();
    expect(screen.queryByText(/CRM şu an erişilemiyor/)).toBeNull();
  });

  it('kayıt modunda kullanıcı mesajı ekranda tekrarlanmaz', async () => {
    const kopru = kopruKur();
    ofisIle(createElement(IsKabul), { kopru, kayitModu: true });
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Gerçek Müşteri Adı' } });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    await screen.findByText(/kayıt modunda içerik gizli/);
    expect(screen.queryByText(/Gerçek Müşteri Adı/)).toBeNull();
  });

  it('kayıt modu revizyonu artınca sohbet geçmişi temizlenir ve taslak yeniden alınır', async () => {
    const kopru = kopruKur();
    const { istemci } = ofisIle(createElement(IsKabul), { kopru });
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Gerçek Müşteri Adı' } });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    await screen.findByText('Gerçek Müşteri Adı');
    kopru.modRev = 1;
    kopru.isleyiciler['intake.onizle'] = () => onizlemeYaniti({ ...doluTaslak(), musteriAd: { deger: 'Müşteri 1', kaynak: 'kullanici', durum: 'dolu' } });
    await istemci.cagir('olmayan', {}, { safeParse: () => ({ success: true, data: 0 }) });
    await waitFor(() => expect(screen.queryByText('Gerçek Müşteri Adı')).toBeNull());
    expect(await screen.findByText('Müşteri 1')).toBeTruthy();
  });
});
