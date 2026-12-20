// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { Netlestirme } from '../../src/renderer/sekmeler/musteriler/netlestirme/Netlestirme.js';
import { ofisIle, SahteHata, sahteKopru } from './yardimci.js';
afterEach(cleanup);
it('bayat önizleme uyarılır ve eski onay tekrar sunulmaz', async () => {
  const kume = 'repo:a/b'; const onizleme = { onayId: '11111111-1111-4111-8111-111111111111', hash: 'abcdefghijklmnop', musteri: { mod: 'yeni', ad: 'Örnek', sirket: null, slug: 'ornek', iliski: 'dogrudan' }, hizmetler: [], baglar: [] };
  const temel = { kume, revizyon: 1, durum: 'onay_bekliyor', uyeler: [], ilgiliOlabilir: [], oneriler: { iliski: null, kasaFaturaFqdnleri: [], coolifyBizimSunucu: false, bulutBarindirma: false }, taslak: { kimin: { mod: 'yeni', ad: 'Örnek', sirket: null, slug: 'ornek' }, iliski: 'dogrudan', isDurumu: 'canli', varliklar: [], baglar: [], sonraSor: [], not: '' }, onizleme, bekleyenMakbuz: false, hata: null, musteriId: null, dogrulanmaYuzdesi: 100, olusturmaAt: 1, guncellemeAt: 1 };
  let bayat = false; const oge = { kume, baslik: 'Örnek iş', durum: 'acik', kartDurumu: 'onay_bekliyor', siraPuani: 200, uyeSayisi: 1, turler: ['repo'], yenidenAcildi: false, yeniKanit: false, bekleyenMakbuz: false, elemeNedeni: null, bitisGun: null, kalanGun: null, canli: false, showcaseMusteriId: null };
  const kopru = sahteKopru({ 'netlestirme.kuyruk': () => ({ gizli: false, kapsam: 'acik', sayilar: { acik: 1, ertelenen: 0, elenen: 0, yazildi: 0 }, ogeler: [oge] }), 'musteri.liste': () => ({ gizli: false, durum: 'guncel', kesitAt: null, cekildiAt: null, nesil: 1, esitleniyor: false, sonHata: null, musteriler: [] }), 'netlestirme.kart': () => ({ gizli: false, kart: bayat ? { ...temel, durum: 'bayat', revizyon: 2, onizleme: null } : temel }), 'netlestirme.yaz': () => { bayat = true; throw new SahteHata('onizleme_bayat', 'Bayat'); } });
  ofisIle(createElement(Netlestirme, { aktif: true }), { kopru }); fireEvent.click(await screen.findByRole('button', { name: 'Örnek iş' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Onayla ve yaz' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Önizleme bayat');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Onayla ve yaz' })).toBeNull());
});

const KUYRUK_OGE = (kume: string, baslik: string, durum = 'acik') => ({ kume, baslik, durum, kartDurumu: 'taslak', siraPuani: 200, uyeSayisi: 1, turler: ['repo'], yenidenAcildi: false, yeniKanit: false, bekleyenMakbuz: false, elemeNedeni: durum === 'elendi' ? 'deneme' : null, bitisGun: null, kalanGun: null, canli: false, showcaseMusteriId: null });
const KART = (kume: string, ad: string) => ({ kume, revizyon: 1, durum: 'taslak', uyeler: [], ilgiliOlabilir: [], oneriler: { iliski: null, kasaFaturaFqdnleri: [], coolifyBizimSunucu: false, bulutBarindirma: false }, taslak: { kimin: { mod: 'yeni', ad, sirket: null, slug: 'ornek' }, iliski: 'dogrudan', isDurumu: 'canli', varliklar: [], baglar: [], sonraSor: [], not: '' }, onizleme: null, bekleyenMakbuz: false, hata: null, musteriId: null, dogrulanmaYuzdesi: 100, olusturmaAt: 1, guncellemeAt: 1 });
const MUSTERI_LISTE = () => ({ gizli: false, durum: 'guncel', kesitAt: null, cekildiAt: null, nesil: 1, esitleniyor: false, sonHata: null, musteriler: [] });

it('seçim değişince önceki kartın geç yanıtı yeni kartın üzerine yazılmaz', async () => {
  let birak: ((v: unknown) => void) | undefined;
  const kopru = sahteKopru({
    'netlestirme.kuyruk': () => ({ gizli: false, kapsam: 'acik', sayilar: { acik: 2, ertelenen: 0, elenen: 0, yazildi: 0 }, ogeler: [KUYRUK_OGE('repo:a/a', 'A işi'), KUYRUK_OGE('repo:b/b', 'B işi')] }),
    'musteri.liste': MUSTERI_LISTE,
    'netlestirme.kart': (p) => { const k = (p as { kume: string }).kume; return { gizli: false, kart: KART(k, k === 'repo:a/a' ? 'A Müşteri' : 'B Müşteri') }; },
    'netlestirme.taslakKaydet': () => new Promise((coz) => { birak = coz; }),
  });
  const onay = window.confirm; window.confirm = () => true;
  ofisIle(createElement(Netlestirme, { aktif: true }), { kopru });
  fireEvent.click(await screen.findByRole('button', { name: 'A işi' }));
  const ad = await screen.findByLabelText('Ad');
  fireEvent.change(ad, { target: { value: 'A Değişti' } });
  fireEvent.click(screen.getByRole('button', { name: 'Taslağı kaydet' }));
  fireEvent.click(screen.getByRole('button', { name: 'B işi' }));
  await waitFor(() => expect((screen.getByLabelText('Ad') as HTMLInputElement).value).toBe('B Müşteri'));
  birak?.({ kart: KART('repo:a/a', 'A Değişti') });
  await new Promise((coz) => { setTimeout(coz, 20); });
  expect((screen.getByLabelText('Ad') as HTMLInputElement).value).toBe('B Müşteri');
  window.confirm = onay;
});

it('elenen kartta önizleme ve ertele yok; önce geri al gösterilir', async () => {
  const kopru = sahteKopru({
    'netlestirme.kuyruk': (p) => { const k = (p as { kapsam?: string }).kapsam ?? 'acik'; return { gizli: false, kapsam: k, sayilar: { acik: 0, ertelenen: 0, elenen: 1, yazildi: 0 }, ogeler: k === 'elenen' ? [KUYRUK_OGE('repo:e/e', 'Elenen iş', 'elendi')] : [] }; },
    'musteri.liste': MUSTERI_LISTE,
    'netlestirme.kart': () => ({ gizli: false, kart: KART('repo:e/e', 'E') }),
    'netlestirme.geriAl': () => ({ acilanKumeler: ['repo:e/e'], acilanAdayAdedi: 1 }),
  });
  ofisIle(createElement(Netlestirme, { aktif: true }), { kopru });
  fireEvent.change(await screen.findByLabelText('Görünüm'), { target: { value: 'elenen' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Elenen iş' }));
  const geri = await screen.findByRole('button', { name: 'Geri al' });
  expect(screen.queryByRole('button', { name: 'Önizle' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Ertele' })).toBeNull();
  fireEvent.click(geri);
  await waitFor(() => expect(kopru.cagrilar).toContainEqual({ method: 'netlestirme.geriAl', params: { kumeler: ['repo:e/e'] } }));
});

it('önizlemede tutar kuruştan para biçimine çevrilir', async () => {
  const kume = 'repo:t/t';
  const onizleme = { onayId: '11111111-1111-4111-8111-111111111111', hash: 'abcdefghijklmnop', musteri: { mod: 'yeni', ad: 'T', sirket: null, slug: 't', iliski: 'dogrudan' }, hizmetler: [{ islem: 'create', anahtar: 'hizmet-1', tur: 'bakim', etiket: 'Bakım', tanimlayici: null, bitisGun: '2027-01-01', hesapSahibi: 'biz', odeyen: 'musteri', yansitma: 'ayri', tutarKurus: 10_000, paraBirimi: 'TRY' }], baglar: [] };
  const kopru = sahteKopru({
    'netlestirme.kuyruk': () => ({ gizli: false, kapsam: 'acik', sayilar: { acik: 1, ertelenen: 0, elenen: 0, yazildi: 0 }, ogeler: [KUYRUK_OGE(kume, 'T işi')] }),
    'musteri.liste': MUSTERI_LISTE,
    'netlestirme.kart': () => ({ gizli: false, kart: { ...KART(kume, 'T'), durum: 'onay_bekliyor', onizleme } }),
  });
  ofisIle(createElement(Netlestirme, { aktif: true }), { kopru });
  fireEvent.click(await screen.findByRole('button', { name: 'T işi' }));
  const satir = await screen.findByText(/Ekle: bakim/);
  expect(satir.textContent).toContain('100,00');
  expect(satir.textContent).not.toContain('10000');
});
