// @vitest-environment jsdom
// Canlı tur 4 bulguları 3 ve 7: abonelik kapalıyken fatura formu açıklamaya döner; dar panelde vade tarihi bölünmez.
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { VadeKalemi, VadeListeSonucu } from '@ofis/contracts';
import { paraMetni, tarihMetni } from '../../src/renderer/ortak/bicim.js';
import { Vadeler } from '../../src/renderer/sekmeler/Vadeler.js';
import { ofisIle, SahteHata, sahteKopru } from './yardimci.js';

const KOK = decodeURIComponent(import.meta.url.replace(/^file:\/\//, '').replace(/test\/renderer\/[^/]+$/, ''));
const STIL = readFileSync(`${KOK}src/renderer/stil.css`, 'utf8') + readFileSync(`${KOK}src/renderer/tasarim/bilesenler.css`, 'utf8');

beforeAll(() => {
  const s = document.createElement('style');
  s.textContent = STIL;
  document.head.append(s);
});
afterEach(cleanup);

const bos = () => ({ toplamKurus: 0, adet: 0 });
const toplam = { TRY: bos(), USD: bos(), EUR: bos(), eksikTutarAdedi: 0 };

function yanit(kalemler: VadeKalemi[]): VadeListeSonucu {
  return {
    isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler,
    toplamlar: { tahsil: toplam, yenile: toplam, ode: toplam }, ipuclari: [],
  };
}

const kalem: VadeKalemi = {
  kaynak: 'customer_service', kaynakId: 's1', kurum: 'meanval', tur: 'alan_adi', yon: 'yenile', vade: '2026-12-05',
  kalanGun: 13, dilim: 'gun_8_30', sinif: 'is', etiket: 'Müşteri alan adı', tutar: { kurus: 77700, paraBirimi: 'TRY' },
};

describe('Vadeler tablosu dar panelde (canlı 7)', () => {
  it('tablo kendi klavyeyle kaydırılabilir kabında; tarih, kalan gün, tutar ve rozet tek satırda kalır', async () => {
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru: sahteKopru({ 'vade.liste': () => yanit([kalem]) }) });
    const tablo = await screen.findByRole('table', { name: 'Vade takvimi' });
    const kap = tablo.parentElement!;
    expect(kap.getAttribute('role')).toBe('region');
    expect(kap.getAttribute('tabindex')).toBe('0');
    expect(kap.getAttribute('aria-label')).toBeTruthy();
    expect(getComputedStyle(kap).overflowX).toBe('auto');

    const tarih = within(tablo).getByText(tarihMetni('2026-12-05'));
    expect(getComputedStyle(tarih).whiteSpace).toBe('nowrap');
    expect(getComputedStyle(within(tablo).getByText('13 gün kaldı', { exact: false })).whiteSpace).toBe('nowrap');
    expect(getComputedStyle(within(tablo).getByText(paraMetni(77700, 'TRY'))).whiteSpace).toBe('nowrap');
    expect(getComputedStyle(within(tablo).getByText('8–30 gün')).whiteSpace).toBe('nowrap');
  });
});

describe('Abonelik bölümü kapalıyken fatura formu (canlı 3)', () => {
  it('host abonelik_kapali dönünce form gizlenir, kasa kilidi yerine Türkçe yapılandırma açıklaması görünür', async () => {
    const kopru = sahteKopru({
      'vade.liste': () => yanit([]),
      'abonelik.kaydet': () => { throw new SahteHata('abonelik_kapali', 'Abonelik bölümü kapalı (ofis.yaml)'); },
    });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru });
    const form = await screen.findByRole('form', { name: 'Fatura / abonelik ekle' });
    fireEvent.change(within(form).getByLabelText('Etiket:'), { target: { value: 'Ev interneti' } });
    fireEvent.change(within(form).getByLabelText('Vade:'), { target: { value: '2026-12-01' } });
    fireEvent.submit(form);

    const aciklama = await screen.findByText(/Abonelik bölümü kapalı \(ofis\.yaml\)/);
    expect(aciklama.closest('form')).toBeNull();
    expect(screen.queryByRole('form', { name: 'Fatura / abonelik ekle' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Fatura kaydet' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/kasa_kilitli|kasa kullanılamıyor/i);
  });

  it('başka hatada (kasa kilitli) form yerinde kalır ve hata gösterilir', async () => {
    const kopru = sahteKopru({
      'vade.liste': () => yanit([]),
      'abonelik.kaydet': () => { throw new SahteHata('kasa_kilitli', 'Kişisel kasa kullanılamıyor'); },
    });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru });
    const form = await screen.findByRole('form', { name: 'Fatura / abonelik ekle' });
    fireEvent.change(within(form).getByLabelText('Etiket:'), { target: { value: 'Ev interneti' } });
    fireEvent.change(within(form).getByLabelText('Vade:'), { target: { value: '2026-12-01' } });
    fireEvent.submit(form);
    expect(await within(form).findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('form', { name: 'Fatura / abonelik ekle' })).toBe(form);
  });
});

describe('Bakım takvim adımı', () => {
  it('bakim.durum hizmetId ile eşleşen satırda dönem bitişi ve adım rozeti gösterir', async () => {
    const kopru = sahteKopru({
      'vade.liste': () => yanit([{ ...kalem, kaynakId: '33333333-3333-4333-8333-333333333333' }]),
      'bakim.durum': () => ({ gizli: false, sonTaramaGunu: null, kacanGun: 0, enAcilOneriId: null, musteriler: [], hizmetler: [{ hizmetId: '33333333-3333-4333-8333-333333333333', kalemTuru: 'bakim', adim: 'hatirlatma', donemBitis: '2026-12-05' }] }),
    });
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru });
    const tablo = await screen.findByRole('table', { name: 'Vade takvimi' });
    expect((await within(tablo).findByText('Hatırlatma'))).toBeTruthy();
    expect(within(tablo).getByText(/Bakım · dönem bitişi/)).toBeTruthy();
  });
  it('bakim.durum alınamazsa satır rozetsiz çizilir', async () => {
    ofisIle(createElement(Vadeler, { aktif: true }), { kopru: sahteKopru({ 'vade.liste': () => yanit([kalem]) }) });
    const tablo = await screen.findByRole('table', { name: 'Vade takvimi' });
    expect(within(tablo).queryByText(/Bakım · dönem bitişi/)).toBeNull();
  });
});
