// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Hesaplar } from '../../src/renderer/sekmeler/Hesaplar.js';
import { ofisIle, SahteHata, sahteKopru, type Isleyici } from './yardimci.js';

afterEach(cleanup);

const ZAMAN = 1_800_000_000_000;
const kota = {
  observedAt: ZAMAN, confidence: 'verified', stale: false, source: 'yokla', hesapId: 'claude-ana', hesapEtiketi: null,
  saglayici: 'claude', saglik: 'hazir', limitBitis: null, pencereler: [],
};
const kadro = () => ({
  kayitModu: false, observedAt: ZAMAN, calisiyor: [],
  girdi: { kurumlar: [], odalar: [], calisanlar: [{ id: 'editor', oda: 'yazi', tur: 'rol' }], projeler: [] },
});
const simdi = () => ({
  observedAt: ZAMAN, eventCursor: 0, employees: [], applications: [], sessions: [], deployments: [],
  quotas: [kota], kurumKullanimi: [], bekleyenOnay: 0,
});
const sonuc = (durum: string, neden: string | null = null) => (
  { hesapId: 'claude-ana', saglayici: 'claude', durum, neden, testZamani: ZAMAN }
);
const liste = (ek: object = {}, etiket: string | null = 'Eski ad') => ({
  hesaplar: [{ hesapId: 'claude-ana', saglayici: 'claude', etiket, varsayilan: true, yonetilen: false, baglanti: null, ...ek }],
});

function kur(ek: Record<string, Isleyici> = {}, l: () => unknown = () => liste()) {
  const kopru = sahteKopru({ 'simdi.durum': simdi, 'sahne.yerlesim': kadro, 'hesap.liste': l, ...ek });
  ofisIle(createElement(Hesaplar, { aktif: true }), { kopru });
  return kopru;
}

describe('Hesaplar: etiket düzenleme', () => {
  it('düzenle, kaydet, listeyi yeniler ve odak düğmeye döner', async () => {
    let etiket = 'Eski ad';
    const kopru = kur({
      'hesap.etiketDuzenle': (p) => { etiket = (p as { etiket: string }).etiket; return { hesapId: 'claude-ana', etiket }; },
    }, () => liste({}, etiket));
    await screen.findByRole('heading', { level: 4, name: 'Eski ad · claude' });
    const dugme = screen.getByRole('button', { name: 'Etiketi düzenle' });
    fireEvent.click(dugme);
    const girdi = screen.getByLabelText<HTMLInputElement>('Yeni etiket');
    expect(girdi.value).toBe('Eski ad');
    expect(document.activeElement).toBe(girdi);
    fireEvent.change(girdi, { target: { value: 'Yeni ad' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText('Etiket güncellendi.')).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'hesap.etiketDuzenle', params: { hesapId: 'claude-ana', etiket: 'Yeni ad' } });
    expect(await screen.findByRole('heading', { level: 4, name: 'Yeni ad · claude' })).toBeTruthy();
    expect(kopru.cagrilar.filter((c) => c.method === 'hesap.liste').length).toBeGreaterThan(1);
    expect(screen.queryByLabelText('Yeni etiket')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Etiketi düzenle' })));
  });

  it('boş kaydetmek etiketi kaldırır', async () => {
    const kopru = kur({ 'hesap.etiketDuzenle': () => ({ hesapId: 'claude-ana', etiket: null }) });
    await screen.findByRole('heading', { level: 4, name: 'Eski ad · claude' });
    fireEvent.click(screen.getByRole('button', { name: 'Etiketi düzenle' }));
    fireEvent.change(screen.getByLabelText('Yeni etiket'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect(await screen.findByText('Etiket kaldırıldı.')).toBeTruthy();
    expect(kopru.cagrilar).toContainEqual({ method: 'hesap.etiketDuzenle', params: { hesapId: 'claude-ana', etiket: '' } });
  });

  it('Vazgeç ve Escape çağrı üretmez', async () => {
    const kopru = kur();
    await screen.findByRole('heading', { level: 4, name: 'Eski ad · claude' });
    fireEvent.click(screen.getByRole('button', { name: 'Etiketi düzenle' }));
    fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(screen.queryByLabelText('Yeni etiket')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Etiketi düzenle' }));
    fireEvent.keyDown(screen.getByLabelText('Yeni etiket'), { key: 'Escape' });
    expect(screen.queryByLabelText('Yeni etiket')).toBeNull();
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.etiketDuzenle')).toBe(false);
  });

  it('host hatası alert olur ve form açık kalır', async () => {
    kur({ 'hesap.etiketDuzenle': () => { throw new SahteHata('yaml_yazilamadi', 'Yazılamadı'); } });
    await screen.findByRole('heading', { level: 4, name: 'Eski ad · claude' });
    fireEvent.click(screen.getByRole('button', { name: 'Etiketi düzenle' }));
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Yazılamadı');
    expect(screen.getByLabelText('Yeni etiket')).toBeTruthy();
  });

  it('varsayılan hesap için de çağrı gider', async () => {
    const kopru = kur({ 'hesap.etiketDuzenle': () => ({ hesapId: 'claude-ana', etiket: 'Ben' }) });
    await screen.findByText('Varsayılan');
    fireEvent.click(screen.getByRole('button', { name: 'Etiketi düzenle' }));
    fireEvent.change(screen.getByLabelText('Yeni etiket'), { target: { value: 'Ben' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await screen.findByText('Etiket güncellendi.');
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.etiketDuzenle')).toBe(true);
  });
});

describe('Hesaplar: bağlantı testi', () => {
  it('test sürerken düğme kilitli, ikinci tıklama çağrı üretmez, sonuç Bağlı olur', async () => {
    let coz: (v: unknown) => void = () => undefined;
    const kopru = kur({ 'hesap.baglantiTest': () => new Promise((r) => { coz = r; }) });
    await screen.findByText('Bağlantı test edilmedi');
    const dugme = screen.getByRole<HTMLButtonElement>('button', { name: 'Bağlantıyı test et' });
    fireEvent.click(dugme);
    expect(await screen.findByText('Test ediliyor…')).toBeTruthy();
    expect(dugme.disabled).toBe(true);
    fireEvent.click(dugme);
    expect(kopru.cagrilar.filter((c) => c.method === 'hesap.baglantiTest')).toHaveLength(1);
    coz(sonuc('bagli'));
    expect(await screen.findByText('Bağlı')).toBeTruthy();
    expect(screen.getByText(/Yerel CLI oturumu açık/)).toBeTruthy();
    expect(screen.getByText(/Son test/)).toBeTruthy();
  });

  it('bağlı değil + varsayılan hesapta giriş ipucu gösterir', async () => {
    kur({ 'hesap.baglantiTest': () => sonuc('bagliDegil') });
    await screen.findByText('Bağlantı test edilmedi');
    fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı test et' }));
    expect(await screen.findByText('Bağlı değil')).toBeTruthy();
    expect(screen.getByText('Terminal’de claude auth login ile giriş yap.')).toBeTruthy();
  });

  it('denetlenemedi nedenini yazar', async () => {
    kur({ 'hesap.baglantiTest': () => sonuc('denetlenemedi', 'ikili_yok') });
    await screen.findByText('Bağlantı test edilmedi');
    fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı test et' }));
    expect(await screen.findByText('Denetlenemedi')).toBeTruthy();
    expect(screen.getByText('CLI bulunamadı.')).toBeTruthy();
  });

  it('listedeki son sonuç test çağrısı olmadan görünür', async () => {
    const kopru = kur({}, () => liste({ baglanti: sonuc('bagli') }));
    expect(await screen.findByText('Bağlı')).toBeTruthy();
    expect(kopru.cagrilar.some((c) => c.method === 'hesap.baglantiTest')).toBe(false);
  });

  it('yonetilen:false hesapta kaldırma yok, test ve etiket var; yonetilen:true hesapta kaldırma var', async () => {
    kur();
    await screen.findByRole('heading', { level: 4, name: 'Eski ad · claude' });
    expect(screen.queryByRole('button', { name: 'Kaydı kaldır' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Bağlantıyı test et' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Etiketi düzenle' })).toBeTruthy();
    cleanup();
    kur({}, () => liste({ varsayilan: false, yonetilen: true }));
    expect(await screen.findByRole('button', { name: 'Kaydı kaldır' })).toBeTruthy();
  });
});

describe('Hesaplar: simdi.durum gelmezse', () => {
  it('hesap.liste kayıtları kart olarak görünür; test ve etiket düğmelerine ulaşılır', async () => {
    kur({ 'simdi.durum': () => { throw new SahteHata('zaman_asimi', 'Zaman aşımı'); } }, () => ({
      hesaplar: [
        ...liste().hesaplar,
        { hesapId: 'codex-ana', saglayici: 'codex', etiket: null, varsayilan: true, yonetilen: false, baglanti: null },
      ],
    }));
    expect(await screen.findByRole('heading', { level: 4, name: 'Eski ad · claude' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 4, name: 'codex-ana · codex' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Bağlantıyı test et' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Etiketi düzenle' })).toHaveLength(2);
    expect(screen.queryByText('Kayıtlı hesap yok.')).toBeNull();
  });
});
