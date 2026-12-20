// Eksikler saf mantığı: ön ayar, yazılacak alanlar, canlı sahiplik hataları, kart parametreleri, slug ve salt-okunur ayrımı.
import { describe, expect, it } from 'vitest';
import { MusteriEksikKartAcParamsSemasi, type EksikHizmet, type EksikMusteri } from '@ofis/contracts';
import {
  BOS_MUSTERI_TASLAGI, BOS_YENI_HIZMET, BOS_YENI_MUSTERI, bosHizmetTaslagi, duzenlenebilirSatirMi, hepsiBende, hizmetSeti, hizmetSorunlari, kartParametreleri, tutarGirdisiGorunurMu, tutarSilinecekMi, pasifUyarisi,
  slugla, taslakParaBirimi, yazilabilirBlokMu, yeniHizmetOlustur, yeniMusteriParametreleri,
} from '../../src/renderer/sekmeler/musteriler/eksikler/eksikMantik.js';

const M1 = '11111111-1111-4111-8111-111111111111';
const H1 = '22222222-2222-4222-8222-222222222222';
const H2 = '33333333-3333-4333-8333-333333333333';
const T1 = '44444444-4444-4444-8444-444444444444';

function hizmet(ek: Partial<EksikHizmet> = {}): EksikHizmet {
  return {
    hizmetId: H1, tur: 'alan_adi', etiket: null, tanimlayici: 'ornek.com', saglayici: null, donemBaslangic: null, donemBitis: '2027-01-01', tutar: null, paraBirimi: 'TRY',
    hesapSahibi: 'bilinmiyor', odeyen: 'bilinmiyor', yansitma: 'dogrulanacak', aktif: true,
    eksikler: ['saglayici', 'hesap_sahibi', 'odeyen'], acikOdemeAdedi: 0, tutarsizOdemeAdedi: 0, acikOdemeler: [], yazilabilir: true, ...ek,
  };
}
function musteri(hizmetler: EksikHizmet[], ek: Partial<EksikMusteri> = {}): EksikMusteri {
  return { musteriId: M1, ad: 'Örnek Ltd', iliski: 'dogrudan', durum: 'aktif', yazilabilir: true, eksikler: [], acikKartId: null, hizmetler, teklifler: [], ...ek };
}

describe('Hepsi bende ön ayarı', () => {
  it('tam üç alanı biz/biz/ayri yapar, diğer alanlara dokunmaz', () => {
    const t = { ...bosHizmetTaslagi(hizmet()), saglayici: 'GoDaddy' };
    const y = hepsiBende(t);
    expect([y.hesapSahibi, y.odeyen, y.yansitma]).toEqual(['biz', 'biz', 'ayri']);
    expect(y.saglayici).toBe('GoDaddy');
    expect(hizmetSeti(hizmet(), hepsiBende(bosHizmetTaslagi(hizmet())))).toEqual({ hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri' });
  });
});

describe('hizmetSeti ve canlı sahiplik hataları', () => {
  it('dokunulmamış satır boş küme verir; yalnız girilen ve farklı seçilenler gider', () => {
    const h = hizmet({ eksikler: ['saglayici', 'tutar', 'donem_baslangic', 'yansitma'], yansitma: 'dogrulanacak', odeyen: 'biz', hesapSahibi: 'biz' });
    expect(hizmetSeti(h, bosHizmetTaslagi(h))).toEqual({});
    const t = { ...bosHizmetTaslagi(h), saglayici: ' GoDaddy ', tutar: '1.500,50', paraBirimi: 'USD' as const, donemBaslangic: '2026-01-01', yansitma: 'ayri' as const };
    expect(hizmetSeti(h, t)).toEqual({ saglayici: 'GoDaddy', tutarKurus: 150050, paraBirimi: 'USD', donemBaslangic: '2026-01-01', yansitma: 'ayri' });
  });

  it('Pasife al aktif=false yazar', () => {
    const h = hizmet();
    expect(hizmetSeti(h, { ...bosHizmetTaslagi(h), pasifeAl: true })).toEqual({ aktif: false });
  });

  it('sahiplik kuralları Türkçe hata metni üretir', () => {
    const h = hizmet();
    const t = { ...bosHizmetTaslagi(h), odeyen: 'musteri' as const, yansitma: 'ayri' as const };
    expect(hizmetSorunlari(h, t)).toEqual(['Müşteri ödüyorsa yansıtma "yok" olmalı']);
    const yok = { ...bosHizmetTaslagi(h), hesapSahibi: 'biz' as const, odeyen: 'biz' as const, yansitma: 'yok' as const, tutar: '10' };
    // Yansıtma yok iken tutar girdisi gizli: içinde kalan eski metin yok sayılır, gönderilmez.
    expect(hizmetSorunlari(h, yok)).toEqual([]);
    expect(hizmetSeti(h, yok)).not.toHaveProperty('tutarKurus');
    expect(hizmetSorunlari(h, { ...bosHizmetTaslagi(h), tutar: 'abc' })[0]).toContain('Geçerli bir tutar');
    expect(hizmetSorunlari(h, hepsiBende(bosHizmetTaslagi(h)))).toEqual([]);
  });
});

describe('kartParametreleri', () => {
  it('değişiklik yoksa bos=true; yalnız ilişki seçimi geçerli karttır', () => {
    const m = musteri([hizmet()], { iliski: null, eksikler: ['iliski'] });
    const bos = kartParametreleri(m, BOS_MUSTERI_TASLAGI);
    expect(bos.ok).toBe(false);
    if (!bos.ok) expect(bos.bos).toBe(true);
    const s = kartParametreleri(m, { ...BOS_MUSTERI_TASLAGI, iliski: 'ic_marka' });
    expect(s).toEqual({ ok: true, params: { musteri: { mod: 'mevcut', musteriId: M1, iliski: 'ic_marka' }, guncellemeler: [], yeniHizmetler: [] } });
  });

  it('düzenlenen hizmetler ve yeni hizmetler tek kartta; sonuç sözleşme şemasından geçer', () => {
    const h = hizmet();
    const m = musteri([h, hizmet({ hizmetId: H2, tanimlayici: 'diger.com' })]);
    const yeni = { ...BOS_YENI_HIZMET, tur: 'alan_adi' as const, tanimlayici: ' YENI.com ', donemBitis: '2027-06-01', tutar: '100', hesapSahibi: 'biz' as const, odeyen: 'biz' as const, yansitma: 'ayri' as const };
    const s = kartParametreleri(m, { iliski: '', durum: '', hizmetler: { [H1]: hepsiBende(bosHizmetTaslagi(h)) }, yeniler: [yeni] });
    expect(s.ok).toBe(true);
    if (!s.ok) return;
    expect(s.params.guncellemeler).toEqual([{ hizmetId: H1, set: { hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri' } }]);
    expect(s.params.yeniHizmetler[0]).toMatchObject({ tanimlayici: 'yeni.com', tutarKurus: 10000, paraBirimi: 'TRY', donemYil: 1 });
    expect(MusteriEksikKartAcParamsSemasi.safeParse(s.params).success).toBe(true);
  });

  it('sahiplik hatası kartı engeller; hata hizmet adını taşır; yazılamayan satır atlanır', () => {
    const h = hizmet();
    const t = { ...bosHizmetTaslagi(h), odeyen: 'musteri' as const, yansitma: 'ayri' as const };
    const s = kartParametreleri(musteri([h]), { ...BOS_MUSTERI_TASLAGI, hizmetler: { [H1]: t } });
    expect(s.ok).toBe(false);
    if (!s.ok) expect(s.hata).toBe('ornek.com: Müşteri ödüyorsa yansıtma "yok" olmalı');
    const yazilamaz = kartParametreleri(musteri([hizmet({ yazilabilir: false })]), { ...BOS_MUSTERI_TASLAGI, hizmetler: { [H1]: hepsiBende(bosHizmetTaslagi(h)) } });
    expect(yazilamaz.ok).toBe(false);
  });
});

describe('yeni hizmet ve yeni müşteri', () => {
  it('alan adında tanımlayıcı zorunlu, bitiş zorunlu, tür sunucuda tanımlayıcı isteğe bağlı', () => {
    expect(yeniHizmetOlustur({ ...BOS_YENI_HIZMET, donemBitis: '2027-01-01' })).toEqual({ ok: false, hata: 'Alan adı hizmetinde tanımlayıcı (alan adı) zorunlu.' });
    expect(yeniHizmetOlustur({ ...BOS_YENI_HIZMET, tanimlayici: 'a.com' })).toEqual({ ok: false, hata: 'Dönem bitişi gerekli.' });
    expect(yeniHizmetOlustur({ ...BOS_YENI_HIZMET, tanimlayici: 'gecersiz', donemBitis: '2027-01-01' }).ok).toBe(false);
    const sunucu = yeniHizmetOlustur({ ...BOS_YENI_HIZMET, tur: 'sunucu', etiket: 'VPS', donemBitis: '2027-01-01' });
    expect(sunucu.ok).toBe(true);
    expect(yeniHizmetOlustur({ ...BOS_YENI_HIZMET, tur: 'sunucu', donemBitis: '2027-01-01', donemYil: '0' }).ok).toBe(false);
  });

  it('slug Türkçe harfleri ASCII yapar', () => {
    expect(slugla('Şükrü Çağlayan İnşaat A.Ş.')).toBe('sukru-caglayan-insaat-a-s');
    expect(slugla('  --  ')).toBe('');
    expect(slugla('a'.repeat(120))).toHaveLength(100);
  });

  it('yeni müşteri: ad, slug ve en az bir hizmet gerekir', () => {
    const hizmetT = { ...BOS_YENI_HIZMET, tanimlayici: 'yeni.com', donemBitis: '2027-01-01' };
    const bos = yeniMusteriParametreleri(BOS_YENI_MUSTERI);
    expect(bos.ok).toBe(false);
    const s = yeniMusteriParametreleri({ ...BOS_YENI_MUSTERI, ad: ' Yeni Müşteri ', slug: 'yeni-musteri', hizmetler: [hizmetT] });
    expect(s.ok).toBe(true);
    if (s.ok) expect(s.params.musteri).toEqual({ mod: 'yeni', ad: 'Yeni Müşteri', sirket: null, slug: 'yeni-musteri', iliski: 'dogrudan' });
    const hizmetsiz = yeniMusteriParametreleri({ ...BOS_YENI_MUSTERI, ad: 'X', slug: 'x' });
    expect(hizmetsiz.ok).toBe(false);
    if (!hizmetsiz.ok) expect(hizmetsiz.hata).toBe('En az bir hizmet ekle.');
  });
});

describe('liste türetmeleri', () => {
  it('blok: ilişki, hizmet ya da teklif eksiği olan müşteri gösterilir (ödeme silme ve teklif düzeltme dahil)', () => {
    const odeme = hizmet({ eksikler: ['odeme_tutar'], tutarsizOdemeAdedi: 2 });
    const pasif = hizmet({ hizmetId: H2, tanimlayici: 'pasif.com', aktif: false, eksikler: ['pasif_acik_odeme'], acikOdemeAdedi: 1 });
    const teklif = { teklifId: T1, baslik: 'Web sitesi', durum: 'gonderildi' as const, toplam: null, paraBirimi: 'TRY' as const, gecerlilik: null, eksikler: ['teklif_toplam' as const], yazilabilir: true };
    expect(yazilabilirBlokMu(musteri([odeme]))).toBe(true);
    expect(yazilabilirBlokMu(musteri([pasif]))).toBe(true);
    expect(yazilabilirBlokMu(musteri([], { teklifler: [teklif] }))).toBe(true);
    expect(yazilabilirBlokMu(musteri([hizmet({ eksikler: [] })]))).toBe(false);
    expect(yazilabilirBlokMu(musteri([], { iliski: null, eksikler: ['iliski'] }))).toBe(true);
  });

  it('müşteri durumu: yalnız yansımadan farklıysa karta girer; pasif uyarısı kalan hizmet ve ödemeyi sayar', () => {
    const h = hizmet({ acikOdemeAdedi: 2 });
    const m = musteri([h], { durum: 'aktif' });
    expect(kartParametreleri(m, { ...BOS_MUSTERI_TASLAGI, durum: 'aktif' })).toMatchObject({ ok: false, bos: true });
    const s = kartParametreleri(m, { ...BOS_MUSTERI_TASLAGI, durum: 'pasif' });
    expect(s.ok && s.params.musteri).toEqual({ mod: 'mevcut', musteriId: M1, durum: 'pasif' });
    expect(pasifUyarisi(m, { ...BOS_MUSTERI_TASLAGI, durum: 'pasif' })).toBe('Müşteri pasife alınınca 1 etkin hizmet ve 2 açık ödeme olduğu gibi kalır; gerekirse önce hizmetleri pasife al, ödemeleri sil.');
    expect(pasifUyarisi(m, { ...BOS_MUSTERI_TASLAGI, durum: 'teklif' })).toBeNull();
    expect(pasifUyarisi(musteri([], { durum: 'pasif' }), { ...BOS_MUSTERI_TASLAGI, durum: 'pasif' })).toBeNull();
  });
});

describe('Bulgu düzeltmeleri', () => {
  it('R4: yalnız sağlayıcı yazılırsa yansıma sahipliği sonradan değişse de set yalnız saglayici taşır', () => {
    const t = { ...bosHizmetTaslagi(hizmet()), saglayici: 'GoDaddy' };
    expect(t.hesapSahibi).toBeUndefined();
    const sonra = hizmet({ hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri' });
    expect(hizmetSeti(sonra, t)).toEqual({ saglayici: 'GoDaddy' });
  });

  it('R4: yansımayla aynı seçilen sahiplik değeri gönderilmez, farklı olan gönderilir', () => {
    const h = hizmet({ hesapSahibi: 'biz', odeyen: 'biz', yansitma: 'ayri' });
    expect(hizmetSeti(h, { ...bosHizmetTaslagi(h), odeyen: 'biz', yansitma: 'dogrulanacak' })).toEqual({ yansitma: 'dogrulanacak' });
  });

  it('R6: para birimi seçimi hizmetin kendi para biriminden başlar', () => {
    const usd = hizmet({ paraBirimi: 'USD' });
    expect(taslakParaBirimi(usd, bosHizmetTaslagi(usd))).toBe('USD');
    // Seçilmemiş birim donmaz: yansıma sonradan değişirse güncel birim kullanılır.
    expect(taslakParaBirimi({ ...usd, paraBirimi: 'EUR' }, bosHizmetTaslagi(usd))).toBe('EUR');
    const h = hizmet({ paraBirimi: 'EUR' });
    expect(hizmetSeti(h, { ...bosHizmetTaslagi(h), tutar: '10' })).toEqual({ tutarKurus: 1000, paraBirimi: 'EUR' });
  });

  it('R7a: taslak yansıtması ödeme açıyor ve etkili tutar yoksa tutar girdisi görünür', () => {
    const yok = hizmet({ eksikler: ['yansitma'], yansitma: 'yok', odeyen: 'biz', hesapSahibi: 'biz' });
    expect(tutarGirdisiGorunurMu(yok, bosHizmetTaslagi(yok))).toBe(false);
    expect(tutarGirdisiGorunurMu(yok, { ...bosHizmetTaslagi(yok), yansitma: 'ayri' })).toBe(true);
    const dolu = hizmet({ eksikler: ['yansitma'], tutar: { kurus: 100, paraBirimi: 'TRY' } });
    expect(tutarGirdisiGorunurMu(dolu, { ...bosHizmetTaslagi(dolu), yansitma: 'ayri' })).toBe(false);
  });

  it('R7b: yansıtma yok yapılırsa yansımadaki tutar null yazılır ve sahiplik hatası çıkmaz', () => {
    const h = hizmet({ eksikler: ['yansitma'], yansitma: 'ayri', odeyen: 'biz', hesapSahibi: 'biz', tutar: { kurus: 150000, paraBirimi: 'TRY' } });
    const t = { ...bosHizmetTaslagi(h), yansitma: 'yok' as const };
    expect(tutarSilinecekMi(h, t)).toBe(true);
    expect(hizmetSeti(h, t)).toEqual({ yansitma: 'yok', tutarKurus: null });
    expect(hizmetSorunlari(h, t)).toEqual([]);
    expect(hizmetSeti(h, { ...t, tutar: '5' })).toEqual({ yansitma: 'yok', tutarKurus: null });
    expect(tutarSilinecekMi(h, bosHizmetTaslagi(h))).toBe(false);
  });

  it('tanımlayıcı: etiket FQDN ise önceden dolar, küçük harfe çevrilir, geçersizse hata, set identifier olarak gider', () => {
    const h = hizmet({ tanimlayici: null, etiket: 'Yeni.COM', eksikler: ['tanimlayici'] });
    const t = bosHizmetTaslagi(h);
    expect(t.tanimlayici).toBe('yeni.com');
    expect(hizmetSeti(h, t)).toEqual({ tanimlayici: 'yeni.com' });
    expect(bosHizmetTaslagi(hizmet({ tanimlayici: null, etiket: 'Ana site', eksikler: ['tanimlayici'] })).tanimlayici).toBe('');
    expect(hizmetSorunlari(h, { ...t, tanimlayici: 'gecersiz' })[0]).toContain('geçerli alan adı');
    expect(hizmetSorunlari(h, { ...t, tanimlayici: '' })[0]).toContain('gerekli');
    const s = kartParametreleri(musteri([h]), { ...BOS_MUSTERI_TASLAGI, hizmetler: { [H1]: { ...t, tanimlayici: ' ORNEK.com ' } } });
    expect(s.ok).toBe(true);
    if (s.ok) expect(s.params.guncellemeler).toEqual([{ hizmetId: H1, set: { tanimlayici: 'ornek.com' } }]);
    const bos = kartParametreleri(musteri([h]), { ...BOS_MUSTERI_TASLAGI, hizmetler: { [H1]: { ...t, tanimlayici: 'gecersiz' } } });
    expect(bos.ok).toBe(false);
  });
});

describe('Doğrulama turu kalıntıları', () => {
  it('etiketten ön-dolan tanımlayıcı satıra dokunulmadan karta girer', () => {
    const h = hizmet({ tur: 'alan_adi', etiket: 'Yeni.com', tanimlayici: null, eksikler: ['tanimlayici'] });
    const m = { musteriId: h.hizmetId, ad: 'Ornek', iliski: 'dogrudan', yazilabilir: true, eksikler: [], acikKartId: null, hizmetler: [h], teklifler: [] } as unknown as EksikMusteri;
    const k = kartParametreleri(m, BOS_MUSTERI_TASLAGI);
    expect(k.ok && k.params.guncellemeler).toEqual([{ hizmetId: h.hizmetId, set: { tanimlayici: 'yeni.com' } }]);
  });

  it('ekranda olmayan (yazılabilir eksiği kalmamış) satırın eski taslağı gönderilmez', () => {
    const h = hizmet({ eksikler: [] });
    const m = { musteriId: h.hizmetId, ad: 'Ornek', iliski: null, yazilabilir: true, eksikler: ['iliski'], acikKartId: null, hizmetler: [h], teklifler: [] } as unknown as EksikMusteri;
    const k = kartParametreleri(m, { iliski: 'dogrudan', durum: '', hizmetler: { [h.hizmetId]: hepsiBende(bosHizmetTaslagi(h)) }, yeniler: [] });
    expect(k.ok && k.params.guncellemeler).toEqual([]);
  });

  it('yalnız tutarsız açık ödemesi olan satır form göstermez ve karta girmez (ekran ile gönderim aynı küme)', () => {
    const h = hizmet({ eksikler: ['odeme_tutar'], acikOdemeAdedi: 1, tutarsizOdemeAdedi: 1 });
    expect(duzenlenebilirSatirMi(h)).toBe(false);
    expect(duzenlenebilirSatirMi(hizmet())).toBe(true);
    const k = kartParametreleri(musteri([h]), { ...BOS_MUSTERI_TASLAGI, hizmetler: { [H1]: { ...bosHizmetTaslagi(h), pasifeAl: true, tutar: '100' } } });
    expect(k).toMatchObject({ ok: false, bos: true });
  });
});
