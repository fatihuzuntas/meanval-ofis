// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { zarfAc, type MacYuk } from '@ofis/mobil-protokol';
import { isKartiEkle, macYukUygula, type CepAnlik } from '../src/cekirdek/durum.js';
import { CepSaglayici, type EkranAdi, type IsTaslagi, type TarayiciYuzeyi } from '../src/bilesenler/CepBaglami.js';
import { CepIstemcisi } from '../src/bilesenler/CepIstemcisi.js';
import { UstBant } from '../src/bilesenler/Kabuk.js';
import { Ayarlar, DENEME_YANIT_MS } from '../src/ekranlar/Ayarlar.js';
import { Bugun } from '../src/ekranlar/Bugun.js';
import { Esleme } from '../src/ekranlar/Esleme.js';
import { Gorevler } from '../src/ekranlar/Gorevler.js';
import { IsVer } from '../src/ekranlar/IsVer.js';
import { Onaylar } from '../src/ekranlar/Onaylar.js';
import { Soru } from '../src/ekranlar/Soru.js';
import { bugunPaketi, ElleSaat, eslenmisDepo, jsonYanit, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

const BEKLE = { timeout: 5_000 };

const tarayici: TarayiciYuzeyi = {
  bildirimIzni: () => 'granted',
  bildirimIzniIste: async () => 'granted',
  swKaydi: async () => null,
};

async function kur(role = new SahteRole()) {
  const mac = await macKur();
  const e = await eslenmisDepo(mac);
  const saat = new ElleSaat();
  const istemci = new CepIstemcisi({
    depo: e.depo,
    fetch: role.fetch,
    wsFabrikasi: (u) => new SahteWs(u),
    zaman: saat,
    saat: () => Date.now(),
    kok: ROLE,
  });
  return { istemci, role, mac, ...e };
}

function uygula(istemci: CepIstemcisi, yuk: MacYuk, ek: Partial<CepAnlik> = {}): void {
  istemci.durum.guncelle((a) => ({ ...(macYukUygula(a, yuk, Date.now())?.anlik ?? a), hazir: true, eslesme: 'etkin', ...ek }));
}

function cizim(istemci: CepIstemcisi, govde: ReactElement, ekran: EkranAdi = 'bugun', taslak: IsTaslagi | null = null) {
  const git = vi.fn();
  const gezinme = { ekran, taslak, git };
  return { git, ...render(createElement(CepSaglayici, { istemci, gezinme, tarayici, children: govde })) };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Üst bant eski sürüm uyarısı', () => {
  it('iki eski zarftan sonra görünür; düğme yalnız Ayarlar’a gider', async () => {
    const { istemci } = await kur();
    uygula(istemci, bugunPaketi(0), { eskiKayitSayisi: 1 });
    const { git } = cizim(istemci, createElement(UstBant));
    expect(screen.queryByRole('button', { name: /eski sürüm bilgisi/ })).toBeNull();
    act(() => istemci.durum.guncelle((a) => ({ ...a, eskiKayitSayisi: 2 })));
    const dugme = screen.getByRole('button', { name: /Şimdi eşitle.*Bu cihazı unut/ });
    fireEvent.click(dugme);
    expect(git).toHaveBeenCalledTimes(1);
    expect(git).toHaveBeenCalledWith('ayarlar');
  });
});

describe('Bugün', () => {
  it('Mac çevrimdışı ve tazelik geçmişse hassas başlıklar gizli, nötr görünüm', async () => {
    const { istemci } = await kur();
    uygula(istemci, bugunPaketi(0), {
      mac: { cevrimici: false, sonGorulme: Date.now() - 20 * 60_000 },
      kayit: { acik: false, sonKapali: Date.now() - 16 * 60_000 },
    });
    cizim(istemci, createElement(Bugun));
    expect(screen.queryByText('Kardiyoloji')).toBeNull();
    expect(screen.getByText('Etkinlik')).toBeTruthy();
  });

  it('Mac çevrimiçiyken hassas başlık görünür', async () => {
    const { istemci } = await kur();
    uygula(istemci, bugunPaketi(0), { mac: { cevrimici: true, sonGorulme: null } });
    cizim(istemci, createElement(Bugun));
    expect(screen.getByText('Kardiyoloji')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Mac’e iş ver/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Soru sor/ })).toBeTruthy();
  });

  it('rölenin geçersiz uç durumunu saklar ve Ayarlar’a yönlendirir', async () => {
    const role = new SahteRole().yol('GET', '/v1/durum', () => jsonYanit({
      macCevrimici: false, macSonGorulme: null, bekleyenMt: 0, bekleyenTm: 0,
      pushPlaniBitis: null, pushDurumu: 'gecersiz_uc',
    }));
    const { istemci, depo } = await kur(role);
    await istemci.httpYokla(false);
    expect(await depo.pushDurumuAl()).toBe('gecersiz_uc');
    await istemci.baslat();
    try {
      const { git } = cizim(istemci, createElement(Bugun));
      fireEvent.click(screen.getByRole('button', { name: 'Bildirimler kesildi — yeniden aç' }));
      expect(git).toHaveBeenCalledWith('ayarlar');
    } finally {
      istemci.durdur();
    }
  });
});

describe('Mac’e iş ver', () => {
  it('soru yanıtından gelince proje ve metin ön doldurulur, tek onay düğmesi', async () => {
    const { istemci } = await kur();
    uygula(istemci, {
      tur: 'proje.liste',
      modRev: 0,
      rev: 1,
      projeler: [{ id: 'ofis', ad: 'Meanval Ofis', durum: 'aktif', profiller: [] }],
      calisanlar: [],
    });
    cizim(istemci, createElement(IsVer), 'isver', { metin: 'README güncelle', projeId: 'ofis', kaynak: 'soru' });
    expect((screen.getByLabelText('İş tanımı') as HTMLTextAreaElement).value).toBe('README güncelle');
    expect((screen.getByLabelText('Proje') as HTMLSelectElement).value).toBe('ofis');
    expect(screen.getByRole('button', { name: /Onayla ve Mac’e gönder/ })).toBeTruthy();
    expect(screen.getByText(/Soru yanıtından önerilen iş/)).toBeTruthy();
  });

  it('soru yanıtından projesiz gelince proje açıkça seçilmeden gönderilemez', async () => {
    const { istemci } = await kur();
    uygula(istemci, {
      tur: 'proje.liste',
      modRev: 0,
      rev: 1,
      projeler: [{ id: 'ofis', ad: 'Meanval Ofis', durum: 'aktif', profiller: [] }],
      calisanlar: [],
    });
    cizim(istemci, createElement(IsVer), 'isver', { metin: 'README güncelle', kaynak: 'soru' });
    const dugme = () => screen.getByRole('button', { name: /Onayla ve Mac’e gönder/ }) as HTMLButtonElement;
    expect((screen.getByLabelText('Proje') as HTMLSelectElement).value).toBe('__secilmedi');
    expect(dugme().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Proje'), { target: { value: '' } });
    expect(dugme().disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('Proje'), { target: { value: 'ofis' } });
    expect(dugme().disabled).toBe(false);
  });

  it('elle açılınca proje seçimi zorunlu değil (GM varsayılan)', async () => {
    const { istemci } = await kur();
    cizim(istemci, createElement(IsVer), 'isver', { metin: 'x', kaynak: 'elle' });
    expect((screen.getByLabelText('Proje') as HTMLSelectElement).value).toBe('');
    expect((screen.getByRole('button', { name: /Mac’e şifreli gönder/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText(/Mac uyanınca projenin Claude terminalinde açılır/)).toBeTruthy();
  });
});

/** Açılır satırı başlığıyla açar (aynı anda tek satır açık kalır). */
function satirAc(ad: string | RegExp): void {
  fireEvent.click(screen.getByRole('button', { name: ad, expanded: false }));
}

describe('Görevler', () => {
  it('ret kartı aynı iş ve projeyi PIN oturumu olmadan yeni kimlikle kuyruğa alır', async () => {
    const role = new SahteRole().yol('POST', '/v1/zarf', (i) => jsonYanit({ alindi: (JSON.parse(i.govde) as { id: string }).id }));
    const { istemci, depo, mac, tel } = await kur(role);
    const eskiId = 'k'.repeat(22);
    istemci.durum.guncelle((a) => isKartiEkle(a, {
      islemId: eskiId, metin: 'README güncelle', projeId: 'ofis', calisanId: 'selin',
      durum: 'ret', olaylar: [], olusturuldu: 1, guncellendi: 1,
    }));
    cizim(istemci, createElement(Gorevler), 'gorevler');
    satirAc(/README güncelle/);
    const isGonder = vi.spyOn(istemci, 'isGonder');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }));
      await isGonder.mock.results[0]?.value;
    });
    const [yeni] = await depo.gidenListe();
    expect(yeni?.islemId).not.toBe(eskiId);
    expect(yeni?.durum).toBe('rolede');
    const acik = await zarfAc(yeni?.zarf, { aliciXGizli: mac.x.gizli, aliciXAcik: mac.x.acik, gonderenEdAcik: tel.e.acik, simdi: Date.now() });
    expect(acik.yuk).toMatchObject({ tur: 'is.gonder', metin: 'README güncelle', projeId: 'ofis', calisanId: 'selin' });
    expect(istemci.anlik().oturum).toBeNull();
    expect(screen.getByText('Yeni iş kartı oluşturuldu.')).toBeTruthy();
  });
  it('fotoğraflı ret kartı fotoğrafsız yeniden göndermez; İş ver\'e yönlendirir', async () => {
    const { istemci } = await kur();
    istemci.durum.guncelle((a) => isKartiEkle(a, {
      islemId: 'f'.repeat(22), metin: 'Faturaya bak', durum: 'ret', olaylar: [], olusturuldu: 1, guncellendi: 1,
      foto: { adet: 2, parca: 2, giden: 0, hata: true },
    }));
    cizim(istemci, createElement(Gorevler), 'gorevler');
    satirAc(/Faturaya bak/);
    expect(screen.queryByRole('button', { name: 'Yeniden dene' })).toBeNull();
    expect(screen.getByText(/İş ver ekranından yeniden gönder/)).toBeTruthy();
  });
  it('bitmiş işe yanıt aynı görevle is.yanitla olarak gider; kartta yanıt satırı görünür', async () => {
    const role = new SahteRole().yol('POST', '/v1/zarf', (i) => jsonYanit({ alindi: (JSON.parse(i.govde) as { id: string }).id }));
    const { istemci, depo, mac, tel } = await kur(role);
    const kartId = 'k'.repeat(22);
    istemci.durum.guncelle((a) => isKartiEkle(a, {
      islemId: kartId, metin: 'Kayıt akışı ekle', durum: 'bitti', gorevId: 'gorev-9', ozet: 'Hangi seçenek?',
      olaylar: [], olusturuldu: 1, guncellendi: 1,
    }));
    cizim(istemci, createElement(Gorevler), 'gorevler');
    satirAc(/Kayıt akışı ekle/);
    const yanitla = vi.spyOn(istemci, 'isYanitla');
    const gonder = screen.getByRole('button', { name: /Gönder, devam etsin/ }) as HTMLButtonElement;
    expect(gonder.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Yanıt yaz'), { target: { value: '1. seçenekle devam et' } });
    await act(async () => {
      fireEvent.click(gonder);
      await yanitla.mock.results[0]?.value;
    });
    expect(yanitla).toHaveBeenCalledWith(kartId, 'gorev-9', '1. seçenekle devam et');
    const [giden] = await depo.gidenListe();
    const acik = await zarfAc(giden?.zarf, { aliciXGizli: mac.x.gizli, aliciXAcik: mac.x.acik, gonderenEdAcik: tel.e.acik, simdi: Date.now() });
    expect(acik.yuk).toMatchObject({ tur: 'is.yanitla', gorevId: 'gorev-9', metin: '1. seçenekle devam et' });
    expect(screen.getByText(/1\. seçenekle devam et/)).toBeTruthy();
    expect((screen.getByLabelText('Yanıt yaz') as HTMLTextAreaElement).value).toBe('');
  });

  it('seçenekli soru düğme olur; Seçimi gönder seçim metniyle is.yanitla gönderir', async () => {
    const role = new SahteRole().yol('POST', '/v1/zarf', (i) => jsonYanit({ alindi: (JSON.parse(i.govde) as { id: string }).id }));
    const { istemci, depo, mac, tel } = await kur(role);
    istemci.durum.guncelle((a) => isKartiEkle(a, {
      islemId: 'k'.repeat(22), metin: 'Kayıt akışı', durum: 'bitti', gorevId: 'gorev-9', ozet: 'Seçim bekliyorum',
      soru: { sorular: [{ soru: 'Hangi yol?', baslik: 'Yön', coklu: false, secenekler: [{ etiket: 'Mevcut projeye ekle', aciklama: 'Önerilen' }, { etiket: 'Ayrı uygulama' }] }] },
      olaylar: [], olusturuldu: 1, guncellendi: 1,
    }));
    cizim(istemci, createElement(Gorevler), 'gorevler');
    satirAc(/Kayıt akışı/);
    const yanitla = vi.spyOn(istemci, 'isYanitla');
    const gonder = screen.getByRole('button', { name: /Seçimi gönder/ }) as HTMLButtonElement;
    expect(gonder.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Mevcut projeye ekle/ }));
    await act(async () => {
      fireEvent.click(gonder);
      await yanitla.mock.results[0]?.value;
    });
    const [giden] = await depo.gidenListe();
    const acik = await zarfAc(giden?.zarf, { aliciXGizli: mac.x.gizli, aliciXAcik: mac.x.acik, gonderenEdAcik: tel.e.acik, simdi: Date.now() });
    expect(acik.yuk).toMatchObject({ tur: 'is.yanitla', gorevId: 'gorev-9', metin: 'Seçimim:\n- Yön: Mevcut projeye ekle' });
  });

  it('kayıt modu açılınca eski iş kartının metni, başlığı ve sonucu görünmez', async () => {
    const { istemci } = await kur();
    istemci.durum.guncelle((a) =>
      isKartiEkle(a, {
        islemId: 'k'.repeat(22),
        metin: 'Acme Ltd faturasını hazırla',
        durum: 'bitti',
        baslik: 'Acme faturası',
        ozet: 'Acme raporu hazır',
        olaylar: [{ ts: 1, tur: 'adim', ozet: 'Acme' }],
        olusturuldu: 1,
        guncellendi: 1,
      }),
    );
    uygula(istemci, { tur: 'kayit.modu', modRev: 1, acik: true });
    const { container } = cizim(istemci, createElement(Gorevler), 'gorevler');
    expect(container.textContent).not.toContain('Acme');
    expect(screen.getByText(/kayıt modunda içerik gizlendi/)).toBeTruthy();
  });
});

describe('Onaylar', () => {
  it('oturum kapalıyken Mac PIN’i istenmez, karar düğmeleri etkin', async () => {
    const { istemci } = await kur();
    uygula(istemci, {
      tur: 'onay.liste',
      modRev: 0,
      rev: 1,
      kartlar: [
        {
          tur: 'coolify',
          hedefId: 'uygulama-1',
          baslik: 'Yeniden dağıt',
          ayrinti: '',
          etki: 'yuksek',
          bitis: Date.now() + 600_000,
          jetonOnayla: 'o'.repeat(20),
          jetonReddet: 'r'.repeat(20),
        },
      ],
    });
    cizim(istemci, createElement(Onaylar), 'onaylar');
    expect(screen.queryByLabelText('Mac PIN’i')).toBeNull();
    expect((screen.getByRole('button', { name: /Onayla/ }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: /Reddet/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('oturum açıkken karar düğmeleri etkin', async () => {
    const { istemci } = await kur();
    uygula(istemci, { tur: 'oturum.durum', modRev: 0, durum: 'acik', bitis: Date.now() + 600_000 });
    uygula(istemci, {
      tur: 'onay.liste',
      modRev: 0,
      rev: 1,
      kartlar: [{ tur: 'kalkan', hedefId: 'h', baslik: 'B', ayrinti: '', etki: 'dusuk', bitis: Date.now() + 60_000, jetonReddet: 'r'.repeat(20) }],
    });
    cizim(istemci, createElement(Onaylar), 'onaylar');
    expect(screen.queryByLabelText('Mac PIN’i')).toBeNull();
    expect((screen.getByRole('button', { name: /Reddet/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('Soru', () => {
  it('kayıt modu açıkken eski geçmişi yüklemez, açık ekran mod değişiminde geçmişi gizler', async () => {
    const { istemci } = await kur();
    const oku = vi.spyOn(istemci, 'soruGecmisiAl').mockResolvedValue([{ rol: 'kullanici', metin: 'Özel soru' }]);
    uygula(istemci, { tur: 'kayit.modu', modRev: 1, acik: true });
    cizim(istemci, createElement(Soru), 'soru');
    expect(oku).not.toHaveBeenCalled();
    await act(async () => uygula(istemci, { tur: 'kayit.modu', modRev: 2, acik: false }));
    expect(screen.getByText('Özel soru')).toBeTruthy();
    await act(async () => uygula(istemci, { tur: 'kayit.modu', modRev: 3, acik: true }));
    expect(screen.queryByText('Özel soru')).toBeNull();
    expect(oku).toHaveBeenCalledTimes(1);
  });
  it('günlük tavan dolunca bant ve yenilenme saati; gönder kilitli; sağlayıcı uyarısı', async () => {
    const role = new SahteRole().yol('GET', '/v1/soru/butce', () =>
      jsonYanit({ etkin: true, tavan: 100_000, kullanilan: 100_000, kalan: 0, yenilenme: Date.UTC(2027, 0, 15, 21, 0), saatlikKalan: 5 }),
    );
    const { istemci } = await kur(role);
    cizim(istemci, createElement(Soru), 'soru');
    await waitFor(() => expect(screen.getByText(/Günlük token tavanı doldu/)).toBeTruthy(), BEKLE);
    expect(screen.getByText(/00:00 \(İstanbul\)/)).toBeTruthy();
    expect(screen.getByText(/Bu metin yapay zekâ sağlayıcısına gönderilir/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Gönder/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('bütçe 0 ama Mac çevrimiçi: giriş açık, bant yok; kayıtlı yanıtta kaynak etiketi', async () => {
    const role = new SahteRole().yol('GET', '/v1/soru/butce', () =>
      jsonYanit({ etkin: true, tavan: 100_000, kullanilan: 100_000, kalan: 0, yenilenme: Date.UTC(2027, 0, 15, 21, 0), saatlikKalan: 5 }),
    );
    const { istemci } = await kur(role);
    vi.spyOn(istemci, 'soruGecmisiAl').mockResolvedValue([
      { rol: 'kullanici', metin: 'Soru' }, { rol: 'asistan', metin: 'Yanıt', kaynak: 'mac' },
    ]);
    uygula(istemci, { tur: 'kayit.modu', modRev: 1, acik: false }, { mac: { cevrimici: true, sonGorulme: null } });
    cizim(istemci, createElement(Soru), 'soru');
    expect(await screen.findByText('Mac · Claude')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Sorun'), { target: { value: 'Yeni soru' } });
    await waitFor(() => expect(screen.getByText(/Kalan günlük bütçe: 0 token/)).toBeTruthy(), BEKLE);
    expect((screen.getByRole('button', { name: /Gönder/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/Günlük token tavanı doldu/)).toBeNull();
  });
});

describe('Ayarlar', () => {
  it('eşleme tamamlandığında kalıcı depolamayı ister ve sonucu gösterir', async () => {
    const role = new SahteRole().yol('GET', '/v1/esleme/durum', () => jsonYanit({ durum: 'etkin' }));
    const { istemci, depo, tel } = await kur(role);
    const bilgi = await depo.eslemeAl();
    if (bilgi === null) throw new Error('eşleme yok');
    await depo.bekleyenEslemeYaz({ bilgi: { ...bilgi, durum: 'bekliyor' }, anahtarlar: tel });
    const persist = vi.fn(async () => true);
    Object.defineProperty(navigator, 'storage', { value: { persist }, configurable: true });
    try {
      const { unmount } = cizim(istemci, createElement(Esleme, {
        qr: null, ilkHata: null, bekleyenVar: true, onBitti: () => undefined,
        ortam: { depo, fetch: role.fetch, saat: () => Date.now(), kok: ROLE },
      }));
      await screen.findByText(/Eşleme tamam/);
      expect(persist).toHaveBeenCalledOnce();
      unmount();
      cizim(istemci, createElement(Ayarlar), 'ayarlar');
      expect(await screen.findByText('İzin verildi')).toBeTruthy();
    } finally {
      Reflect.deleteProperty(navigator, 'storage');
    }
  });

  it('deneme şifreli push.deneme zarfını gönderir ve Mac yanıtı gelmezse kuyruğu bildirir', async () => {
    const role = new SahteRole().yol('POST', '/v1/zarf', (i) => jsonYanit({ alindi: (JSON.parse(i.govde) as { id: string }).id }));
    const { istemci, depo, mac, tel } = await kur(role);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const dene = vi.spyOn(istemci, 'pushDeneme');
    cizim(istemci, createElement(Ayarlar), 'ayarlar');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Deneme bildirimi' }));
      await dene.mock.results[0]?.value;
    });
    const [kayit] = await depo.gidenListe();
    expect(kayit?.durum).toBe('rolede');
    const { yuk } = await zarfAc(kayit?.zarf, { aliciXGizli: mac.x.gizli, aliciXAcik: mac.x.acik, gonderenEdAcik: tel.e.acik, simdi: Date.now() });
    expect(yuk).toMatchObject({ tur: 'push.deneme', islemId: kayit?.islemId, istendi: expect.any(Number) });
    await act(async () => vi.advanceTimersByTimeAsync(DENEME_YANIT_MS));
    expect(screen.getByText('Mac çevrimdışı — kuyruğa alındı')).toBeTruthy();
    if (kayit === undefined) throw new Error('zarf yok');
    act(() => uygula(istemci, { tur: 'islem.sonuc', modRev: 0, islemId: kayit.islemId, durum: 'tamam' }));
    expect(screen.getByText('Mac deneme bildirimini tetikledi.')).toBeTruthy();
  });
});
