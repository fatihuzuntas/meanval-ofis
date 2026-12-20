// @vitest-environment jsdom
// Dalga 8 W8c regresyon testleri: yapılandırma onay kartı, run.attribution_hit kırmızı işareti,
// Google sistem tarayıcısı akışı, calisan.liste seçicileri, d7 renderer bulguları.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { KotaCubugu } from '../../src/renderer/ortak/KotaCubugu.js';
import { YapilandirmaOnayi } from '../../src/renderer/ortak/YapilandirmaOnayi.js';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { Kisisel } from '../../src/renderer/sekmeler/Kisisel.js';
import { Ortamlar } from '../../src/renderer/sekmeler/Ortamlar.js';
import { Teslim } from '../../src/renderer/sekmeler/Teslim.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';
import { sekmeyeGit } from './sekmeGit.js';

// İlaç askıda (ILAC_ACIK=false); bu dosya ilaç arayüzünü dener.
vi.mock('../../src/renderer/ozellikler.js', async (orijinal) => ({ ...(await orijinal<typeof import('../../src/renderer/ozellikler.js')>()), ilacAcik: () => true }));

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const OZET = Array(4).fill('a'.repeat(16)).join('-');
const BILL_ID = '11111111-1111-4111-8111-111111111111';
const toplam = () => ({
  TRY: { toplamKurus: 0, adet: 0 }, USD: { toplamKurus: 0, adet: 0 }, EUR: { toplamKurus: 0, adet: 0 }, eksikTutarAdedi: 0,
});
const vadeBos = (kalemler: unknown[] = []) => ({
  isGunu: '2026-11-22', durum: 'guncel', eskiVeriEtiketi: null, kalemler,
  toplamlar: { tahsil: toplam(), yenile: toplam(), ode: toplam() }, ipuclari: [],
});

describe('Yapılandırma onay kartı (W8c #2, d7 yapilandirma.ts:103)', () => {
  const bekleyen = () => ({
    durum: 'onay_bekliyor',
    ozet: null,
    bekleyenOzet: OZET,
    degisiklikler: [
      { yol: 'crm.url', kategori: 'ag', aciklama: 'CRM hedef adresi eklendi', hedef: 'https://crm.ornek.com' },
      { yol: 'telegram.etkin', kategori: 'bildirim', aciklama: 'Telegram etkinleştirildi', hedef: null },
    ],
  });

  it('bekleyen değişiklikleri gösterir; kabul ve ret config.kalkanOnayla ile özet gönderir', async () => {
    const kopru = sahteKopru({
      'config.yenidenYukle': bekleyen,
      'config.kalkanOnayla': () => ({ uygulandi: true }),
    });
    ofisIle(createElement(YapilandirmaOnayi, { bagli: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Yapılandırma onayı' });
    expect(kart.querySelector('details')?.open).toBe(true);
    expect(kart.textContent).toContain('crm.url');
    expect(kart.textContent).toContain('https://crm.ornek.com');
    expect(kart.textContent).toContain('telegram.etkin');
    fireEvent.click(within(kart).getByRole('button', { name: 'Değişiklikleri onayla' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'config.kalkanOnayla')?.params).toEqual({
      ozet: OZET, karar: 'kabul',
    }));
    expect(await screen.findByText('Yapılandırma değişiklikleri onaylandı.')).toBeTruthy();

    cleanup();
    const kopru2 = sahteKopru({
      'config.yenidenYukle': bekleyen,
      'config.kalkanOnayla': () => ({ uygulandi: true }),
    });
    ofisIle(createElement(YapilandirmaOnayi, { bagli: true }), { kopru: kopru2 });
    const kart2 = await screen.findByRole('region', { name: 'Yapılandırma onayı' });
    fireEvent.click(within(kart2).getByRole('button', { name: 'Reddet' }));
    await waitFor(() => expect(kopru2.cagrilar.find((c) => c.method === 'config.kalkanOnayla')?.params).toEqual({
      ozet: OZET, karar: 'ret',
    }));
    expect(await screen.findByText('Bekleyen yapılandırma değişiklikleri reddedildi.')).toBeTruthy();
  });

  it('host kategori anahtarları Türkçe etikete çevrilir, ham enum görünmez', async () => {
    const kategoriler = ['sir_hedefi', 'kanal_degisikligi', 'kisisel_modul', 'gizlilik_gevsetme', 'kalkan_gevsetme',
      'yetki_genisletme', 'kurum_siniri', 'genel', 'bilinmeyen_tur'];
    const kopru = sahteKopru({
      'config.yenidenYukle': () => ({
        ...bekleyen(),
        degisiklikler: kategoriler.map((kategori, i) => ({ yol: `alan.${i}`, kategori, aciklama: 'Açıklama', hedef: null })),
      }),
    });
    ofisIle(createElement(YapilandirmaOnayi, { bagli: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Yapılandırma onayı' });
    for (const k of kategoriler) expect(kart.textContent).not.toContain(k);
    expect(kart.textContent).toContain('Yetki genişletme');
    expect(kart.textContent).toContain('Sır hedefi');
  });

  it('kayıt modunda hedef gizlenir ve onayla düğmesi kapalıdır', async () => {
    const kopru = sahteKopru({ 'config.yenidenYukle': bekleyen });
    ofisIle(createElement(YapilandirmaOnayi, { bagli: true }), { kopru, kayitModu: true });
    const kart = await screen.findByRole('region', { name: 'Yapılandırma onayı' });
    expect(kart.textContent).not.toContain('https://crm.ornek.com');
    expect((within(kart).getByRole('button', { name: 'Değişiklikleri onayla' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Görev kartı: run.attribution_hit kırmızı işareti (W8c #3)', () => {
  it('run.attribution_hit olayı geldiğinde görev kartında kırmızı işaret görünür', async () => {
    const kopru = sahteKopru();
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru });
    act(() => {
      olaylar.ekle(olay('gorev.basladi', { gorevId: 'g-atif', runId: 'r-atif', calisanId: 'editor', durum: 'suruyor' }));
      olaylar.ekle(olay('run.attribution_hit', { runId: 'r-atif', commitSayisi: 2 }));
      olaylar.ekle(olay('gorev.bitti', { gorevId: 'g-atif', runId: 'r-atif', calisanId: 'editor', durum: 'bitti' }));
    });
    const rozet = await screen.findByText('AI atfı tespit edildi (2 commit)');
    expect(rozet.className).toContain('kirmizi');
  });
});

describe('Google bağlantısı sistem tarayıcısı (W8c #4)', () => {
  it('google.baglan URL’sini window.ofis.googleGirisAc ile açar', async () => {
    const gUrl = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test';
    const kopru = sahteKopru({
      'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
      'vade.liste': () => vadeBos(),
      'takvim.liste': () => ({
        kaynaklar: [], olaylar: [], gorevler: [], eski: false, sonYenileme: null,
        mac: { takvim: 'tamam', animsatici: 'tamam' },
        google: { istemci: 'hazir', akis: 'yok', baglantilar: [] },
      }),
      'google.baglan': () => ({ url: gUrl, sonaErme: Date.now() + 120_000 }),
    });
    Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    fireEvent.click(await screen.findByRole('tab', { name: 'Takvim' }));
    fireEvent.click(await screen.findByRole('button', { name: "Google'a bağlan" }));
    await waitFor(() => expect(kopru.acilanUrller).toEqual([gUrl]));
    expect(await screen.findByText(/Sistem tarayıcısı açıldı/)).toBeTruthy();
  });

  it('yeniden bağlanırken seçilen Google bağlantısının kimliğini gönderir', async () => {
    const ilk = '2ad080e1-edd1-4df9-aedc-a30494e73ff1';
    const ikinci = '2ad080e1-edd1-4df9-aedc-a30494e73ff2';
    const gUrl = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test';
    const kopru = sahteKopru({
      'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
      'vade.liste': () => vadeBos(),
      'takvim.liste': () => ({
        kaynaklar: [], olaylar: [], gorevler: [], eski: false, sonYenileme: null,
        mac: null, google: { istemci: 'hazir', akis: 'yok', baglantilar: [
          { id: ilk, durum: 'yeniden_baglan', yazma: true }, { id: ikinci, durum: 'yeniden_baglan', yazma: true },
        ] },
      }),
      'google.baglan': () => ({ url: gUrl, sonaErme: Date.now() + 120_000 }),
    });
    Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    fireEvent.click(await screen.findByRole('tab', { name: 'Takvim' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Bağlantı 2: Yeniden bağlan' }));
    await waitFor(() => expect(kopru.acilanUrller).toEqual([gUrl]));
    expect(kopru.cagrilar.find(c => c.method === 'google.baglan')?.params).toEqual({ baglantiId: ikinci });
  });

  it('yazma izni olmayan bağlı bağlantıda "Yazma izni ver" aynı bağlantı kimliğiyle yeniden bağlar', async () => {
    const id = '2ad080e1-edd1-4df9-aedc-a30494e73ff3';
    const gUrl = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=test';
    const kopru = sahteKopru({
      'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
      'vade.liste': () => vadeBos(),
      'takvim.liste': () => ({
        kaynaklar: [], olaylar: [], gorevler: [], eski: false, sonYenileme: null,
        mac: null, google: { istemci: 'hazir', akis: 'yok', baglantilar: [{ id, durum: 'bagli', yazma: false }] },
      }),
      'google.baglan': () => ({ url: gUrl, sonaErme: Date.now() + 120_000 }),
    });
    Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    fireEvent.click(await screen.findByRole('tab', { name: 'Takvim' }));
    expect(screen.queryByRole('button', { name: 'Bağlantı 1: Yeniden bağlan' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Bağlantı 1: Yazma izni ver' }));
    await waitFor(() => expect(kopru.acilanUrller).toEqual([gUrl]));
    expect(kopru.cagrilar.find(c => c.method === 'google.baglan')?.params).toEqual({ baglantiId: id });
  });
});

describe('calisan.liste seçicisi: NotAtaKarti; KisiselFinans sağlayıcı seçmez (W8c #5, öneri 2)', () => {
  const kadro = () => ({
    calisanlar: [
      { id: 'genel-mudur', takmaAd: 'Genel Müdür', saglayici: 'claude', hesapId: 'cl-1', tur: 'yonetim' },
      { id: 'yazilimci', takmaAd: 'Yazılımcı', saglayici: 'codex', hesapId: 'cx-1', tur: 'rol' },
    ],
    hesaplar: [
      { id: 'cl-1', takmaAd: 'Ana Claude', saglayici: 'claude' },
      { id: 'cx-1', takmaAd: 'Ana Codex', saglayici: 'codex' },
    ],
  });

  it('not.ata çalışan seçicisi calisan.liste ile dolar; Finans sekmesinde Claude hesap seçicisi yok', async () => {
    const kopru = sahteKopru({
      'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
      'vade.liste': () => vadeBos(),
      'calisan.liste': kadro,
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'not.liste': () => ({
        ogeler: [{
          id: BILL_ID, kaynak: 'yerel', tur: 'yapilacak', sinif: 'ozel', durum: 'acik', revizyon: 1,
          vade: null, vadeSaati: null, atandi: false, atanabilir: true,
          baslik: { sinif: 'ozel', deger: 'Görev notu' }, govde: { sinif: 'ozel', deger: '' },
        }],
      }),
      'kfinans.liste': () => ({ sinif: 'finans', deger: [] }),
      'kfinans.toplam': () => ({ sinif: 'finans', deger: [] }),
      'kfinans.rapor': () => ({ sinif: 'finans', deger: { ay: '2026-11', oncekiAy: '2026-10', satirSayisi: 0, paraBirimleri: [] } }),
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    fireEvent.click(await screen.findByRole('tab', { name: 'Notlar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Çalışana ata' }));
    const calisanSec = await screen.findByRole('combobox', { name: 'Çalışan kimliği:' });
    expect([...calisanSec.querySelectorAll('option')].map((o) => o.value)).toEqual(['', 'yazilimci']);

    sekmeyeGit('Finans');
    expect(await screen.findByRole('region', { name: 'Yerel rapor' })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Claude hesap kimliği:' })).toBeNull();
  });
});

describe('d7 renderer bulguları (Ortamlar, PolitikaKarti, Composer, Kisisel, KotaCubugu, Gorevler)', () => {
  it('Ortamlar: kayıt modunda eşleşmemiş Coolify uygulama adı ve uuid ekranda görünmez (d7 Ortamlar.tsx:76)', async () => {
    const kopru = sahteKopru({
      'ortam.yenile': () => ({
        observedAt: 1,
        coolify: [{
          observedAt: 1, source: 'coolify', stale: false, confidence: 'verified',
          panelId: 'Panel 1', kurumId: 'Kurum 1', durum: 'incelendi', surum: '4',
          uygulamalar: [{
            uuid: 'gizli-uuid-99', ad: 'Müşteri Gizli Uygulama', durum: 'running', saglik: 'saglikli',
            fqdn: ['musteri.example.com'], deployIncelendi: true, sonDeploy: null,
          }],
        }],
        hijyen: { observedAt: 1, source: 'yerel_dosya', stale: false, confidence: 'verified', mcp: [], uyarilar: [] },
      }),
    });
    const { container } = ofisIle(createElement(Ortamlar, { aktif: true }), { kopru, kayitModu: true });
    expect(await screen.findByText('Uygulama 1')).toBeTruthy();
    expect(container.textContent).not.toContain('Müşteri Gizli Uygulama');
    expect(container.textContent).not.toContain('gizli-uuid-99');
    expect(container.textContent).not.toContain('musteri.example.com');
  });

  it('PolitikaKarti + IlacPlani: Mac kanalı bağımsız kabul kartı açar ve kabulden sonra deneme gönderir (d7 PolitikaKarti.tsx:21)', async () => {
    let macKabul: unknown = null;
    const kopru = sahteKopru({
      'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
      'vade.liste': () => vadeBos(),
      'bildirim.politikaKabul': (p) => {
        const g = p as { kanal: string; karar: string };
        if (g.kanal !== 'mac') throw new Error('yalnız mac');
        if (g.karar === 'kabul') macKabul = { revizyon: crypto.randomUUID(), kabulAni: 1_700_000_000_000 };
        return {
          kanal: 'mac', configHash: OZET, alici: 'Bu Mac (yerel bildirim)',
          olaylar: ['kisisel_hatirlatma'], ucuncuTaraf: false, kabul: macKabul,
        };
      },
      'hatirlatma.dene': () => ({
        denemeler: [{ sinif: 'saglik', kanal: 'mac', id: crypto.randomUUID() }],
        kanallar: [{ sinif: 'saglik', kanal: 'mac', dogrulandi: true }],
      }),
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Mac bildirim politikası' });
    expect(kart.textContent).toContain('Mac bildirimi yereldir');
    fireEvent.click(within(kart).getByRole('button', { name: 'Kabul ediyorum' }));
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'hatirlatma.dene')).toBe(true));
    expect(await screen.findByText(/Deneme bildirimi 1 kanala kuyruğa alındı/)).toBeTruthy();

    // Teslim sekmesinde de Mac kartı görünür.
    cleanup();
    ofisIle(createElement(Teslim), { kopru });
    expect(await screen.findByRole('region', { name: 'Mac bildirim politikası' })).toBeTruthy();
  });

  it('Composer boşta çalışanları calisan.liste ile listeler, simdi.durum çağırmaz ve planı Görevler ile paylaşır (d7 Composer.tsx:57, Gorevler.tsx:35)', async () => {
    const plan = {
      tur: 'gorev', gorevId: 'plan-composer-1', kaynak: 'router', durum: 'plan_bekliyor',
      ozet: 'Composer plan özeti', routerCagrisi: 1,
      adimlar: [{ idx: 0, calisanId: 'editor', projeId: 'site', saglayici: 'claude', yetenek: 'kod', kosuId: null, sira: null, durum: 'bekliyor' }],
    };
    const kopru = sahteKopru({
      'ofis.durum': () => ({ hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: false }),
      'kurum.eslemeKartlari': () => [],
      // Elle iş (GM/Claude) terminale gider; SDK planı Composer'da yalnız yetenek rotasıyla kurulur.
      'yetenek.liste': () => ({ satirlar: [{
        id: 'kod', ad: 'Kod', durum: 'hazir', rota: ['codex'], dogrudanUretimYok: false, gorevBaslatilabilir: true, gerekce: 'Hazır.', elleDevam: null,
        hucreler: [{ saglayici: 'codex', durum: 'hazir', kanit: 'denendi', tohumKanit: 'tahmin', gozlemZamani: 1_700_000_000_000, gerekce: 'Yoklandı.' }],
      }], mcp: [], sonYoklama: 1 }),
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'calisan.liste': () => ({
        calisanlar: [{ id: 'editor', takmaAd: 'Editör', saglayici: 'claude', hesapId: 'cl', tur: 'rol' }],
        hesaplar: [{ id: 'cl', takmaAd: 'Claude', saglayici: 'claude' }],
      }),
      'gm.planla': () => plan,
    });
    Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
    render(createElement(Uygulama));
    const opt = await screen.findByRole('option', { name: /editor/ });
    expect(opt).toBeTruthy();
    // Composer açılışta simdi.durum çağırmadı (KotaCubugu 1 kez çağırabilir, Composer'dan 0 ek çağrı).
    fireEvent.change(screen.getByLabelText('Kime'), { target: { value: 'yetenek:kod' } });
    fireEvent.change(screen.getByLabelText('Görev metni'), { target: { value: 'siteyi düzelt' } });
    fireEvent.click(screen.getByRole('button', { name: 'Görevi ver' }));
    await screen.findByText(/Plan hazır/);
    sekmeyeGit('Görevler');
    expect(await screen.findByText('Composer plan özeti')).toBeTruthy();
    expect(screen.getByText(/claude · site · kod/)).toBeTruthy();

    // Tek başına Composer hiç simdi.durum çağırmaz ve boşta çalışan durumunu ayrı rozette gösterir.
    cleanup();
    const yalin = sahteKopru({
      'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: 1 }),
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'calisan.liste': () => ({
        calisanlar: [{ id: 'bosta-1', takmaAd: 'Boşta Çalışan', saglayici: 'codex', hesapId: 'cx', tur: 'rol' }],
        hesaplar: [],
      }),
    });
    ofisIle(createElement(Composer, { istek: null }), { kopru: yalin });
    await screen.findByRole('option', { name: /bosta-1/ });
    expect(yalin.cagrilar.some((c) => c.method === 'simdi.durum')).toBe(false);
    fireEvent.change(screen.getByLabelText(/Kime/), { target: { value: 'calisan:bosta-1' } });
    expect(screen.getByText('Boşta')).toBeTruthy();
  });

  it('Kişisel vadeler: abonelik.kaydet, abonelik.odendi ve abonelik.bagla çağrıları çalışır (d7 Kisisel.tsx:117)', async () => {
    const kalem = {
      kaynak: 'bill', kaynakId: BILL_ID, kurum: 'kisisel', tur: 'ev', yon: 'ode',
      vade: '2026-11-30', kalanGun: 8, dilim: 'gun_8_30',
      tutar: { kurus: 50000, paraBirimi: 'TRY' }, etiket: 'İnternet', sinif: 'ozel',
    };
    const showcase = {
      kaynak: 'customer_service', kaynakId: 'srv-1', kurum: 'meanval', tur: 'sunucu', yon: 'yenile',
      vade: '2026-11-30', kalanGun: 8, dilim: 'gun_8_30', etiket: 'Sunucu A', sinif: 'is',
    };
    const kopru = sahteKopru({
      'hatirlatma.liste': () => ({ hatirlatmalar: [] }),
      'vade.liste': (p) => ((p as { kurum?: string }).kurum === 'meanval' ? vadeBos([showcase]) : vadeBos([kalem])),
      'abonelik.kaydet': () => ({ sinif: 'ozel', deger: { id: BILL_ID } }),
      'abonelik.odendi': () => ({ sinif: 'ozel', deger: { id: BILL_ID } }),
      'abonelik.bagla': () => ({ sinif: 'ozel', deger: { id: BILL_ID } }),
    });
    ofisIle(createElement(Kisisel, { aktif: true }), { kopru });

    // Ödendi
    fireEvent.click(await screen.findByRole('button', { name: 'Ödendi · İnternet' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'abonelik.odendi')?.params).toEqual({
      id: BILL_ID, vade: '2026-11-30',
    }));

    // Showcase bağı (ayni)
    fireEvent.click(screen.getByRole('button', { name: 'Showcase bağı · İnternet' }));
    const bagKart = await screen.findByRole('region', { name: 'Showcase bağı · İnternet' });
    const secici = await within(bagKart).findByRole('combobox', { name: 'Showcase kaydı:' });
    fireEvent.change(secici, { target: { value: 'srv-1' } });
    fireEvent.click(within(bagKart).getByRole('button', { name: 'Aynı (Showcase esas)' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'abonelik.bagla')?.params).toEqual({
      id: BILL_ID, kaynak: 'customer_service', kaynakId: 'srv-1', iliski: 'ayni', onay: 'onayli',
    }));

    // Yeni fatura kaydet
    const form = screen.getByRole('form', { name: 'Fatura / abonelik ekle' });
    fireEvent.change(within(form).getByLabelText('Etiket:'), { target: { value: 'Su faturası' } });
    fireEvent.change(within(form).getByLabelText('Vade:'), { target: { value: '2026-12-10' } });
    fireEvent.change(within(form).getByLabelText('Tutar:'), { target: { value: '250,50' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Fatura kaydet' }));
    await waitFor(() => expect(kopru.cagrilar.find((c) => c.method === 'abonelik.kaydet')?.params).toMatchObject({
      kurum: 'kisisel', etiket: 'Su faturası', vade: '2026-12-10', tutarKurus: 25050, paraBirimi: 'TRY',
    }));
  });

  it('KotaCubugu kayıt modunda boşluklu takma adlı Coolify panelleriyle simdi.durum yanıtını kabul eder (d7 KotaCubugu.tsx:39)', async () => {
    const kopru = sahteKopru({
      'simdi.durum': () => ({
        observedAt: 1, eventCursor: 1, employees: [], applications: [], sessions: [], bekleyenOnay: 0, kurumKullanimi: [],
        deployments: [{
          observedAt: 1, source: 'coolify', stale: false, confidence: 'verified',
          panelId: 'Panel 1', kurumId: 'Kurum A', durum: 'incelenmedi', surum: null, uygulamalar: [],
        }],
        quotas: [{
          observedAt: Date.now(), source: 'kosu', stale: false, confidence: 'verified',
          hesapId: 'cl', saglayici: 'claude', hesapEtiketi: null, saglik: 'hazir', limitBitis: null,
          pencereler: [{ ad: 'seven_day', kullanim: 0.55, sifirlanma: null, durum: 'allowed', observedAt: Date.now(), stale: false, confidence: 'verified' }],
        }],
      }),
    });
    ofisIle(createElement(KotaCubugu, { bagli: true }), { kopru, kayitModu: true });
    expect(await screen.findByText('7g %55')).toBeTruthy();
  });
});
