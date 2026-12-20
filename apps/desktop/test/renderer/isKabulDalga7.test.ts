// @vitest-environment jsdom
// Dalga 7 (öneri 1 ve 3): "Formla başla" ilk ekranda modelsiz oturum açar; sağlayıcı yokken form yolu önerilir;
// yarım taslaklar son düzenleme zamanıyla listelenir, seçilince alanlar ve sıradaki sorular geri gelir.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { IsKabul } from '../../src/renderer/sekmeler/IsKabul.js';
import { SAGLAYICI_YOK_METNI } from '../../src/renderer/sekmeler/intakeYardimci.js';
import { bosTaslak, doluTaslak, durumYaniti, ofisIle, onizlemeYaniti, SahteHata } from './yardimci.js';
import { sahteKopru } from './isKabulKopru.js';

afterEach(cleanup);

const FIYAT_SORUSU = { alan: 'fiyat', soru: 'Fiyat ve para birimi nedir?' };
const GUNCELLENDI = Date.parse('2026-11-22T11:05:00Z');

const metodlar = (k: { cagrilar: { method: string }[] }) => k.cagrilar.map((c) => c.method);

describe('öneri 1: Formla başla', () => {
  it('ilk ekrandan modelsiz başlar; forma fiyat girilir, sonra sohbete dönülür', async () => {
    const kopru = sahteKopru({
      'intake.baslat': () => ({ ...durumYaniti('form-1'), sorular: [FIYAT_SORUSU] }),
      'intake.yanitla': (p) => ((p as { alanlar?: unknown }).alanlar !== undefined
        ? { ...durumYaniti('form-1', doluTaslak()), sorular: [] }
        : { ...durumYaniti('form-1', doluTaslak()), ozet: 'Kapsam güncellendi.' }),
    });
    // Yarım kalanlar listesi (intake.durum, intake.taslaklar) ve host yeteneği okumaları dışındaki çağrılar.
    const OKUMALAR = new Set(['intake.durum', 'intake.taslaklar', 'ofis.durum', 'ofis.yetenekler']);
    const cagrilar = () => kopru.cagrilar.filter((c) => !OKUMALAR.has(c.method));
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.click(screen.getByRole('button', { name: 'Formla başla' }));
    const form = await screen.findByRole('form', { name: 'Eksik alanlar formu' });
    expect(cagrilar()[0]).toEqual({ method: 'intake.baslat', params: {} });
    expect(screen.getByText(/Sağlayıcı çağrılmaz/)).toBeTruthy();

    fireEvent.change(within(form).getByLabelText(FIYAT_SORUSU.soru), { target: { value: '15.000,00' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Alanları gönder' }));
    await waitFor(() => expect(metodlar(kopru)).toContain('intake.yanitla'));
    expect(cagrilar()[1]?.params).toEqual({ oturumId: 'form-1', alanlar: { fiyat: { tutarKurus: 1_500_000, paraBirimi: 'TRY' } } });

    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Kapsama blog sayfası eklendi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    await screen.findByText('Kapsam güncellendi.');
    // Sohbet mesajı yalnız metni taşır; form değerleri yeniden gönderilmez.
    expect(cagrilar()[2]?.params).toEqual({ oturumId: 'form-1', mesaj: 'Kapsama blog sayfası eklendi' });
    expect(screen.queryByRole('button', { name: 'Formla başla' })).toBeNull();
  });

  it('Claude çalışanı yoksa serbest metin form yoluna yönlendirir; Formla başla yine çalışır', async () => {
    const kopru = sahteKopru({
      'intake.baslat': (p) => {
        if ((p as { mesaj?: string }).mesaj !== undefined) throw new SahteHata('saglayici_yok', 'İş Kabul sağlayıcısı bağlı değil');
        return { ...durumYaniti('form-2'), sorular: [FIYAT_SORUSU] };
      },
    });
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Yeni iş' } });
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    expect((await screen.findByRole('alert')).textContent).toBe(SAGLAYICI_YOK_METNI);
    fireEvent.click(screen.getByRole('button', { name: 'Formla başla' }));
    await screen.findByRole('form', { name: 'Eksik alanlar formu' });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

function taslakKoprusu(etiket?: string) {
  return sahteKopru({
    'intake.durum': (p) => ((p as { bekleyen?: boolean }).bekleyen === true
      ? { oturumlar: [], taslaklar: [{ oturumId: 'taslak-1', guncellendi: GUNCELLENDI, eksikSayisi: 4, asama: 'taslak',
        ...(etiket === undefined ? {} : { etiket }) }] }
      : { oturumId: 'taslak-1', revizyon: 2, asama: 'taslak', tekrar: false, kurulum: 'yok' }),
    'intake.onizle': () => ({ ...onizlemeYaniti(doluTaslak()), oturumId: 'taslak-1', eksikler: ['fiyat'], sorular: [FIYAT_SORUSU] }),
  });
}

describe('öneri 3: yarım taslaklar', () => {
  it('son düzenleme zamanıyla listelenir; seçilince alanlar ve sıradaki eksik soru geri gelir, CRM yazımı yok', async () => {
    const kopru = taslakKoprusu('Kurumsal site');
    ofisIle(createElement(IsKabul), { kopru });
    const liste = await screen.findByRole('list', { name: 'Yarım taslaklar' });
    expect(liste.textContent).toContain('Kurumsal site');
    expect(liste.textContent).toContain('4 eksik alan');
    expect(within(liste).getByText(/2026/).getAttribute('dateTime')).toBe(new Date(GUNCELLENDI).toISOString());

    fireEvent.click(within(liste).getByRole('button', { name: 'Kurumsal site taslağına devam et' }));
    const form = await screen.findByRole('form', { name: 'Eksik alanlar formu' });
    expect(within(form).getByLabelText(FIYAT_SORUSU.soru)).toBeTruthy();
    expect(await screen.findByText(/Yarım taslak yüklendi/)).toBeTruthy();
    expect(screen.getAllByText('Ayşe Yılmaz').length).toBeGreaterThan(0); // taslak kartı alanları
    expect(metodlar(kopru).filter((m) => /onayHazirla|kaydet|ikinciIs/.test(m))).toEqual([]);
    // Taslak aşamasında onay kartı açılmaz; kayıt düğmesi yok.
    expect(screen.queryByRole('button', { name: "Onayla ve CRM'e yaz" })).toBeNull();
  });

  it('kayıt modunda host etiket gönderse de müşteri/iş adı DOM\'a girmez; nötr "Taslak 1" görünür', async () => {
    const kopru = taslakKoprusu('Kanarya Müşteri A.Ş.');
    kopru.isleyiciler['intake.onizle'] = () => ({ ...onizlemeYaniti(bosTaslak()), oturumId: 'taslak-1', sorular: [FIYAT_SORUSU] });
    ofisIle(createElement(IsKabul), { kopru, kayitModu: true });
    const liste = await screen.findByRole('list', { name: 'Yarım taslaklar' });
    expect(liste.textContent).toContain('Taslak 1');
    expect(document.body.innerHTML).not.toContain('Kanarya');
    fireEvent.click(within(liste).getByRole('button', { name: 'Taslak 1 taslağına devam et' }));
    await screen.findByRole('form', { name: 'Eksik alanlar formu' });
    expect(document.body.innerHTML).not.toContain('Kanarya');
  });
});
