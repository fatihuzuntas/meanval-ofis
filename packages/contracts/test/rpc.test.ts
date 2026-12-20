import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  ElSikismaSemasi, ElSikismaYanitiSemasi, HataKoduSemasi, IstekSemasi,
  MetodSemasi, OlayAboneIptalParamsSemasi, OlayAboneParamsSemasi,
  PROTOKOL_SURUMU, SONUC_SOZLESMELERI, YanitSemasi,
} from '../src/rpc.js';
import type { HataKodu, Istek, Metod, Yanit } from '../src/rpc.js';
import { EK_IS_METOTLARI, EkIsKapsamSonucuSemasi, EkIsKartAcParamsSemasi } from '../src/ekIs.js';
import { FIYAT_METOTLARI } from '../src/fiyat.js';
import {
  OneriGuncellendiOlaySemasi, OneriListeSonucuSemasi, OneriTuruSemasi, OneriVerisiSemasi,
} from '../src/oneri.js';
import { BakimFiyatKaynagiSemasi, OneriGirdisiSemasi } from '../src/bakim.js';
import { FATURA_METOTLARI, FaturaKuyrukSonucuSemasi } from '../src/fatura.js';
import { FIYAT_ASGARI_CEVAP, KalibrasyonGirdisiSemasi, TAKSIT_KARTI_ACIK } from '../src/fiyat.js';
import { MUSTERI_EKSIK_METOTLARI } from '../src/musteriEksik.js';
import { MUSTERI_YEREL_METOTLARI, MusteriYerelKaydetParamsSemasi } from '../src/musteriYerel.js';
import { SITE_ISI_METOTLARI, SiteIsiKartAcParamsSemasi } from '../src/siteFiyat.js';
import {
  GorevTarayiciGoruntuParamsSemasi, GorevTarayiciGoruntuSonucuSemasi, TARAYICI_GORUNTU_BAYT,
} from '../src/tarayici.js';

import { GorevUzaktanAdresParamsSemasi, GorevUzaktanAdresSonucuSemasi } from '../src/uzaktan.js';
import {
  TERMINAL_HATA_KODLARI, TERMINAL_METOTLARI, TerminalBaslatParamsSemasi, TerminalIsVerParamsSemasi,
  TerminalKabukBaslatParamsSemasi, TerminalOkSonucuSemasi,
} from '../src/terminal.js';
import { GOREV_HATA_KODLARI } from '../src/gorev.js';
import {
  KAYNAK_HATA_KODLARI, KAYNAK_METOTLARI, KaynakDurumParamsSemasi, KaynakDurumSonucuSemasi,
} from '../src/kaynak.js';

const istegin: Istek = {
  v: PROTOKOL_SURUMU, id: 'istek-1', method: 'olay.abone', params: { afterEventId: 0 },
};

describe('RPC', () => {
  it('18 terminal ve kanca metodunu tekil olarak kaydeder', () => {
    expect(TERMINAL_METOTLARI).toHaveLength(18);
    expect(new Set(TERMINAL_METOTLARI).size).toBe(18);
    expect(TERMINAL_METOTLARI).toEqual(expect.arrayContaining(['terminal.kabukBaslat', 'terminal.kabukListe']));
    expect(SONUC_SOZLESMELERI['terminal.izle']).toEqual({ sema: TerminalOkSonucuSemasi, adIcermez: true });
    for (const method of TERMINAL_METOTLARI) {
      expect(IstekSemasi.parse({ ...istegin, method }).method).toBe(method);
      // İçeriksiz bırakma sonucu host kaydında doğrulanır.
      if (method !== 'terminal.birak') expect(SONUC_SOZLESMELERI[method], method).toBeDefined();
    }
    for (const tur of ['terminal.veri', 'terminal.durum', 'terminal.sahne']) {
      expect(MetodSemasi.safeParse(tur).success).toBe(false);
    }
  });

  it('terminal hata kodlarını mod revizyonuyla taşır', () => {
    expect(Object.values(TERMINAL_HATA_KODLARI)).toEqual([
      'terminal_yok', 'hedef_gecersiz', 'hesap_gecersiz', 'kayit_modu', 'oturum_mesgul', 'onay_bekliyor',
      'guven_reddi', 'pty_yok', 'disk_dolu', 'bellek_kritik',
    ]);
    for (const kod of Object.values(TERMINAL_HATA_KODLARI)) {
      const yanit = { id: 'istek-1', ok: false, hata: { kod, mesaj: 'Terminal hatası' }, modRev: 8 };
      expect(YanitSemasi.parse(yanit)).toEqual(yanit);
    }
  });

  it('v3 ve v4 metotlarını kabul eder', () => {
    const metodlar: Metod[] = [
      'ofis.durum', 'olay.abone', 'gorev.olustur', 'gorev.iptal', 'gorev.devamEt', 'gorev.yanitla',
      'gorev.yonlendir', 'gorev.mesaj', 'gorev.tarayiciGoruntu', 'gorev.uzaktanAdres',
      'kosu.devam', 'kosu.hariciYap', 'onay.coz', 'eylem.yurut', 'eylem.reddet',
      'proje.durumDegistir', 'calistir.profiller',
      'calistir.baslat', 'calistir.durdur', 'calistir.yenidenBaslat', 'calistir.log',
      'ipucu.yanitla', 'calisan.hesapAta', 'hesap.ekle', 'hesap.yokla', 'hesap.kaldir',
      'hesap.liste', 'hesap.etiketDuzenle', 'hesap.baglantiTest',
      'ortam.yenile', 'rutin.calistir', 'rutin.atla',
      'intake.baslat', 'intake.yanitla', 'intake.onizle', 'intake.kaydet',
      'finans.yenile', 'envanter.senkron', 'repo.klonlaCalistir', 'yetenek.liste',
      'yetenek.yokla', 'simdi.durum', 'bildirim.yenidenDene',
      'config.yenidenYukle', 'config.kalkanOnayla',
      'proje.kurumAta', 'proje.coolifyAta', 'kurum.eslemeOnayla', 'vade.liste',
      'abonelik.kaydet', 'abonelik.sil', 'abonelik.odendi', 'abonelik.bagla',
      'hatirlatma.liste', 'hatirlatma.kaydet', 'hatirlatma.sil', 'hatirlatma.yanitla',
      'hatirlatma.dene', 'kisisel.ozet', 'kfinans.sor', 'not.ata', 'kanca.onayIste',
      'olay.aboneIptal',
    ];
    for (const method of metodlar) expect(MetodSemasi.parse(method)).toBe(method);
    expect(MetodSemasi.safeParse('proje.bilinmeyen').success).toBe(false);
    // Genel serbest `proje.ekle`/`proje.cikar` sözleşmede yoktur; yeni proje yalnız onaylı `proje.yeniOner`/`proje.yeniKarar` akışından geçer.
    for (const yok of ['proje.ekle', 'proje.cikar']) expect(MetodSemasi.safeParse(yok).success).toBe(false);
    for (const onayli of ['proje.yeniOner', 'proje.yeniKarar'] as const) {
      expect(MetodSemasi.parse(onayli)).toBe(onayli);
      expect(SONUC_SOZLESMELERI[onayli]).toMatchObject({ adIcermez: false, modGecisindeRet: true });
    }
  });

  it('uzaktan adres isteğini ve geçişte korunan sonucunu doğrular', () => {
    expect(GorevUzaktanAdresParamsSemasi.parse({ kosuId: 'k'.repeat(128) })).toEqual({ kosuId: 'k'.repeat(128) });
    for (const p of [{ kosuId: '' }, { kosuId: 'k'.repeat(129) }, { kosuId: 'k', ek: true }]) {
      expect(GorevUzaktanAdresParamsSemasi.safeParse(p).success).toBe(false);
    }
    expect(GorevUzaktanAdresSonucuSemasi.parse({ url: null })).toEqual({ url: null });
    expect(GorevUzaktanAdresSonucuSemasi.parse({ url: 'https://claude.ai/code/session_1' }).url).toBeTruthy();
    expect(GorevUzaktanAdresSonucuSemasi.safeParse({ url: null, ek: true }).success).toBe(false);
    expect(SONUC_SOZLESMELERI['gorev.uzaktanAdres']).toEqual({
      sema: GorevUzaktanAdresSonucuSemasi, adIcermez: true, modGecisindeRet: true,
    });
  });

  it('tarayıcı görüntüsü isteğinde yalnız 1–128 karakterlik görev kimliğini kabul eder', () => {
    expect(GorevTarayiciGoruntuParamsSemasi.parse({ gorevId: 'g'.repeat(128) })).toEqual({ gorevId: 'g'.repeat(128) });
    for (const params of [{ gorevId: '' }, { gorevId: 'g'.repeat(129) }, { gorevId: 'g', ek: true }]) {
      expect(GorevTarayiciGoruntuParamsSemasi.safeParse(params).success).toBe(false);
    }
  });

  it('tarayıcı görüntüsü sonucu boş olabilir ve kayıt modu geçişinde engellenir', () => {
    expect(SONUC_SOZLESMELERI['gorev.tarayiciGoruntu']).toEqual({
      sema: GorevTarayiciGoruntuSonucuSemasi, adIcermez: true, modGecisindeRet: true,
    });
    expect(GorevTarayiciGoruntuSonucuSemasi.parse({ goruntu: null })).toEqual({ goruntu: null });
    expect(GorevTarayiciGoruntuSonucuSemasi.safeParse({ goruntu: null, ek: true }).success).toBe(false);
  });

  it('tarayıcı görüntüsünde MIME ve base64 sınırını doğrular', () => {
    const goruntu = { runId: 'k1', mime: 'image/png', b64: 'AAAA', ts: 123 };
    for (const mime of ['image/png', 'image/jpeg', 'image/webp']) {
      expect(GorevTarayiciGoruntuSonucuSemasi.parse({ goruntu: { ...goruntu, mime } }))
        .toEqual({ goruntu: { ...goruntu, mime } });
    }
    const sinir = Buffer.alloc(TARAYICI_GORUNTU_BAYT).toString('base64');
    const asim = Buffer.alloc(TARAYICI_GORUNTU_BAYT + 3).toString('base64');
    expect(GorevTarayiciGoruntuSonucuSemasi.safeParse({ goruntu: { ...goruntu, b64: sinir } }).success).toBe(true);
    for (const gecersiz of [
      { ...goruntu, mime: 'image/gif' }, { ...goruntu, b64: '!' }, { ...goruntu, b64: asim },
      { ...goruntu, ek: true },
    ]) {
      expect(GorevTarayiciGoruntuSonucuSemasi.safeParse({ goruntu: gecersiz }).success).toBe(false);
    }
  });

  it('istek zarfının zorunlu alanlarını ve sürümünü doğrular', () => {
    expect(IstekSemasi.parse(istegin)).toEqual(istegin);
    expect(IstekSemasi.safeParse({ ...istegin, params: null }).success).toBe(true);
    expect(IstekSemasi.safeParse({ v: 1, id: 'a', method: 'ofis.durum' }).success).toBe(false);
    expect(IstekSemasi.safeParse({ ...istegin, v: 2 }).success).toBe(false);
    expect(IstekSemasi.safeParse({ ...istegin, id: '' }).success).toBe(false);
    expect(IstekSemasi.safeParse({ ...istegin, id: 'a'.repeat(201) }).success).toBe(false);
    expect(IstekSemasi.safeParse({ ...istegin, method: 'ofis.bilinmeyen' }).success).toBe(false);
    expect(IstekSemasi.safeParse({ ...istegin, yol: '/ornek' }).success).toBe(false);
  });

  it('başarı ve hata yanıtlarını ok alanıyla ayırır', () => {
    const basari: Yanit = { id: 'a', ok: true, result: null, modRev: 4 };
    const hata: Yanit = { id: null, ok: false, hata: { kod: 'asiri_buyuk', mesaj: 'İstek çok büyük' }, modRev: 0 };
    expect(YanitSemasi.parse(basari)).toEqual(basari);
    expect(YanitSemasi.parse(hata)).toEqual(hata);
    expect(YanitSemasi.parse({ ...hata, id: 'a' })).toEqual({ ...hata, id: 'a' });
    // Boş kimlik yerine null; modRev her yanıtta zorunlu.
    expect(YanitSemasi.safeParse({ ...hata, id: '' }).success).toBe(false);
    expect(YanitSemasi.safeParse({ ...hata, id: '-' }).success).toBe(true);
    expect(YanitSemasi.safeParse({ id: 'a', ok: true, result: null }).success).toBe(false);
    expect(YanitSemasi.safeParse({ id: null, ok: true, result: null, modRev: 0 }).success).toBe(false);
    expect(YanitSemasi.safeParse({ id: 'a', ok: true }).success).toBe(false);
    expect(YanitSemasi.safeParse({ ...hata, result: null }).success).toBe(false);
    expect(YanitSemasi.safeParse({ ...basari, modRev: -1 }).success).toBe(false);
    expect(YanitSemasi.safeParse({ id: 'a', ok: false, hata: { kod: 0 }, modRev: 0 }).success).toBe(false);
  });

  it('olay.abone parametrelerini doğrular', () => {
    expect(OlayAboneParamsSemasi.parse({ afterEventId: 0 })).toEqual({ afterEventId: 0 });
    expect(OlayAboneParamsSemasi.safeParse({ afterEventId: -1 }).success).toBe(false);
    expect(OlayAboneParamsSemasi.safeParse({ afterEventId: 1.5 }).success).toBe(false);
    expect(OlayAboneParamsSemasi.safeParse({}).success).toBe(false);
  });

  it('ortak IPC hata kodlarını doğrular', () => {
    const kodlar: HataKodu[] = [
      'yetkisiz', 'bilinmeyen_metod', 'gecersiz_istek', 'asiri_buyuk',
      'ic_hata', 'surum_uyusmazligi',
    ];
    for (const kod of kodlar) expect(HataKoduSemasi.parse(kod)).toBe(kod);
    expect(HataKoduSemasi.safeParse('ozel_kod').success).toBe(false);
  });

  it('el sıkışma sürümünü, token biçimini ve rolü doğrular', () => {
    const ortak = { protocolVersion: PROTOKOL_SURUMU, token: '0a'.repeat(32) };
    for (const rol of ['ui', 'kanca']) {
      expect(ElSikismaSemasi.parse({ ...ortak, rol })).toEqual({ ...ortak, rol });
    }
    expect(ElSikismaSemasi.safeParse({ ...ortak, protocolVersion: 2, rol: 'ui' }).success).toBe(true);
    expect(ElSikismaSemasi.safeParse({ ...ortak, protocolVersion: 0, rol: 'ui' }).success).toBe(false);
    expect(ElSikismaSemasi.safeParse({ ...ortak, token: 'ornek', rol: 'ui' }).success).toBe(false);
    expect(ElSikismaSemasi.safeParse({ ...ortak, rol: 'host' }).success).toBe(false);
    expect(ElSikismaSemasi.safeParse(ortak).success).toBe(false);
  });

  it('el sıkışma yanıtında host sürümünü taşır ve token alanını reddeder', () => {
    const ortak = { protocolVersion: PROTOKOL_SURUMU, hostVersion: '0.0.0' };
    const hata = { kod: 'surum_uyusmazligi', mesaj: 'Protokol sürümü uyuşmuyor' };
    expect(ElSikismaYanitiSemasi.parse({ ...ortak, ok: true })).toEqual({ ...ortak, ok: true });
    expect(ElSikismaYanitiSemasi.parse({ ...ortak, ok: false, hata })).toEqual({ ...ortak, ok: false, hata });
    expect(ElSikismaYanitiSemasi.safeParse({ ...ortak, ok: true, token: '0a'.repeat(32) }).success).toBe(false);
    expect(ElSikismaYanitiSemasi.safeParse({ ok: true, protocolVersion: 1 }).success).toBe(false);
  });

  it('olay.aboneIptal parametresini doğrular', () => {
    expect(OlayAboneIptalParamsSemasi.parse({ abonelikId: 'a1' })).toEqual({ abonelikId: 'a1' });
    expect(OlayAboneIptalParamsSemasi.safeParse({ abonelikId: '' }).success).toBe(false);
    expect(OlayAboneIptalParamsSemasi.safeParse({ abonelikId: 'a', ek: 1 }).success).toBe(false);
  });

  // Bulgu rpc.ts:91 — başarılı sonuç `z.unknown()` değil, metot sözleşmesiyle doğrulanır.
  it('çekirdek metotların sonuç sözleşmesi sınıfsız serbest alanı reddeder', () => {
    const durum = SONUC_SOZLESMELERI['ofis.durum'];
    expect(durum).toBeDefined();
    const gecerli = { hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 0, kayitModu: false };
    expect(durum?.sema.safeParse(gecerli).success).toBe(true);
    expect(durum?.sema.safeParse({ ...gecerli, ilac: 'kanarya-ilac' }).success).toBe(false);
    for (const metod of ['olay.abone', 'olay.aboneIptal', 'kanca.onayIste'] as const) {
      const s = SONUC_SOZLESMELERI[metod];
      expect(s, metod).toBeDefined();
      expect(s?.sema.safeParse({ ad: 'serbest metin' }).success, metod).toBe(false);
    }
    // Kayıt modu K1: açma metodu kaldırıldı.
    expect(MetodSemasi.safeParse('kayitModu.ayarla').success).toBe(false);
    expect(SONUC_SOZLESMELERI['kayitModu.ayarla' as Metod]).toBeUndefined();
  });
});

describe('kişisel metot sözleşmeleri (3. tur, bulgu sunucu.ts:155)', () => {
  it('kişisel metotlar MetodSemasi içinde; tanımlı sözleşmeleri ad içerebilir sayılır', async () => {
    const { KISISEL_METOTLAR, KayitModuSonucuSemasi } = await import('../src/rpc.js');
    expect(KISISEL_METOTLAR.size).toBeGreaterThan(0);
    for (const m of KISISEL_METOTLAR) {
      expect(MetodSemasi.safeParse(m).success, m).toBe(true);
      const s = SONUC_SOZLESMELERI[m];
      if (s !== undefined) expect(s.adIcermez, m).toBe(false);
    }
    expect(SONUC_SOZLESMELERI['vade.liste']?.adIcermez).toBe(false);
    expect(SONUC_SOZLESMELERI['intake.baslat']?.adIcermez).toBe(false);
    expect(KayitModuSonucuSemasi.parse({ acik: true, modRev: 2, macKapatilamayan: 1 })).toMatchObject({ macKapatilamayan: 1 });
  });
});

describe('Dalga 5: ek iş fiyatı sözleşmesi', () => {
  it('fiyat ve ek iş yöntemleri metot listesinde', () => {
    for (const m of [...FIYAT_METOTLARI, ...EK_IS_METOTLARI]) expect(MetodSemasi.parse(m)).toBe(m);
  });

  it('Onay kutusu üç yeni kartı ve girdiyi tanır; eski sayı yükleri varsayılanla okunur', () => {
    expect(OneriTuruSemasi.options).toEqual(expect.arrayContaining(['ek_is_fiyati', 'katalog_guncelleme', 'teklif_taksidi']));
    expect(OneriVerisiSemasi.parse({ tur: 'teklif_taksidi', eylem: 'showcase_taksit', teklifId: '11111111-1111-4111-8111-111111111111', toplamKurus: 1, paraBirimi: 'TRY' }))
      .toMatchObject({ tur: 'teklif_taksidi' });
    expect(OneriGirdisiSemasi.parse({ eylem: 'katalog_onayi' })).toEqual({ eylem: 'katalog_onayi' });
    expect(OneriGirdisiSemasi.safeParse({ eylem: 'showcase_taksit', taksitler: [] }).success).toBe(false);
    const sayilar = { kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 0, yillik_ucret_ihlali: 0, yenileme_taslagi: 0, fiyat: 0, tahsilat: 0 };
    expect(OneriListeSonucuSemasi.parse({ gizli: false, kartlar: [], acikSayilari: sayilar }).acikSayilari)
      .toMatchObject({ ek_is_fiyati: 0, katalog_guncelleme: 0, teklif_taksidi: 0 });
    expect(OneriGuncellendiOlaySemasi.parse({ type: 'oneri.guncellendi', ts: 1, acikAdedi: 0, kesifFarkiAdedi: 0, sahiplikAdedi: 0,
      bagAdedi: 0 }).fiyatAdedi).toBe(0);
  });

  it('ek iş kartı açma girdisi modelden fiyat alanı kabul etmez', () => {
    const kalem = { kalem: 'yeni_sayfa', adet: 1, karmasiklik: 'orta' };
    const p = { musteriId: '11111111-1111-4111-8111-111111111111', ustTeklifId: null, kaynak: 'model', kalemler: [kalem], acil: false };
    expect(EkIsKartAcParamsSemasi.safeParse(p).success).toBe(true);
    expect(EkIsKartAcParamsSemasi.safeParse({ ...p, kalemler: [{ ...kalem, saat: 4 }] }).success).toBe(false);
    expect(EkIsKapsamSonucuSemasi.safeParse({ tur: 'form', neden: 'sizinti' }).success).toBe(true);
  });
});

describe('Google Tasks yazım sözleşmesi', () => {
  const kaynakId = '11111111-1111-4111-8111-111111111111';
  it('üç yöntem listede; sonuçlar yalnız kimlik ve kişisel değil', async () => {
    const t = await import('../src/takvim.js');
    const { KISISEL_METOTLAR } = await import('../src/rpc.js');
    for (const m of ['takvim.gorevEkle', 'takvim.gorevGuncelle', 'takvim.gorevSil'] as const) {
      expect(MetodSemasi.safeParse(m).success).toBe(true);
      expect(SONUC_SOZLESMELERI[m]?.adIcermez).toBe(true);
      expect(KISISEL_METOTLAR.has(m)).toBe(false);
    }
    expect(t.TakvimGorevYazimSonucuSemasi.safeParse({ kaynakId, gorevId: 'g', baslik: 'x' }).success).toBe(false);
    expect(t.TakvimGorevSilSonucuSemasi.parse({ kaynakId, gorevId: 'g', silindi: false })).toEqual({ kaynakId, gorevId: 'g', silindi: false });
  });
  it('params: başlık 1..1024, not ≤2000, güncellemede en az bir alan, null temizler', async () => {
    const t = await import('../src/takvim.js');
    expect(t.TakvimGorevEkleParamsSemasi.safeParse({ kaynakId, baslik: 'a', not: 'n', vadeGun: '2026-11-25' }).success).toBe(true);
    expect(t.TakvimGorevEkleParamsSemasi.safeParse({ kaynakId, baslik: 'a'.repeat(1025) }).success).toBe(false);
    expect(t.TakvimGorevEkleParamsSemasi.safeParse({ kaynakId, baslik: 'a', not: 'n'.repeat(2001) }).success).toBe(false);
    expect(t.TakvimGorevEkleParamsSemasi.safeParse({ kaynakId, baslik: 'a', not: 'n'.repeat(2000) }).success).toBe(true);
    expect(t.TakvimGorevGuncelleParamsSemasi.safeParse({ kaynakId, gorevId: 'g' }).success).toBe(false);
    expect(t.TakvimGorevGuncelleParamsSemasi.safeParse({ kaynakId, gorevId: 'g', not: null, vadeGun: null }).success).toBe(true);
    expect(t.TakvimGorevSilParamsSemasi.safeParse({ kaynakId, gorevId: '' }).success).toBe(false);
    expect(t.GOOGLE_KAPSAMLARI).toEqual([
      'https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/tasks',
    ]);
  });
});

describe('Dalga 5b: fiyat modeli, site kartı, fatura varsayılanı', () => {
  const kalibrasyon = {
    paraBirimi: 'TRY', bazYil: 2026, saatlikKurus: 1, asgariEkIsKurus: null, yuvarlamaKurus: 1, yuvarlamaYonu: 'yukari',
    aciliyetBp: null, yilCarpanlari: {}, bakimKapsami: [], cevaplar: {},
    siteBantlari: { backendsiz: { altKurus: 1, ustKurus: 2 }, backendli: { altKurus: 3, ustKurus: 4 } },
    bakimTarifesi: null, kdvOraniBp: null,
  };

  it('yeni yöntemler metot listesinde; taksit kartı kapalı, senaryo isteğe bağlı', () => {
    for (const m of [...SITE_ISI_METOTLARI, ...MUSTERI_YEREL_METOTLARI, ...FATURA_METOTLARI]) expect(MetodSemasi.parse(m)).toBe(m);
    expect(MUSTERI_EKSIK_METOTLARI).toEqual(['musteri.eksikler', 'musteri.eksikKartAc']);
    for (const m of MUSTERI_EKSIK_METOTLARI) expect(MetodSemasi.parse(m)).toBe(m);
    expect(TAKSIT_KARTI_ACIK).toBe(false);
    expect(FIYAT_ASGARI_CEVAP).toBe(0);
    expect(KalibrasyonGirdisiSemasi.safeParse(kalibrasyon).success).toBe(true);
    const ters = { ...kalibrasyon, siteBantlari: { ...kalibrasyon.siteBantlari, backendsiz: { altKurus: 2, ustKurus: 2 } } };
    expect(KalibrasyonGirdisiSemasi.safeParse(ters).success).toBe(false);
    expect(BakimFiyatKaynagiSemasi.options).toContain('tarife');
  });

  it('yeni kartlar ve girdiler tanınır; eski sayı yükleri varsayılanla okunur', () => {
    expect(OneriTuruSemasi.options).toEqual(expect.arrayContaining(['site_fiyati', 'fatura_toplu_muaf', 'kayit_duzeltme']));
    expect(OneriGirdisiSemasi.safeParse({ eylem: 'site_fiyat_onayi', tutar: 1, faturali: false }).success).toBe(true);
    expect(OneriGirdisiSemasi.safeParse({ eylem: 'site_fiyat_onayi', faturali: false }).success).toBe(false);
    expect(OneriGirdisiSemasi.safeParse({ eylem: 'showcase_fatura_toplu_gerekmez', gerekce: 'ab' }).success).toBe(false);
    expect(OneriGirdisiSemasi.safeParse({ eylem: 'showcase_bakim_duzelt', paraBirimi: 'USD' }).success).toBe(true);
    const sayilar = { kesif_farki: 0, sahiplik_onerisi: 0, bag_onerisi: 0, yillik_ucret_ihlali: 0, yenileme_taslagi: 0, fiyat: 0, tahsilat: 0 };
    expect(OneriListeSonucuSemasi.parse({ gizli: false, kartlar: [], acikSayilari: sayilar }).acikSayilari)
      .toMatchObject({ site_fiyati: 0, fatura_toplu_muaf: 0, kayit_duzeltme: 0 });
    expect(FaturaKuyrukSonucuSemasi.parse({ gizli: false, hazir: false, kesitAt: null, cekildiAt: null, ozet: [], satirlar: [] }).varsayilan)
      .toBeUndefined();
  });

  it('site kartı ve yerel bilgi girdileri fiyat ya da serbest alan kabul etmez', () => {
    const p = { musteriId: null, etiket: 'Site', backend: 'yok', kaynak: 'form', kalemler: [] };
    expect(SiteIsiKartAcParamsSemasi.safeParse(p).success).toBe(true);
    expect(SiteIsiKartAcParamsSemasi.safeParse({ ...p, tutar: 1 }).success).toBe(false);
    expect(SiteIsiKartAcParamsSemasi.safeParse({ ...p, backend: 'bilinmiyor' }).success).toBe(false);
    const m = '11111111-1111-4111-8111-111111111111';
    expect(MusteriYerelKaydetParamsSemasi.safeParse({ musteriId: m, backend: 'var' }).success).toBe(true);
    expect(MusteriYerelKaydetParamsSemasi.safeParse({ musteriId: m, hizmetId: m, odeyecek: null }).success).toBe(true);
    expect(MusteriYerelKaydetParamsSemasi.safeParse({ musteriId: m, hizmetId: m, odeyecek: ' ' }).success).toBe(false);
  });
});

describe('kaynak.durum ve kaynak koruması sözleşmesi', () => {
  it('kaynak.durum metot listesinde ve kayıt modunda açık (kişisel değil)', async () => {
    const { KISISEL_METOTLAR } = await import('../src/rpc.js');
    expect(KAYNAK_METOTLARI).toEqual(['kaynak.durum']);
    expect(MetodSemasi.parse('kaynak.durum')).toBe('kaynak.durum');
    expect(SONUC_SOZLESMELERI['kaynak.durum']).toEqual({ sema: KaynakDurumSonucuSemasi, adIcermez: true });
    expect(KISISEL_METOTLAR.has('kaynak.durum')).toBe(false);
    expect(KaynakDurumParamsSemasi.parse({})).toEqual({});
    expect(KaynakDurumParamsSemasi.safeParse({ ek: 1 }).success).toBe(false);
  });

  it('kaynak.durum sonucunu ve hata kodlarını doğrular', () => {
    expect(KAYNAK_HATA_KODLARI).toEqual({ diskDolu: 'disk_dolu', bellekKritik: 'bellek_kritik' });
    expect(GOREV_HATA_KODLARI.diskDolu).toBe('disk_dolu');
    const gecerli = {
      bellek: { kademe: 'uyari', basincDuzeyi: 2, takasKullanilanBayt: 2_000_000, takasToplamBayt: 3_000_000 },
      disk: { kademe: 'kritik', bosBayt: 4_000_000_000 },
      host: { rssBayt: 120_000_000 },
      terminal: { canli: 1, kabuk: 2, duraklamaSayisi: 3, duraklamaToplamMs: 450 },
      olculdu: '2026-12-10T15:00:00.000Z',
      gunluk: [{ zaman: '2026-12-10T15:00:00.000Z', tur: 'disk_kademe', ayrinti: 'normal -> kritik' }],
    };
    expect(KaynakDurumSonucuSemasi.parse(gecerli)).toEqual(gecerli);
    expect(KaynakDurumSonucuSemasi.safeParse({
      ...gecerli,
      bellek: { kademe: 'normal', basincDuzeyi: null, takasKullanilanBayt: null, takasToplamBayt: null },
      disk: { kademe: 'normal', bosBayt: null },
      gunluk: [],
    }).success).toBe(true);
    expect(KaynakDurumSonucuSemasi.safeParse({ ...gecerli, ekstra: true }).success).toBe(false);
    expect(KaynakDurumSonucuSemasi.safeParse({ ...gecerli, olculdu: 'degil' }).success).toBe(false);
  });

  it('terminal açılış şemaları yalnız isteğe bağlı kaynakOnayi: true kabul eder', () => {
    const hedef = { tur: 'proje' as const, projeId: 'p1', ad: 'P1' };
    expect(TerminalBaslatParamsSemasi.safeParse({ hedef, hesapId: 'h1', kaynakOnayi: true }).success).toBe(true);
    expect(TerminalBaslatParamsSemasi.safeParse({ hedef, hesapId: 'h1', kaynakOnayi: false }).success).toBe(false);
    expect(TerminalIsVerParamsSemasi.safeParse({ soru: 'merhaba', kaynakOnayi: true }).success).toBe(true);
    expect(TerminalIsVerParamsSemasi.safeParse({ soru: 'merhaba', kaynakOnayi: false }).success).toBe(false);
    expect(TerminalKabukBaslatParamsSemasi.safeParse({ hedef, kaynakOnayi: true }).success).toBe(true);
    expect(TerminalKabukBaslatParamsSemasi.safeParse({ hedef, kaynakOnayi: false }).success).toBe(false);
  });
});
