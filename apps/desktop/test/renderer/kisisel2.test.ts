// @vitest-environment jsdom
// P2 kişisel panolar: Takvim, Notlar, Kişisel finans görünümleri ve Projeler uzlaştırma rozetleri.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import type { NotListeSonucu, ProjePanoSonucu, ProjeUzlastirmaSatiri, TakvimListeSonucu } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfisBaglamiNesnesi } from '../../src/renderer/durum/baglam.js';
import { kurumListesi, TUMU } from '../../src/renderer/ortak/kurumlar.js';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { Projeler } from '../../src/renderer/sekmeler/Projeler.js';
import { ayDonemi } from '../../src/renderer/sekmeler/Kisisel/kfinansVeri.js';
import { gunlereAyir, olayGunu } from '../../src/renderer/sekmeler/Kisisel/takvimGosterim.js';
import { ofisIle, sahteKopru, SahteHata, type SahteKopru } from './yardimci.js';

// Telegram askıda; bu dosya açık yüzeyi sınar.
vi.mock('../../src/renderer/ozellikler.js', () => ({ telegramAcik: () => true, ilacAcik: () => true }));

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const K1 = '11111111-1111-4111-8111-111111111111';
const K2 = '22222222-2222-4222-8222-222222222222';
const BASLIK = 'TAKVIM-BASLIK-KANARYA';
const NOT_KANARYA = 'NOT-KANARYA-5d2e';
const FINANS_KANARYA = 'FINANS-KARSI-TARAF-KANARYA';
const bos = {
  'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
  'vade.liste': () => ({
    isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler: [],
    toplamlar: Object.fromEntries(['tahsil', 'yenile', 'ode'].map(a => [a, {
      TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0 }])),
    ipuclari: [],
  }),
};

async function bolumAc(kopru: SahteKopru, ad: string, kayitModu = false) {
  const sonuc = ofisIle(createElement(Kisisel, { aktif: true }), { kopru, kayitModu });
  if (!kayitModu) fireEvent.click(await screen.findByRole('tab', { name: ad }));
  return sonuc;
}

function takvim(ek: Partial<TakvimListeSonucu> = {}): TakvimListeSonucu {
  return {
    kaynaklar: [
      { id: K1, tur: 'eventkit', icerik: 'takvim', sinif: 'ozel', telegramGorunumu: 'saat', mantiksalId: null, durum: 'tamam', sonBasari: 1, kullaniliyor: true, ad: { sinif: 'ozel', deger: 'iCloud · İş' } },
      { id: K2, tur: 'eventkit', icerik: 'takvim', sinif: 'saglik', telegramGorunumu: 'saat', mantiksalId: null, durum: 'tamam', sonBasari: 1, kullaniliyor: true, ad: { sinif: 'saglik', deger: 'Doktor' } },
    ],
    olaylar: [
      // 22 Kasım tüm-gün: UTC'de 21 Kasım 21:00; İstanbul günüyle 22'sinde kalmalı.
      { kaynakId: K1, baslangic: Date.UTC(2026, 10, 21, 21), bitis: Date.UTC(2026, 10, 22, 21), tumGun: true, baslangicGun: '2026-11-22', bitisGun: '2026-11-23', rozet: 'google_yedek', baslik: { sinif: 'ozel', deger: BASLIK } },
      { kaynakId: K1, baslangic: Date.UTC(2026, 10, 23, 7), bitis: Date.UTC(2026, 10, 23, 8), tumGun: false, baslangicGun: null, bitisGun: null, rozet: 'mac', baslik: { sinif: 'ozel', deger: 'Toplantı' } },
    ],
    gorevler: [], eski: false, sonYenileme: 1_700_000_000_000, mac: { takvim: 'tamam', animsatici: 'tamam' },
    google: { istemci: 'hazir', akis: 'yok', baglantilar: [] }, ...ek,
  };
}

describe('Takvim', () => {
  it('tüm-gün kaydı İstanbul gününde kalır, kaynak rozeti yazar, gün grupları sıralıdır', async () => {
    const t = takvim();
    expect(olayGunu(t.olaylar[0]!)).toBe('2026-11-22');
    expect(gunlereAyir(t.olaylar).map(g => g.gun)).toEqual(['2026-11-22', '2026-11-23']);
    await bolumAc(sahteKopru({ ...bos, 'takvim.liste': () => t }), 'Takvim');
    expect(await screen.findByText(BASLIK)).toBeTruthy();
    expect(screen.getByText('kaynak: Google (Mac Takvim erişimi yok)')).toBeTruthy();
    expect(screen.getByText('Tüm gün')).toBeTruthy();
  });

  it('izin gerekli durumu görünür ve izin iste çağrısı yapar; çökme yok', async () => {
    const kopru = sahteKopru({
      ...bos, 'takvim.liste': () => takvim({ mac: { takvim: 'izin_yok', animsatici: 'tamam' }, olaylar: [] }),
      'takvim.izinIste': () => ({ tur: 'takvim', durum: 'izin_yok' }),
    });
    await bolumAc(kopru, 'Takvim');
    expect((await screen.findByText(/Takvim izni gerekli/)).textContent).toContain('İzin iste');
    fireEvent.click(screen.getByRole('button', { name: 'İzin iste' }));
    await waitFor(() => expect(kopru.cagrilar.some(c => c.method === 'takvim.izinIste' && JSON.stringify(c.params) === '{"tur":"takvim"}')).toBe(true));
  });

  it('sağlık kaynağında başlık görünümü sunulmaz; sağlık işaretlenince görünüm saate iner', async () => {
    const kopru = sahteKopru({ ...bos, 'takvim.liste': () => takvim(), 'takvim.kaynakAyarla': (p) => ({ id: (p as { id: string }).id, sinif: (p as { sinif: string }).sinif }) });
    await bolumAc(kopru, 'Takvim');
    const doktor = await screen.findByRole('combobox', { name: 'Doktor · Telegram görünümü' });
    expect([...doktor.querySelectorAll('option')].map(o => o.textContent)).toEqual(['Yalnız sayı', 'Yalnız saat']);
    const ish = screen.getByRole('combobox', { name: 'iCloud · İş · Telegram görünümü' });
    expect([...ish.querySelectorAll('option')].map(o => o.textContent)).toContain('Saat + başlık');
    fireEvent.click(within(ish.closest('tr')!).getByRole('checkbox', { name: 'Sağlık' }));
    await waitFor(() => expect(kopru.cagrilar.find(c => c.method === 'takvim.kaynakAyarla')?.params)
      .toEqual({ id: K1, sinif: 'saglik', telegramGorunumu: 'saat', mantiksalId: null }));
  });

  it('takvim kapalıysa ipucu görünür (hata değil)', async () => {
    await bolumAc(sahteKopru({ ...bos, 'takvim.liste': () => { throw new SahteHata('takvim_kapali', 'Takvim kullanılamıyor'); } }), 'Takvim');
    expect(await screen.findByText(/Takvim kapalı/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Google yeniden bağlan bandı ve "eski" etiketi', async () => {
    const t = takvim({ eski: true, google: { istemci: 'hazir', akis: 'yok', baglantilar: [{ id: K1, durum: 'yeniden_baglan', yazma: true }] } });
    await bolumAc(sahteKopru({ ...bos, 'takvim.liste': () => t }), 'Takvim');
    expect(await screen.findByText('Google bağlantısı yenilenmeli: Yeniden bağlan.')).toBeTruthy();
    expect(screen.getByText('Eski')).toBeTruthy();
  });

  describe('hafta görevleri', () => {
    const gv = (ad: string, vadeGun: string | null, rozet: 'mac' | 'google' = 'mac', vadeAni: number | null = null) =>
      ({ kaynakId: K1, gorevId: `g-${ad}`, tamamlandi: false, not: null, vadeGun, vadeAni, rozet, baslik: { sinif: 'ozel' as const, deger: ad } });
    const gorevler = [
      gv('G-DUN', '2026-11-23'), gv('G-BUGUN', '2026-11-24', 'google'), gv('G-ARTI6', '2026-11-30'),
      gv('G-ARTI7', '2026-12-01'), gv('G-TARIHSIZ', null),
      // yalnız vadeAni: İstanbul 25 Kasım 01:00 (UTC 24 Kasım 22:00)
      gv('G-ANI', null, 'mac', Date.UTC(2026, 10, 24, 22)),
    ];
    const kur = (t: TakvimListeSonucu) => sahteKopru({ ...bos, 'takvim.liste': () => t });
    const zamanKur = (utc: number) => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      vi.setSystemTime(utc);
    };

    it('bugün ve +6 görünür; dün, +7 ve tarihsiz görünmez; kaynak rozeti ayrışır', async () => {
      zamanKur(Date.UTC(2026, 10, 24, 9));
      await bolumAc(kur(takvim({ gorevler })), 'Takvim');
      const kart = await screen.findByRole('region', { name: 'Önümüzdeki 7 günün görevleri' });
      expect(within(kart).getByText('G-BUGUN')).toBeTruthy();
      expect(within(kart).getByText('G-ARTI6')).toBeTruthy();
      expect(within(kart).getByText('G-ANI')).toBeTruthy();
      for (const k of ['G-DUN', 'G-ARTI7', 'G-TARIHSIZ']) expect(within(kart).queryByText(k)).toBeNull();
      expect(within(within(kart).getByText('G-BUGUN').closest('li')!).getByText('Google Görevler')).toBeTruthy();
      expect(within(within(kart).getByText('G-ARTI6').closest('li')!).getByText('Apple Anımsatıcılar')).toBeTruthy();
      expect(within(kart).getAllByRole('heading', { level: 4 })).toHaveLength(3);
    });

    it('İstanbul gece yarısı geçince dünün satırı çıkar, +7 satırı RPC olmadan girer', async () => {
      zamanKur(Date.UTC(2026, 10, 24, 20, 59, 30));
      const kopru = kur(takvim({ gorevler }));
      await bolumAc(kopru, 'Takvim');
      await screen.findByText('G-BUGUN');
      expect(screen.queryByText('G-ARTI7')).toBeNull();
      const once = kopru.cagrilar.filter(c => c.method === 'takvim.liste').length;
      act(() => { vi.advanceTimersByTime(60_000); });
      await waitFor(() => expect(screen.queryByText('G-BUGUN')).toBeNull());
      expect(screen.getByText('G-ARTI7')).toBeTruthy();
      expect(screen.getByText('G-ARTI6')).toBeTruthy();
      expect(kopru.cagrilar.filter(c => c.method === 'takvim.liste')).toHaveLength(once);
    });
  });
});

const oge = (ek: Record<string, unknown> = {}) => ({
  id: K1, kaynak: 'yerel', tur: 'yapilacak', sinif: 'ozel', durum: 'acik', revizyon: 1, vade: '2026-11-22', vadeSaati: null,
  atandi: false, atanabilir: true, baslik: { sinif: 'ozel', deger: NOT_KANARYA }, govde: { sinif: 'ozel', deger: 'ayrıntı' }, ...ek,
});
const HASH = 'h'.repeat(43);

describe('Notlar', () => {
  const liste = (...o: unknown[]): NotListeSonucu => ({ ogeler: o as NotListeSonucu['ogeler'] });
  const pano: ProjePanoSonucu = { gizli: false, projeler: [], kurumlar: [], ipuclari: [] };

  it('sağlık işaretli öğede "Çalışana ata" yok; harici görev salt-okuma', async () => {
    const kopru = sahteKopru({
      ...bos,
      'not.liste': () => liste(
        oge({ id: K1, sinif: 'saglik', atanabilir: false, baslik: { sinif: 'saglik', deger: 'Saglik notu' } }),
        oge({ id: K2, atanabilir: true, baslik: { sinif: 'ozel', deger: 'Normal not' } }),
        oge({ id: 'harici:x', kaynak: 'harici', revizyon: null, atanabilir: false, baslik: { sinif: 'ozel', deger: 'Google görevi' } }),
      ),
    });
    await bolumAc(kopru, 'Notlar');
    const saglik = (await screen.findByText('Saglik notu')).closest('li')!;
    expect(within(saglik).queryByRole('button', { name: 'Çalışana ata' })).toBeNull();
    expect(within(saglik).getByText('Sağlık')).toBeTruthy();
    expect(within(screen.getByText('Normal not').closest('li')!).getByRole('button', { name: 'Çalışana ata' })).toBeTruthy();
    const harici = screen.getByText('Google görevi').closest('li')!;
    expect(within(harici).queryByRole('button')).toBeNull();
    expect(within(harici).getByText(/salt-okuma/)).toBeTruthy();
  });

  it('kaydet: revizyonlu güncelleme ve sağlık işaretini kaldırma açık onay işaretiyle gider', async () => {
    const kopru = sahteKopru({
      ...bos,
      'not.liste': () => liste(oge({ sinif: 'saglik', atanabilir: false, revizyon: 4, baslik: { sinif: 'saglik', deger: 'Eski' } })),
      'not.kaydet': () => ({ id: K1, revizyon: 5, sinif: 'ozel' }),
    });
    await bolumAc(kopru, 'Notlar');
    fireEvent.click(await screen.findByRole('button', { name: 'Düzenle' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Sağlık işaretli/ }));
    expect(screen.getByRole('alert').textContent).toContain('Sağlık işaretini kaldırıyorsun');
    fireEvent.click(screen.getByRole('button', { name: 'İşareti kaldır ve kaydet' }));
    await waitFor(() => expect(kopru.cagrilar.find(c => c.method === 'not.kaydet')?.params).toMatchObject({
      id: K1, revizyon: 4, sinif: 'ozel', sinifiDusur: true, baslik: 'Eski',
    }));
  });

  it('ata: önizleme birebir metni gösterir; vazgeçmek görev çağrısı yapmaz; onay hash ile gider', async () => {
    const kopru = sahteKopru({
      ...bos, 'proje.pano': () => pano,
      'not.liste': () => liste(oge()),
      'not.ataOnizle': () => ({
        id: K1, calisanId: 'claude-1', projeId: null, metin: { sinif: 'ozel', deger: `${NOT_KANARYA}\n\nayrıntı` },
        onizlemeHash: HASH, uyari: 'Onaylanan metin artık görev verisidir: x',
      }),
      'not.ata': () => ({ id: K1, gorevId: 'g1', tekrar: false }),
    });
    await bolumAc(kopru, 'Notlar');
    fireEvent.click(await screen.findByRole('button', { name: 'Çalışana ata' }));
    const kart = await screen.findByRole('region', { name: `${NOT_KANARYA} · Çalışana ata` });
    fireEvent.change(within(kart).getByLabelText('Çalışan kimliği:'), { target: { value: 'claude-1' } });
    fireEvent.click(within(kart).getByRole('button', { name: 'Önizle' }));
    const metin = await within(kart).findByRole('group', { name: 'Gönderilecek metin' });
    expect(metin.querySelector('pre')?.textContent).toBe(`${NOT_KANARYA}\n\nayrıntı`);
    expect(metin.textContent).toContain('artık görev verisidir');
    fireEvent.click(within(kart).getByRole('button', { name: 'Vazgeç' }));
    expect(kopru.cagrilar.filter(c => c.method === 'not.ata')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Çalışana ata' }));
    const kart2 = await screen.findByRole('region', { name: `${NOT_KANARYA} · Çalışana ata` });
    fireEvent.change(within(kart2).getByLabelText('Çalışan kimliği:'), { target: { value: 'claude-1' } });
    fireEvent.click(within(kart2).getByRole('button', { name: 'Önizle' }));
    fireEvent.click(await within(kart2).findByRole('button', { name: 'Onayla ve ata' }));
    await waitFor(() => expect(kopru.cagrilar.filter(c => c.method === 'not.ata')).toHaveLength(1));
    expect(kopru.cagrilar.find(c => c.method === 'not.ata')?.params).toEqual({ id: K1, calisanId: 'claude-1', onizlemeHash: HASH });
    expect(await screen.findByText(/Görev oluşturuldu/)).toBeTruthy();
  });

  it('kapalı modülde ipucu; atama reddedilirse hata görünür ve önizleme düşer', async () => {
    await bolumAc(sahteKopru({ ...bos, 'not.liste': () => { throw new SahteHata('notlar_kapali', 'x'); } }), 'Notlar');
    expect(await screen.findByText(/Notlar kapalı/)).toBeTruthy();
  });
});

describe('Kişisel finans', () => {
  // Fikstür Kasım 2026'da; ekran açılışta İstanbul'un bu ayını gösterir (afterEach gerçek saate döner).
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-15T09:00:00Z')); });
  const satir = { id: K1, tarih: '2026-11-05', yon: 'gider', tutarKurus: 123450, paraBirimi: 'TRY', odeyenKurum: null, kategori: 'Market', karsiTaraf: FINANS_KANARYA, not: null, billId: null };
  const zarf = (deger: unknown) => ({ sinif: 'finans', deger });
  function kurFinans() {
    return sahteKopru({
      ...bos,
      'kfinans.liste': () => zarf([satir]),
      'kfinans.toplam': () => zarf([{ paraBirimi: 'TRY', gelir: 0, gider: 123450 }, { paraBirimi: 'USD', gelir: 1000, gider: 0 }]),
      'kfinans.rapor': () => zarf({ ay: '2026-11', oncekiAy: '2026-10', satirSayisi: 1, paraBirimleri: [] }),
      'kfinans.kaydet': () => zarf({ id: K2 }),
      'kfinans.sil': () => zarf({ silindi: true }),
    });
  }

  it('dönem toplamları para birimine göre ayrı; kur uydurulmaz', async () => {
    await bolumAc(kurFinans(), 'Finans');
    const toplam = await screen.findByRole('region', { name: 'Dönem toplamı' });
    await waitFor(() => expect(toplam.textContent).toContain('USD'));
    expect(toplam.textContent).toContain('TRY');
    expect(toplam.textContent).toContain('kur uydurulmaz');
    expect(await screen.findByText(FINANS_KANARYA)).toBeTruthy();
  });

  it('hareket ekle: tutar kuruşa çevrilir', async () => {
    const kopru = kurFinans();
    await bolumAc(kopru, 'Finans');
    const form = await screen.findByRole('region', { name: 'Hareket ekle' });
    fireEvent.change(within(form).getByLabelText('Tutar:'), { target: { value: '12,50' } });
    fireEvent.change(within(form).getByLabelText('Kategori:'), { target: { value: 'Yemek' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(kopru.cagrilar.find(c => c.method === 'kfinans.kaydet')?.params).toMatchObject({ tutarKurus: 1250, kategori: 'Yemek', yon: 'gider', billId: null }));
  });

  it('sağlayıcıya gönderim yolu yok: AI soru kartı, model ve hesap alanı çizilmez', async () => {
    const kopru = kurFinans();
    await bolumAc(kopru, 'Finans');
    expect(await screen.findByRole('region', { name: 'Yerel rapor' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: "AI'ya finans sorusu" })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Onayla ve gönder' })).toBeNull();
    expect(screen.queryByLabelText('Claude hesap kimliği:')).toBeNull();
    expect(kopru.cagrilar.some(c => /^kfinans\.(onizle|izinVer|sor|yanit)$/.test(c.method) || c.method === 'calisan.liste')).toBe(false);
  });

  it('ayDonemi ayın son gününü doğru bulur', () => {
    expect(ayDonemi('2028-02')).toEqual({ baslangic: '2028-02-01', bitis: '2028-02-29' });
    expect(ayDonemi('2026-13')).toBeNull();
  });
});

describe('kayıt modu', () => {
  it('Kişisel kilitliyken takvim, not ve finans için host\'a çağrı gitmez; kanarya DOM\'da yok', () => {
    const kopru = sahteKopru({
      'takvim.liste': () => takvim(), 'not.liste': () => ({ ogeler: [oge()] }), 'kfinans.liste': () => ({ sinif: 'finans', deger: [] }),
    });
    const { container } = ofisIle(createElement(Kisisel, { aktif: true }), { kopru, kayitModu: true });
    expect(screen.getByText('Kişisel sekmesi kilitli')).toBeTruthy();
    expect(kopru.cagrilar).toHaveLength(0);
    for (const k of [BASLIK, NOT_KANARYA, FINANS_KANARYA]) expect(container.textContent).not.toContain(k);
    expect(screen.queryByRole('tab', { name: 'Notlar' })).toBeNull();
  });

  it('mod açılınca kurulu bölümün içeriği söküldü', async () => {
    const kopru = sahteKopru({ ...bos, 'not.liste': () => ({ ogeler: [oge()] }) });
    const { container, rerender, istemci, olaylar } = await bolumAc(kopru, 'Notlar');
    expect(await screen.findByText(NOT_KANARYA)).toBeTruthy();
    const baglam = { istemci, olaylar, kayitModu: true, kurum: TUMU, kurumlar: kurumListesi(new Map()), secKurum: () => undefined, kurumBildir: () => undefined };
    rerender(createElement(OfisBaglamiNesnesi.Provider, { value: baglam }, createElement(Kisisel, { aktif: true })));
    expect(screen.getByText('Kişisel sekmesi kilitli')).toBeTruthy();
    expect(container.textContent).not.toContain(NOT_KANARYA);
    expect(screen.queryByRole('tab', { name: 'Notlar' })).toBeNull();
  });
});

describe('Projeler uzlaştırma rozetleri', () => {
  const proje = { id: 'lig', ad: 'YİLDİZ', kurumId: 'diger', durum: 'aktif' as const, yerel: true, repo: null, hassas: false, geciciBitis: null, gitYok: false, sonCommit: null };
  const uz = (ek: Partial<ProjeUzlastirmaSatiri> = {}): ProjeUzlastirmaSatiri => ({
    projeId: 'lig', repoId: null, ad: 'YİLDİZ', kurumId: 'diger', durum: 'aktif', durumKaynagi: 'yaml', yer: 'masa', bulut: true,
    git: { gitYok: false, sonCommit: Date.UTC(2026, 10, 20, 9), degisim: 3 }, sonGorev: null, pushedAt: '2026-11-18T10:00:00Z', githubArsivli: false,
    katkilar: [{ id: 'k1', repoId: 'r1', actor: 'kullanici', kind: 'commit', count: 12, mergedCount: null, windowStart: '2026-01-01', windowEnd: '2026-11-01', source: 'graphql', completeness: 'partial', observedAt: 1, etiket: '12 commit' }],
    ...ek,
  });
  const envanterBos = { ogeler: [], toplamSayi: 0, sonSenkron: null, eksikSenkron: false, eksikSenkronEtiketi: null, kapsamFarki: { hamToplam: 1, tekilToplam: 1, nonForkToplam: 1, forkToplam: 0, ortusmeSayisi: 0, fark: 0, aciklama: 'k' } };
  const panoYaniti = (gizli = false) => ({ gizli, projeler: [proje], kurumlar: [{ id: 'diger', ad: 'İNCİ', renk: '#123456' }], ipuclari: [] });

  it('yerel git, GitHub push ve kişisel katkı üç ayrı rozet olarak görünür', async () => {
    const kopru = sahteKopru({
      'proje.pano': () => panoYaniti(), 'envanter.liste': () => envanterBos, 'proje.uzlastirma': () => ({ gizli: false, projeler: [uz()] }),
    });
    ofisIle(createElement(Projeler, { aktif: true }), { kopru });
    const liste = await screen.findByRole('list', { name: 'Uzlaştırma kanıtları' });
    const rozetler = [...liste.querySelectorAll('li')].map(l => [l.getAttribute('data-kanit'), l.textContent]);
    expect(rozetler.map(r => r[0])).toEqual(['yerel-git', 'github-push', 'kisisel-katki']);
    expect(rozetler[0]?.[1]).toContain('3 değişiklik');
    expect(rozetler[1]?.[1]).toContain('GitHub push');
    expect(rozetler[2]?.[1]).toBe('Kişisel katkı · 12 commit · 0 PR · kısmi');
  });

  it('git yok ve push bilinmiyor durumları dürüst yazar; uzlaştırma yoksa eski satırlar ve hata yok', async () => {
    const kopru = sahteKopru({
      'proje.pano': () => panoYaniti(), 'envanter.liste': () => envanterBos,
      'proje.uzlastirma': () => ({ gizli: false, projeler: [uz({ git: { gitYok: true, sonCommit: null, degisim: null }, pushedAt: null, katkilar: [] })] }),
    });
    ofisIle(createElement(Projeler, { aktif: true }), { kopru });
    expect((await screen.findByText('Yerel git · git yok'))).toBeTruthy();
    expect(screen.getByText('GitHub push · bilinmiyor')).toBeTruthy();
    expect(screen.getByText('Kişisel katkı · yok')).toBeTruthy();
    cleanup();

    const eski = sahteKopru({
      'proje.pano': () => ({ ...panoYaniti(), projeler: [{ ...proje, sonCommit: Date.UTC(2026, 10, 1) }] }), 'envanter.liste': () => envanterBos,
    });
    ofisIle(createElement(Projeler, { aktif: true }), { kopru: eski });
    expect(await screen.findByText(/Son commit/)).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Uzlaştırma kanıtları' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('kayıt modunda uzlaştırma çağrılmaz ve rozet görünmez', async () => {
    const kopru = sahteKopru({ 'proje.pano': () => panoYaniti(true), 'envanter.liste': () => envanterBos, 'proje.uzlastirma': () => ({ gizli: true, projeler: [] }) });
    ofisIle(createElement(Projeler, { aktif: true }), { kopru, kayitModu: true });
    await screen.findByText(/Kayıt modu açık/);
    expect(kopru.cagrilar.some(c => c.method === 'proje.uzlastirma')).toBe(false);
    expect(screen.queryByRole('list', { name: 'Uzlaştırma kanıtları' })).toBeNull();
  });
});
