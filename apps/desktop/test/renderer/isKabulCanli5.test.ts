// @vitest-environment jsdom
// Canlı tur 5 bulguları 3, 4, 5: dönem sonu boş hizmet formdan geçmez, taslakta varsa uyarı + modelsiz düzeltme;
// taslak panelinde ham JSON yok; önizlemede taksit tablosu tarihlerin üstüne taşmaz.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { IntakeAlanDegerSemalari, IntakeOnayHazirlaParamsSemasi, IntakeTaslagiSemasi, type IntakeAlanAdi, type IntakeTaslagi } from '@ofis/contracts';
import { kayitOnizle } from '../../../../packages/host/src/intake/onizleme.js';
import { IsKabul } from '../../src/renderer/sekmeler/IsKabul.js';
import { degerCoz } from '../../src/renderer/sekmeler/formCoz.js';
import { degerMetni } from '../../src/renderer/sekmeler/intakeYardimci.js';
import { duzeltmeSorulari, hizmetSorunlari } from '../../src/renderer/sekmeler/intakeHizmet.js';
import { sahteKopru } from './isKabulKopru.js';
import { bosTaslak, kayitYaniti, ofisIle } from './yardimci.js';

const KOK = decodeURIComponent(import.meta.url.replace(/^file:\/\//, '').replace(/test\/renderer\/[^/]+$/, ''));
const STIL = readFileSync(`${KOK}src/renderer/stil.css`, 'utf8');

beforeAll(() => {
  const s = document.createElement('style');
  s.textContent = STIL;
  document.head.append(s);
});
afterEach(cleanup);

const SIMDI = Date.parse('2026-11-23T09:00:00Z');
type Alanlar = Record<string, { deger: unknown; kaynak: string; durum: string }>;

/** Kayda hazır taslak; yalnız hizmetin dönem sonu boş (model çıkarımı ya da eski form). */
function hizmetiEksikTaslak(): IntakeTaslagi {
  const t = bosTaslak() as unknown as Alanlar;
  const dolu = (deger: unknown) => ({ deger, kaynak: 'kullanici', durum: 'dolu' });
  Object.assign(t, {
    musteriAd: dolu('Sentetik Müşteri'), mevcutMusteri: dolu(false), baslik: dolu('Kurumsal site'),
    fiyat: dolu({ tutarKurus: 2_000_000, paraBirimi: 'TRY' }), hizmetFiyataDahil: dolu(true),
    odemePlani: dolu([{ key: 'taksit-1', tutarKurus: 2_000_000, paraBirimi: 'TRY', vade: '2026-12-01', aciklama: 'Peşinat' }]),
    baslangic: dolu('2026-11-24'), bitis: dolu('2026-12-20'),
    proje: dolu({ projeAdi: 'Sentetik site', yerelKlasor: null, repo: null, durum: 'gecici' }),
    yenilenenHizmetler: { deger: [{
      key: 'h1', type: 'domain', label: 'kanarya-alanadi.com.tr', provider: 'Sağlayıcı A', periodStart: null, periodEnd: null,
      tutarKurus: null, paraBirimi: null,
    }], kaynak: 'cikarim', durum: 'dolu' },
  });
  return t as unknown as IntakeTaslagi;
}

describe('bulgu 3: hizmet satırında dönem sonu', () => {
  it('formda dönem sonu boş hizmet satırı gönderilmez', () => {
    const c = degerCoz('yenilenenHizmetler', [{ tur: 'domain', etiket: 'Alan adı', tutar: '', paraBirimi: 'TRY', bitis: '' }], 'TRY');
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.mesaj).toMatch(/dönem sonu/);
  });

  it('taslaktaki eksik hizmet adlandırılır ve düzeltme sorusu eklenir (host sorusu yokken bile)', () => {
    const t = hizmetiEksikTaslak();
    expect(hizmetSorunlari(t).join(' ')).toMatch(/1\. hizmet: dönem sonu/);
    expect(duzeltmeSorulari(t, []).map((s) => s.alan)).toEqual(['yenilenenHizmetler']);
    // Aynı alan zaten soruluyorsa ikinci kez eklenmez; sorunsuz taslakta ek soru yok.
    expect(duzeltmeSorulari(t, [{ alan: 'yenilenenHizmetler', soru: 'x' }])).toHaveLength(1);
    expect(duzeltmeSorulari(bosTaslak(), [])).toEqual([]);
  });

  it('modelsiz yolda uyarı görünür, kayıt kapalı; formdan düzeltilen taslak gerçek kayıt önizlemesinden geçer', async () => {
    const taslak = hizmetiEksikTaslak() as unknown as Alanlar;
    const durum = () => ({
      oturumId: 'oturum-5', mod: 'form', taslak, ozet: '', sorular: [], sorunlar: [], reddedilenler: [], tarihCevirileri: [],
    });
    const kopru = sahteKopru({
      'intake.baslat': () => durum(),
      'intake.yanitla': (p) => {
        const { alanlar = {} } = p as { alanlar?: Record<string, unknown> };
        for (const [ad, deger] of Object.entries(alanlar)) {
          taslak[ad] = { deger: IntakeAlanDegerSemalari[ad as IntakeAlanAdi].parse(deger), kaynak: 'kullanici', durum: 'dolu' };
        }
        return durum();
      },
      'intake.onizle': () => ({ oturumId: 'oturum-5', taslak, sorunlar: [], eksikler: [], kabulTamam: true, hash: 'h', satirlar: [], sorular: [] }),
      'intake.onayHazirla': (p) => {
        kayitOnizle(IntakeTaslagiSemasi.parse(taslak), IntakeOnayHazirlaParamsSemasi.parse(p), 'is_kabul', 1, SIMDI);
        return kayitYaniti({ oturumId: 'oturum-5' });
      },
    });
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Formla başla' }));

    // Taslak kartı "Dolu" yanında uyarıyı adlandırır.
    const taslakKarti = await screen.findByRole('region', { name: 'Taslak' });
    expect(within(taslakKarti).getByRole('note').textContent).toMatch(/1\. hizmet: dönem sonu yok/);

    // Önizleme: iş kabul niyetinde kayıt kapalı, neden yazılı.
    fireEvent.click(screen.getByRole('button', { name: 'Önizlemeyi yenile' }));
    const hazirla = await screen.findByRole('button', { name: 'Kayda hazırla' }) as HTMLButtonElement;
    const onizleme = screen.getByRole('region', { name: 'Önizleme' });
    await waitFor(() => expect(within(onizleme).getByText(/hizmet satırları düzeltilmeli: 1\. hizmet: dönem sonu/)).toBeTruthy());
    expect(hazirla.disabled).toBe(true);

    // Düzeltme formu: mevcut satır dolu gelir, yalnız dönem sonu girilir.
    const form = screen.getByRole('form', { name: 'Eksik alanlar formu' });
    const kutu = within(form).getByText('Yenilenen hizmetler').closest('fieldset') as HTMLElement;
    expect((within(kutu).getByLabelText('1. hizmet etiketi') as HTMLInputElement).value).toBe('kanarya-alanadi.com.tr');
    fireEvent.change(within(kutu).getByLabelText('1. hizmet dönem sonu'), { target: { value: '2027-11-24' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Alanları gönder' }));
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'intake.yanitla')).toBe(true));
    const gonderilen = (kopru.cagrilar.find((c) => c.method === 'intake.yanitla')?.params as { alanlar: Record<string, unknown> }).alanlar;
    expect(gonderilen['yenilenenHizmetler']).toEqual([{
      key: 'hizmet-1', type: 'domain', label: 'kanarya-alanadi.com.tr', provider: 'Sağlayıcı A', periodStart: null,
      periodEnd: '2027-11-24', tutarKurus: null, paraBirimi: null,
    }]);
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Eksik alanlar formu' })).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Önizlemeyi yenile' }));
    const yeni = await screen.findByRole('button', { name: 'Kayda hazırla' }) as HTMLButtonElement;
    await waitFor(() => expect(yeni.disabled).toBe(false));
    fireEvent.change(screen.getByLabelText('Müşteri kısa adı (slug)'), { target: { value: 'sentetik' } });
    fireEvent.click(yeni);
    expect(await screen.findByRole('button', { name: "Onayla ve CRM'e yaz" })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('bulgu 4: taslak panelinde ham JSON yok', () => {
  const dolu = (deger: unknown) => ({ deger, durum: 'dolu' });
  it('alan adı ve teklif geçerliliği insan dilinde', () => {
    const alanAdi = degerMetni('domain', dolu({ alanAdi: 'ornek.com', registrar: 'Kayıtçı', sahibi: null, bitis: '2027-11-24' }));
    expect(alanAdi).not.toMatch(/[{}"]/);
    expect(alanAdi).toContain('ornek.com');
    expect(alanAdi).toContain('Kayıtçı');
    expect(alanAdi).toContain('2027');
    expect(degerMetni('gecerlilik', dolu({ gun: 30, tarih: null }))).toBe('30 gün');
    const tarihli = degerMetni('gecerlilik', dolu({ gun: null, tarih: '2026-12-31' }));
    expect(tarihli).not.toMatch(/[{}"]/);
    expect(tarihli).toContain('2026');
  });

  it('diğer nesne ve kayıt listeleri de JSON göstermez', () => {
    const degerler: [IntakeAlanAdi, unknown][] = [
      ['coolifyHedefi', { panelId: 'ana', applicationUuid: null, hedefNotu: 'yeni uygulama' }],
      ['proje', { projeAdi: 'Site', yerelKlasor: null, repo: null, durum: 'aktif' }],
      ['kurum', { secim: 'meanval' }],
      ['yenilenenHizmetler', [{ key: 'h', type: 'hosting', label: 'Barındırma', provider: null, periodStart: null, periodEnd: '2027-01-31', tutarKurus: null, paraBirimi: null }]],
      ['musteridenBeklenenler', [{ soru: 'Logo dosyası', yanit: null, tarih: null, sorumlu: null }]],
    ];
    for (const [ad, d] of degerler) expect(degerMetni(ad, dolu(d)), ad).not.toMatch(/[{}"]/);
    expect(degerMetni('musteridenBeklenenler', dolu(degerler[4]?.[1]))).toBe('Logo dosyası');
    expect(degerMetni('yenilenenHizmetler', dolu(degerler[3]?.[1]))).toContain('Barındırma');
  });
});

describe('bulgu 5: önizlemede taksit tablosu', () => {
  it('taksitler bloğu satırın tamamını kaplar, sütunlar daralabilir; tarihlerle çakışmaz', async () => {
    const taslak = hizmetiEksikTaslak();
    const kopru = sahteKopru({
      'intake.baslat': () => ({ oturumId: 'o-6', mod: 'form', taslak, ozet: '', sorular: [], sorunlar: [], reddedilenler: [], tarihCevirileri: [] }),
      'intake.onizle': () => ({ oturumId: 'o-6', taslak, sorunlar: [], eksikler: [], kabulTamam: true, hash: 'h', satirlar: [], sorular: [] }),
    });
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Formla başla' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Önizlemeyi yenile' }));
    const grup = await screen.findByRole('group', { name: 'Fiyat, taksitler, tarihler ve görünürlük' });
    const taksitler = within(grup).getByRole('heading', { name: 'Taksitler' }).parentElement as HTMLElement;
    expect(getComputedStyle(taksitler).getPropertyValue('grid-column')).toBe('1 / -1');
    for (const blok of [...grup.children]) expect(getComputedStyle(blok).minWidth, blok.textContent ?? '').toBe('0px');
  });
});
