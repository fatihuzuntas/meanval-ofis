// @vitest-environment jsdom
// Tam modelsiz form: Claude çalışanı yokken (serbest metin saglayici_yok) her alan formdan girilir; hizmet satırları,
// alan adı, Coolify hedefi (yapılandırmadaki panelden), proje ve müşteriden beklenenler dahil. Önizleme ve kayda kadar.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  INTAKE_ALAN_ADLARI, INTAKE_ALAN_ETIKETLERI, INTAKE_SORU_METINLERI, IntakeAlanDegerSemalari, IntakeOnayHazirlaParamsSemasi,
  IntakeTaslagiSemasi, type IntakeAlanAdi,
} from '@ofis/contracts';
// Gerçek host önizlemesi (saf): kayda hazırlık, formdan gelen taslakla gerçekten geçebilmeli (astra 7).
import { kayitOnizle } from '../../../../packages/host/src/intake/onizleme.js';
import { IsKabul } from '../../src/renderer/sekmeler/IsKabul.js';
import { alanTuru, degerCoz } from '../../src/renderer/sekmeler/formCoz.js';
import { bosHizmetSatiri } from '../../src/renderer/sekmeler/formKarma.js';
import { kayitYaniti, ofisIle, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

describe('çok parçalı alanların çözümü', () => {
  it('her taslak alanının bir form girişi var', () => {
    for (const ad of INTAKE_ALAN_ADLARI) expect(alanTuru(ad), ad).not.toBe('yok');
  });

  it('hizmet satırları: boş satır atlanır, tutarsız satırda para birimi yok, bozuk giriş reddedilir', () => {
    const c = degerCoz('yenilenenHizmetler', [
      { tur: 'hosting', etiket: 'Barındırma', tutar: '1.500,00', paraBirimi: 'USD', bitis: '2027-01-31' },
      bosHizmetSatiri(),
      { tur: 'domain', etiket: 'Alan adı', tutar: '', paraBirimi: 'TRY', bitis: '2027-02-28' },
    ], 'TRY');
    expect(c).toEqual({ ok: true, deger: [
      { key: 'hizmet-1', type: 'hosting', label: 'Barındırma', provider: null, periodStart: null, periodEnd: '2027-01-31', tutarKurus: 150_000, paraBirimi: 'USD' },
      { key: 'hizmet-2', type: 'domain', label: 'Alan adı', provider: null, periodStart: null, periodEnd: '2027-02-28', tutarKurus: null, paraBirimi: null },
    ] });
    expect(IntakeAlanDegerSemalari.yenilenenHizmetler.safeParse(c.ok ? c.deger : null).success).toBe(true);
    expect(degerCoz('yenilenenHizmetler', [{ ...bosHizmetSatiri(), tutar: '500' }], 'TRY').ok).toBe(false);
    expect(degerCoz('yenilenenHizmetler', [{ ...bosHizmetSatiri(), etiket: 'X', tutar: 'abc' }], 'TRY').ok).toBe(false);
    expect(degerCoz('yenilenenHizmetler', [bosHizmetSatiri()], 'TRY').ok).toBe(false);
    // Canlı tur 5: dönem sonu boş ya da "Diğer" türü satır kayıtta çıkmaza girer; formdan geçmez.
    expect(degerCoz('yenilenenHizmetler', [{ ...bosHizmetSatiri(), etiket: 'Alan adı' }], 'TRY').ok).toBe(false);
    expect(degerCoz('yenilenenHizmetler', [{ ...bosHizmetSatiri(), tur: 'diger', etiket: 'X', bitis: '2027-01-01' }], 'TRY').ok).toBe(false);
  });

  it('alan adı, Coolify hedefi, proje, beklenenler ve örnekler host şemasına uyar', () => {
    const ornekler: [IntakeAlanAdi, Parameters<typeof degerCoz>[1]][] = [
      ['domain', { alanAdi: 'site2go.com', registrar: '', bitis: '2027-11-24' }],
      ['coolifyHedefi', { panelId: 'ana', applicationUuid: 'app-1', hedefNotu: '' }],
      ['coolifyHedefi', { hedefNotu: 'yeni uygulama açılacak' }],
      ['proje', { projeAdi: 'Kurumsal site', durum: 'aktif' }],
      ['musteridenBeklenenler', 'Logo dosyası\n\nMetinler'],
      ['ornekler', 'ornek.com\nhttps://ikinci.example/sayfa'],
    ];
    for (const [ad, ham] of ornekler) {
      const c = degerCoz(ad, ham, 'TRY');
      expect(c.ok, ad).toBe(true);
      if (c.ok) expect(IntakeAlanDegerSemalari[ad].safeParse(c.deger).success, ad).toBe(true);
    }
    expect(degerCoz('ornekler', 'ornek.com', 'TRY')).toEqual({ ok: true, deger: ['https://ornek.com'] });
    expect(degerCoz('domain', { registrar: 'X' }, 'TRY').ok).toBe(false);
    expect(degerCoz('coolifyHedefi', { applicationUuid: 'app-1' }, 'TRY').ok).toBe(false);
    expect(degerCoz('proje', { durum: 'aktif' }, 'TRY').ok).toBe(false);
    expect(degerCoz('ornekler', 'olmayan adres', 'TRY').ok).toBe(false);
  });
});

/** Host form sırası (taslak.ts SORU_GRUPLARI ile aynı). */
const GRUPLAR: readonly (readonly IntakeAlanAdi[])[] = [
  ['musteriAd', 'firma', 'mevcutMusteri'], ['email', 'telefon', 'iletisimKisi'], ['baslik', 'aciklama', 'sayfalar'],
  ['fiyat', 'hizmetFiyataDahil', 'odemePlani'], ['baslangic', 'bitis', 'gecerlilik'],
  ['yenilenenHizmetler', 'domain', 'coolifyHedefi'], ['proje', 'musteridenBeklenenler', 'kapsamDisi'],
  ['iletisimTercihi', 'ornekler', 'customerId'],
];
/** 2026-11-23 Istanbul; form tarihleri bundan sonra (geçmiş vade uyarısı üretmez). */
const SIMDI = Date.UTC(2026, 10, 23, 9);
const GOZLEM = { observedAt: 1_800_000_000_000, confidence: 'verified', stale: false } as const;
const ORTAM = {
  observedAt: GOZLEM.observedAt,
  coolify: [{
    ...GOZLEM, source: 'coolify', panelId: 'ana', kurumId: 'meanval', durum: 'incelendi', surum: '4',
    uygulamalar: [{ uuid: 'app-1', ad: 'Kurumsal', durum: 'running', saglik: 'saglikli', fqdn: [], deployIncelendi: true, sonDeploy: null }],
  }],
  hijyen: { ...GOZLEM, source: 'yerel_dosya', mcp: [], uyarilar: [] },
};

/** Sağlayıcısız sahte host: serbest metin reddedilir, form değerleri sözleşme şemasıyla doğrulanır. */
function formHostu() {
  const taslak: Record<string, { deger: unknown; kaynak: string; durum: string }> = Object.fromEntries(
    INTAKE_ALAN_ADLARI.map((ad) => [ad, { deger: null, kaynak: 'cikarim', durum: 'bilinmiyor' }]),
  );
  taslak.kurum = { deger: { secim: 'meanval' }, kaynak: 'cikarim', durum: 'dolu' };
  const eksik = (ad: IntakeAlanAdi) => taslak[ad]?.durum === 'bilinmiyor' && !(ad === 'customerId' && taslak.mevcutMusteri?.deger === false);
  const sorular = () => {
    for (const g of GRUPLAR) {
      const bos = g.filter((ad) => eksik(ad) && !(ad === 'odemePlani' && taslak.fiyat?.durum !== 'dolu'));
      if (bos.length > 0) return bos.map((ad) => ({ alan: ad, soru: INTAKE_SORU_METINLERI[ad] }));
    }
    return [];
  };
  const durum = () => ({
    oturumId: 'o-form', mod: 'model', taslak, ozet: '', sorular: sorular(), sorunlar: [], reddedilenler: [], tarihCevirileri: [],
  });
  const kopru = sahteKopru({
    'ofis.durum': () => ({ hostVersion: '1.0.0', protocolVersion: 1, lastEventId: 0, kayitModu: false }),
    'ofis.yetenekler': () => ({ intakeFinansYerel: true }),
    'ortam.yenile': () => ORTAM,
    'intake.baslat': (p) => {
      if ((p as { mesaj?: string }).mesaj !== undefined) throw new SahteHata('saglayici_yok', 'Claude çalışanı yok');
      return durum();
    },
    'intake.yanitla': (p) => {
      const { mesaj, alanlar = {} } = p as { mesaj?: string; alanlar?: Record<string, unknown> };
      if (mesaj !== undefined) throw new SahteHata('saglayici_yok', 'Claude çalışanı yok');
      for (const [ad, deger] of Object.entries(alanlar)) {
        taslak[ad] = { deger: IntakeAlanDegerSemalari[ad as IntakeAlanAdi].parse(deger), kaynak: 'kullanici', durum: 'dolu' };
      }
      return durum();
    },
    'intake.onizle': () => ({
      oturumId: 'o-form', taslak, sorunlar: [], eksikler: INTAKE_ALAN_ADLARI.filter(eksik), kabulTamam: true, hash: 'h',
      satirlar: [], sorular: [],
    }),
    'intake.onayHazirla': (p) => {
      kayitOnizle(IntakeTaslagiSemasi.parse(taslak), IntakeOnayHazirlaParamsSemasi.parse(p), 'is_kabul', 1, SIMDI);
      return kayitYaniti({ oturumId: 'o-form' });
    },
  });
  return { kopru, taslak };
}

function yaz(kap: HTMLElement, etiket: string, deger: string) {
  fireEvent.change(within(kap).getByLabelText(etiket), { target: { value: deger } });
}

/** Her alanı kullanıcının yapacağı gibi doldurur. */
async function doldur(form: HTMLElement, ad: IntakeAlanAdi) {
  const soru = INTAKE_SORU_METINLERI[ad];
  const kutu = within(form).getByLabelText(soru).closest('fieldset') as HTMLElement;
  const basit: Partial<Record<IntakeAlanAdi, string>> = {
    musteriAd: 'Sentetik Müşteri', firma: 'Sentetik Ltd', mevcutMusteri: 'hayir', email: 'iletisim@sentetik.example',
    telefon: '0555 123 45 67', iletisimKisi: 'Sentetik Kişi', baslik: 'Kurumsal site', aciklama: 'Beş sayfalık site',
    sayfalar: 'Ana sayfa\nİletişim', fiyat: '20.000,00', hizmetFiyataDahil: 'hayir', odemePlani: '20.000,00 ; 2026-12-01 ; peşin',
    baslangic: '2026-11-24', bitis: '2026-12-20', gecerlilik: '30', musteridenBeklenenler: 'Logo dosyası\nMetinler',
    kapsamDisi: 'Mobil uygulama', iletisimTercihi: 'E-posta', ornekler: 'ornek.com',
  };
  const metin = basit[ad];
  if (metin !== undefined) return yaz(kutu, soru, metin);
  if (ad === 'yenilenenHizmetler') {
    fireEvent.change(within(kutu).getByLabelText('1. hizmet türü'), { target: { value: 'hosting' } });
    yaz(kutu, '1. hizmet etiketi', 'Barındırma');
    yaz(kutu, '1. hizmet tutarı', '1.500,00');
    yaz(kutu, '1. hizmet dönem sonu', '2027-11-24');
    fireEvent.click(within(kutu).getByRole('button', { name: 'Satır ekle' }));
    yaz(kutu, '2. hizmet etiketi', 'Alan adı yenileme');
    return yaz(kutu, '2. hizmet dönem sonu', '2027-11-24');
  }
  if (ad === 'domain') {
    yaz(kutu, 'Alan adı', 'site2go.com');
    return yaz(kutu, 'Bitiş (isteğe bağlı)', '2027-11-24');
  }
  if (ad === 'coolifyHedefi') {
    fireEvent.change(await within(kutu).findByLabelText('Coolify paneli'), { target: { value: 'ana' } });
    return fireEvent.change(within(kutu).getByLabelText('Coolify uygulaması'), { target: { value: 'app-1' } });
  }
  if (ad === 'proje') {
    yaz(kutu, 'Proje adı', 'Sentetik site');
    return fireEvent.change(within(kutu).getByLabelText('Proje durumu'), { target: { value: 'aktif' } });
  }
  throw new Error(`Formda doldurulamayan alan: ${ad}`);
}

describe('Claude çalışanı yokken yalnız formla önizleme ve kayıt', () => {
  it('her soru formdan yanıtlanır; "sohbet kutusundan yazın" hiç görünmez; önizleme ve kayda hazırlık çalışır', async () => {
    const { kopru, taslak } = formHostu();
    ofisIle(createElement(IsKabul), { kopru });
    fireEvent.change(screen.getByLabelText('Mesajınız'), { target: { value: 'Yeni iş geldi' } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Başlat' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Başlat' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/form/i));

    fireEvent.click(screen.getByRole('button', { name: 'Formla başla' }));
    const sorulan: string[] = [];
    for (let tur = 0; tur < 20; tur += 1) {
      const form = screen.queryByRole('form', { name: 'Eksik alanlar formu' }) ?? (tur === 0 ? await screen.findByRole('form', { name: 'Eksik alanlar formu' }) : null);
      if (form === null) break;
      expect(within(form).queryByText(/sohbet kutusundan/)).toBeNull();
      const adlar = [...form.querySelectorAll('legend')].map((l) => {
        const ad = INTAKE_ALAN_ADLARI.find((a) => INTAKE_ALAN_ETIKETLERI[a] === l.textContent);
        if (ad === undefined) throw new Error(`Bilinmeyen alan başlığı: ${l.textContent ?? ''}`);
        return ad;
      });
      for (const ad of adlar) await doldur(form, ad);
      sorulan.push(...adlar);
      const once = kopru.cagrilar.filter((c) => c.method === 'intake.yanitla').length;
      fireEvent.click(within(form).getByRole('button', { name: 'Alanları gönder' }));
      await waitFor(() => expect(kopru.cagrilar.filter((c) => c.method === 'intake.yanitla').length).toBe(once + 1));
      await waitFor(() => expect(screen.queryByRole('form', { name: 'Eksik alanlar formu' })).not.toBe(form));
      expect(screen.queryByRole('alert')).toBeNull();
    }
    for (const ad of ['yenilenenHizmetler', 'domain', 'coolifyHedefi', 'proje', 'musteridenBeklenenler']) expect(sorulan).toContain(ad);
    expect(INTAKE_ALAN_ADLARI.filter((ad) => taslak[ad]?.durum === 'bilinmiyor')).toEqual(['customerId']);
    expect(taslak.coolifyHedefi?.deger).toEqual({ panelId: 'ana', applicationUuid: 'app-1', hedefNotu: null });
    expect(taslak.proje?.deger).toEqual({ projeAdi: 'Sentetik site', yerelKlasor: null, repo: null, durum: 'aktif' });
    expect(taslak.yenilenenHizmetler?.deger).toHaveLength(2);
    expect(kopru.cagrilar.filter((c) => c.method === 'ortam.yenile').map((c) => c.params)).toEqual([{ kurumId: 'meanval' }]);

    fireEvent.click(screen.getByRole('button', { name: 'Önizlemeyi yenile' }));
    const hazirla = await screen.findByRole('button', { name: 'Kayda hazırla' }) as HTMLButtonElement;
    await waitFor(() => expect(hazirla.disabled).toBe(false));
    fireEvent.click(hazirla);
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'intake.onayHazirla')).toBe(true));
    // Gerçek önizleme geçti: onay kartı açılır, hata yok.
    expect(await screen.findByRole('button', { name: "Onayla ve CRM'e yaz" })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

