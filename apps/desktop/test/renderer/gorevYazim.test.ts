// @vitest-environment jsdom
// Google Tasks yazımı: saf mantık (yazılabilir, sıralama, iyimser, değişim) ve Takvim/Bugün davranışı.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { TakvimListeSonucu } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import {
  gorevAnahtari, gorevDegisimi, gorevleriSirala, gorevYazilabilirMi, iyimserUygula, yazilabilirKaynaklar,
} from '../../src/renderer/sekmeler/Kisisel/takvimGosterim.js';
import { ofisIle, sahteKopru, SahteHata } from './yardimci.js';

vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => false, ilacAcik: () => false }));
afterEach(() => { vi.useRealTimers(); cleanup(); Reflect.deleteProperty(window, 'ofis'); });

const KG = '11111111-1111-4111-8111-111111111111'; // Google görev kaynağı
const KM = '22222222-2222-4222-8222-222222222222'; // Mac Anımsatıcılar
const kaynak = (id: string, tur: 'google' | 'eventkit', icerik: 'gorev' | 'takvim', ad: string) =>
  ({ id, tur, icerik, sinif: 'ozel' as const, telegramGorunumu: 'saat' as const, mantiksalId: null, durum: 'tamam' as const, sonBasari: 1, kullaniliyor: true, ad: { sinif: 'ozel' as const, deger: ad } });
const gv = (gorevId: string, baslik: string, vadeGun: string | null, o: Partial<TakvimListeSonucu['gorevler'][number]> = {}) =>
  ({ kaynakId: KG, gorevId, vadeGun, vadeAni: null, rozet: 'google' as const, tamamlandi: false, baslik: { sinif: 'ozel' as const, deger: baslik }, not: null, ...o });
const veri = (gorevler: TakvimListeSonucu['gorevler']): TakvimListeSonucu => ({
  kaynaklar: [kaynak(KG, 'google', 'gorev', 'Görevlerim'), kaynak(KM, 'eventkit', 'gorev', 'Anımsatıcılar')],
  olaylar: [], gorevler, eski: false, sonYenileme: 1, mac: { takvim: 'tamam', animsatici: 'tamam' },
  google: { istemci: 'hazir', akis: 'yok', baglantilar: [] },
});
const bos = {
  'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
  'vade.liste': () => ({
    isGunu: '2026-11-24', durum: 'guncel', eskiVeriEtiketi: null, kalemler: [],
    toplamlar: Object.fromEntries(['tahsil', 'yenile', 'ode'].map(a => [a, {
      TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 }])),
    ipuclari: [],
  }),
};

describe('görev yazım mantığı', () => {
  it('yazılabilir: yalnız Google görev kaynağı ve Mac rozeti olmayan', () => {
    const v = veri([]);
    expect(yazilabilirKaynaklar(v.kaynaklar).map(k => k.id)).toEqual([KG]);
    expect(gorevYazilabilirMi(gv('a', 'A', null), v.kaynaklar)).toBe(true);
    expect(gorevYazilabilirMi(gv('a', 'A', null, { rozet: 'mac' }), v.kaynaklar)).toBe(false);
    expect(gorevYazilabilirMi(gv('a', 'A', null, { kaynakId: KM }), v.kaynaklar)).toBe(false);
    const izinsiz = [{ ...kaynak(KG, 'google', 'gorev', 'Görevlerim'), yazilabilir: false }];
    expect(yazilabilirKaynaklar(izinsiz)).toEqual([]);
    expect(gorevYazilabilirMi(gv('a', 'A', null), izinsiz)).toBe(false);
  });

  it('sıralama: tamamlananlar sonda, grup içinde vade günü, tarihsiz en sonda, eşitte özgün sıra', () => {
    const s = gorevleriSirala([
      gv('1', 'bitti', '2026-11-20', { tamamlandi: true }), gv('2', 'tarihsiz', null), gv('3', 'geç', '2026-11-26'),
      gv('4', 'erken', '2026-11-24'), gv('5', 'erken-2', '2026-11-24'),
    ]);
    expect(s.map(g => g.baslik.deger)).toEqual(['erken', 'erken-2', 'geç', 'tarihsiz', 'bitti']);
  });

  it('iyimser güncelleme girdiyi değiştirmez ve yalnız eşleşen görevi çevirir', () => {
    const v = veri([gv('a', 'A', null), gv('b', 'B', null)]);
    const y = iyimserUygula(v, new Map([[gorevAnahtari({ kaynakId: KG, gorevId: 'a' }), true]]));
    expect(y.gorevler.map(g => g.tamamlandi)).toEqual([true, false]);
    expect(v.gorevler[0]!.tamamlandi).toBe(false);
    expect(iyimserUygula(v, new Map())).toBe(v);
  });

  it('düzenleme: yalnız değişen alan gider; boş not/gün null olur; boş başlık geçersiz', () => {
    const g = gv('a', 'Başlık', '2026-11-24', { not: { sinif: 'ozel', deger: 'eski not' } });
    expect(gorevDegisimi(g, { baslik: 'Başlık', not: 'eski not', vadeGun: '2026-11-24' })).toEqual({});
    expect(gorevDegisimi(g, { baslik: ' Yeni ', not: '', vadeGun: '' })).toEqual({ baslik: 'Yeni', not: null, vadeGun: null });
    expect(gorevDegisimi(g, { baslik: '  ', not: '', vadeGun: '' })).toBeNull();
  });
});

describe('görev yazım arayüzü', () => {
  async function takvimAc(kopru: ReturnType<typeof sahteKopru>) {
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    fireEvent.click(await screen.findByRole('tab', { name: 'Takvim' }));
  }
  const bugun = () => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.UTC(2026, 10, 24, 9)); };

  it('kutu tamamlama gönderir; hata olunca iyimser değer geri alınır ve metin görünür', async () => {
    bugun();
    const kopru = sahteKopru({
      ...bos, 'takvim.liste': () => veri([gv('a', 'Fatura gönder', '2026-11-24')]),
      'takvim.gorevGuncelle': () => { throw new SahteHata('google_yazma_izni', 'x'); },
    });
    await takvimAc(kopru);
    const kutu = await screen.findByRole('checkbox', { name: 'Tamamla: Fatura gönder' }) as HTMLInputElement;
    fireEvent.click(kutu);
    await waitFor(() => expect(kopru.cagrilar.find(c => c.method === 'takvim.gorevGuncelle')?.params)
      .toEqual({ kaynakId: KG, gorevId: 'a', tamamlandi: true }));
    expect(await screen.findByText(/Görev yazmak için Google bağlantısını yenileyin/)).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: 'Tamamla: Fatura gönder' }) as HTMLInputElement).checked).toBe(false);
  });

  it('Mac görevinin kutusu devre dışı ve ipucu yazar; Google görevi ekle satırı görünür', async () => {
    bugun();
    await takvimAc(sahteKopru({ ...bos, 'takvim.liste': () => veri([gv('m', 'Mac işi', '2026-11-24', { kaynakId: KM, rozet: 'mac' })]) }));
    const kutu = await screen.findByRole('checkbox', { name: 'Tamamla: Mac işi' }) as HTMLInputElement;
    expect(kutu.disabled).toBe(true);
    expect(screen.getByText(/Mac Anımsatıcılar salt okunur/)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Yeni görev başlığı' })).toBeTruthy();
  });

  it('ekleme formu takvim.gorevEkle çağırır (gün isteğe bağlı)', async () => {
    bugun();
    const kopru = sahteKopru({ ...bos, 'takvim.liste': () => veri([]), 'takvim.gorevEkle': () => ({ kaynakId: KG, gorevId: 'n' }) });
    await takvimAc(kopru);
    const alan = await screen.findByRole('textbox', { name: 'Yeni görev başlığı' });
    fireEvent.change(alan, { target: { value: 'Yeni iş' } });
    fireEvent.change(screen.getByLabelText('Yeni görev günü (isteğe bağlı)'), { target: { value: '2026-11-25' } });
    fireEvent.submit(alan.closest('form')!);
    await waitFor(() => expect(kopru.cagrilar.find(c => c.method === 'takvim.gorevEkle')?.params)
      .toEqual({ kaynakId: KG, baslik: 'Yeni iş', vadeGun: '2026-11-25' }));
  });

  it('Google görev kaynağı yoksa ekleme satırı gösterilmez', async () => {
    bugun();
    const v = { ...veri([]), kaynaklar: [kaynak(KM, 'eventkit', 'gorev', 'Anımsatıcılar')] };
    await takvimAc(sahteKopru({ ...bos, 'takvim.liste': () => v }));
    await screen.findByRole('heading', { name: 'Takvim' });
    expect(screen.queryByRole('textbox', { name: 'Yeni görev başlığı' })).toBeNull();
  });

  it('yazma izni olmayan kaynakta ekleme satırı yok ve kutu devre dışı', async () => {
    bugun();
    const v = { ...veri([gv('a', 'İzinsiz', '2026-11-24')]), kaynaklar: [{ ...kaynak(KG, 'google', 'gorev', 'Görevlerim'), yazilabilir: false }] };
    await takvimAc(sahteKopru({ ...bos, 'takvim.liste': () => v }));
    const kutu = await screen.findByRole('checkbox', { name: 'Tamamla: İzinsiz' }) as HTMLInputElement;
    expect(kutu.disabled).toBe(true);
    expect(screen.queryByRole('textbox', { name: 'Yeni görev başlığı' })).toBeNull();
  });

  it('kırpılmış not düzenleme formunda salt okunur ve ipucu gösterir', async () => {
    bugun();
    const g = gv('a', 'Uzun notlu', '2026-11-24', { not: { sinif: 'ozel', deger: 'n'.repeat(2000) }, notKirpildi: true });
    await takvimAc(sahteKopru({ ...bos, 'takvim.liste': () => veri([g]) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Düzenle: Uzun notlu' }));
    const not = screen.getByRole('textbox', { name: 'Görev notu' }) as HTMLInputElement;
    expect(not.readOnly).toBe(true);
    expect(not.maxLength).toBe(2000);
    expect(screen.getAllByText(/burada düzenlenemez/).length).toBeGreaterThan(0);
  });
});
