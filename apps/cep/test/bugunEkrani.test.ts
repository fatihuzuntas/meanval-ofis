// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MacYuk } from '@ofis/mobil-protokol';
import { macYukUygula, type CepAnlik } from '../src/cekirdek/durum.js';
import { CepSaglayici, type TarayiciYuzeyi } from '../src/bilesenler/CepBaglami.js';
import { CepIstemcisi } from '../src/bilesenler/CepIstemcisi.js';
import { Bugun } from '../src/ekranlar/Bugun.js';
import { bugunPaketi, ElleSaat, eslenmisDepo, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

const tarayici: TarayiciYuzeyi = {
  bildirimIzni: () => 'granted',
  bildirimIzniIste: async () => 'granted',
  swKaydi: async () => null,
};

async function kur() {
  const mac = await macKur();
  const e = await eslenmisDepo(mac);
  const istemci = new CepIstemcisi({
    depo: e.depo,
    fetch: new SahteRole().fetch,
    wsFabrikasi: (u) => new SahteWs(u),
    zaman: new ElleSaat(),
    saat: () => Date.now(),
    kok: ROLE,
  });
  return istemci;
}

function uygula(istemci: CepIstemcisi, yuk: MacYuk, ek: Partial<CepAnlik> = {}): void {
  istemci.durum.guncelle((a) => ({ ...(macYukUygula(a, yuk, Date.now())?.anlik ?? a), hazir: true, eslesme: 'etkin', ...ek }));
}

function cizim(istemci: CepIstemcisi, govde: ReactElement) {
  const gezinme = { ekran: 'bugun' as const, taslak: null, git: vi.fn() };
  return render(createElement(CepSaglayici, { istemci, gezinme, tarayici, children: govde }));
}

const MAC_ACIK: Partial<CepAnlik> = { mac: { cevrimici: true, sonGorulme: null } };
const an = (s: string): number => Date.parse(`${s}+03:00`);

function oge(id: string, baslik: string, vade: number | null, ek: Record<string, unknown> = {}) {
  return { sinif: 'is' as const, id, kaynak: 'yerel' as const, baslik, vade, revizyon: 1, tamamlanabilir: true, ...ek };
}

const OGELER = [
  oge('t', 'Tarihsiz iş', null),
  oge('y', 'Haftaya iş', an('2027-01-22T09:00:00')),
  oge('b', 'Bugün iş', an('2027-01-15T09:00:00')),
  oge('g', 'Dün iş', an('2027-01-14T09:00:00')),
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Bugün: yapılacaklar', () => {
  it('gruplar Gecikti, Bugün, Yaklaşan, Tarihsiz sırasıyla ve doğru metinle çizilir', async () => {
    const istemci = await kur();
    uygula(istemci, bugunPaketi(0, { yapilacaklar: OGELER }), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
    const basliklar = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(basliklar).toEqual(['Gecikti', 'Bugün', 'Yaklaşan', 'Tarihsiz']);
    const grup = (ad: string): HTMLElement => screen.getByRole('heading', { level: 4, name: ad }).parentElement as HTMLElement;
    expect(within(grup('Gecikti')).getByText('Dün iş')).toBeTruthy();
    expect(within(grup('Gecikti')).getByText('Gecikti', { selector: '.t-rozet' })).toBeTruthy();
    expect(within(grup('Bugün')).getByText(/^Vade 09:00 · Yerel$/)).toBeTruthy();
    expect(within(grup('Bugün')).queryByText('Gecikti', { selector: '.t-rozet' })).toBeNull();
    expect(within(grup('Yaklaşan')).getByText(/^Vade 22 Oca 09:00 · Yerel$/)).toBeTruthy();
    expect(within(grup('Tarihsiz')).getByText(/^Yerel$/)).toBeTruthy();
    expect(within(grup('Tarihsiz')).queryByText('Gecikti', { selector: '.t-rozet' })).toBeNull();
  });

  it('boş listede mevcut metin kalır', async () => {
    const istemci = await kur();
    uygula(istemci, bugunPaketi(0), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
    expect(screen.getByText('Bugün için yapılacak yok.')).toBeTruthy();
    expect(screen.queryAllByRole('heading', { level: 4 })).toHaveLength(0);
  });

  it('Yaptım’a art arda iki hızlı tıklama tek çağrı üretir; diğer satır etkin kalır', async () => {
    const istemci = await kur();
    const casus = vi.spyOn(istemci, 'notTamamla').mockResolvedValue('islem-1');
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [OGELER[3]!, OGELER[2]!] }), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
    const dugmeler = screen.getAllByRole('button', { name: /Yaptım/ });
    await act(async () => {
      fireEvent.click(dugmeler[0]!);
      fireEvent.click(dugmeler[0]!);
    });
    expect(casus).toHaveBeenCalledTimes(1);
    const sonra = screen.getAllByRole('button', { name: /Yaptım/ }) as HTMLButtonElement[];
    expect(sonra[0]!.disabled).toBe(true);
    expect(sonra[1]!.disabled).toBe(false);
  });

  it('Yarına yalnız Gecikti, Bugün, Tarihsiz yerel satırlarında; Yaklaşan ve Google’da yok', async () => {
    const istemci = await kur();
    const g = oge('gg', 'Google iş', an('2027-01-15T10:00:00'), { kaynak: 'google', revizyon: null, tamamlanabilir: false });
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [...OGELER, g] }), MAC_ACIK); cizim(istemci, createElement(Bugun));
    const grup = (ad: string) => screen.getByRole('heading', { level: 4, name: ad }).parentElement as HTMLElement;
    for (const ad of ['Gecikti', 'Bugün', 'Tarihsiz']) expect(within(grup(ad)).getAllByRole('button', { name: 'Yarına' })).toHaveLength(1);
    expect(within(grup('Yaklaşan')).queryByRole('button', { name: 'Yarına' })).toBeNull();
  });

  it('Yaptım ve Yarına aynı kilidi paylaşır: peş peşe dokunuş tek işlem çıkarır, ret kilidi açar', async () => {
    const istemci = await kur();
    const [tamam, ertele] = [vi.spyOn(istemci, 'notTamamla').mockResolvedValue('i4'), vi.spyOn(istemci, 'notErtele').mockResolvedValue('islem-5')];
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [OGELER[2]!] }), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
    const dugme = (ad: RegExp | string) => screen.getByRole('button', { name: ad }) as HTMLButtonElement;
    await act(async () => { for (const ad of ['Yarına', /Yaptım/, 'Yarına']) fireEvent.click(dugme(ad)); });
    expect([ertele.mock.calls.length, tamam.mock.calls.length]).toEqual([1, 0]);
    expect([dugme(/Yaptım/).disabled, dugme('Yarına').disabled]).toEqual([true, true]);
    const ret = { tur: 'not.ertele', durum: 'ret', kod: 'revizyon_uyusmuyor', zaman: 1 } as const;
    act(() => istemci.durum.guncelle((a) => ({ ...a, islemler: { ...a.islemler, 'islem-5': ret } })));
    expect([dugme(/Yaptım/).disabled, dugme('Yarına').disabled]).toEqual([false, false]);
  });

  it('işlem reddedilince düğme yeniden etkinleşir', async () => {
    const istemci = await kur();
    vi.spyOn(istemci, 'notTamamla').mockResolvedValue('islem-2');
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [OGELER[2]!] }), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Yaptım/ }));
    });
    expect((screen.getByRole('button', { name: /Yaptım/ }) as HTMLButtonElement).disabled).toBe(true);
    act(() => {
      istemci.durum.guncelle((a) => ({
        ...a,
        islemler: { ...a.islemler, 'islem-2': { tur: 'not.tamamla', durum: 'ret', kod: 'revizyon_eski', zaman: Date.now() } },
      }));
    });
    expect((screen.getByRole('button', { name: /Yaptım/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('bayat pakette gruplama telefonun gününe göre yapılır, vade İstanbul saatiyle yazılır', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(an('2027-01-16T10:00:00'));
    const istemci = await kur();
    const ogeler = [oge('d', 'Dünkü iş', an('2027-01-15T18:00:00')), oge('u', 'Bugünkü iş', an('2027-01-16T01:00:00'))];
    uygula(istemci, bugunPaketi(0, { yapilacaklar: ogeler }), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
    const grup = (ad: string): HTMLElement => screen.getByRole('heading', { level: 4, name: ad }).parentElement as HTMLElement;
    expect(within(grup('Gecikti')).getByText('Dünkü iş')).toBeTruthy();
    expect(within(grup('Gecikti')).getByText(/^Vade 15 Oca 18:00 · Yerel$/)).toBeTruthy();
    expect(within(grup('Bugün')).getByText(/^Vade 01:00 · Yerel$/)).toBeTruthy();
  });

  it('kilit ekran sökülüp takılınca sürer; yeni revizyonla dönen öğede açılır', async () => {
    const istemci = await kur();
    vi.spyOn(istemci, 'notTamamla').mockResolvedValue('islem-3');
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [OGELER[2]!] }), MAC_ACIK);
    const ilk = cizim(istemci, createElement(Bugun));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Yaptım/ }));
    });
    act(() => {
      istemci.durum.guncelle((a) => ({
        ...a,
        islemler: { ...a.islemler, 'islem-3': { tur: 'not.tamamla', durum: 'rolede', zaman: Date.now() } },
      }));
    });
    ilk.unmount();
    cizim(istemci, createElement(Bugun));
    expect((screen.getByRole('button', { name: /Yaptım/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Kuyrukta/)).toBeTruthy();
    act(() => {
      istemci.durum.guncelle((a) => ({
        ...a,
        islemler: { ...a.islemler, 'islem-3': { tur: 'not.tamamla', durum: 'tamam', zaman: Date.now() } },
      }));
    });
    act(() => uygula(istemci, bugunPaketi(1, { yapilacaklar: [{ ...OGELER[2]!, revizyon: 2 }] })));
    expect((screen.getByRole('button', { name: /Yaptım/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('Google satırında Yaptım düğmesi yoktur', async () => {
    const istemci = await kur();
    const g = oge('gg', 'Google iş', an('2027-01-15T10:00:00'), { kaynak: 'google', revizyon: null, tamamlanabilir: false });
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [g] }), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
    expect(screen.getByText('Google iş')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Yaptım/ })).toBeNull();
  });

  it('hassas görünürlük kapalıyken özel başlık gizlenir, gruplama sürer', async () => {
    const istemci = await kur();
    const o = oge('o', 'Gizli şey', an('2027-01-14T09:00:00'), { sinif: 'ozel' });
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [o] }), {
      mac: { cevrimici: false, sonGorulme: Date.now() - 20 * 60_000 },
      kayit: { acik: false, sonKapali: Date.now() - 16 * 60_000 },
    });
    cizim(istemci, createElement(Bugun));
    expect(screen.queryByText('Gizli şey')).toBeNull();
    expect(screen.getByText('Öğe (ayrıntı gizli)')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 4, name: 'Gecikti' })).toBeTruthy();
  });
});

describe('Bugün: takvim gün geçişi', () => {
  const gece = async (ek: Parameters<typeof bugunPaketi>[1]) => {
    const istemci = await kur();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(an('2027-01-15T23:59:00'));
    uygula(istemci, bugunPaketi(0, ek), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
    return istemci;
  };

  it('23.59 -> 00.01 geçişinde dolu paket son paket tarihiyle işaretlenir, sayaç tarihlenir', async () => {
    await gece({});
    expect(screen.queryByText(/Son paket 15 Ocak tarihli/)).toBeNull();
    expect(screen.getByText('Kardiyoloji')).toBeTruthy();
    await act(async () => {
      vi.setSystemTime(an('2027-01-16T00:01:00'));
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText(/^Son paket 15 Ocak tarihli; yeni günün verisi bekleniyor\.$/)).toBeTruthy();
    expect(screen.getByText('15 Ocak · 1')).toBeTruthy();
  });

  it('boş eski pakette "Bugün etkinlik yok" yazmaz; hassas başlık gizli kalır', async () => {
    const istemci = await gece({ takvim: [], sayilar: { hatirlatma: 0, yapilacak: 0, takvim: 0, vade: 0 } });
    expect(screen.getByText('Bugün etkinlik yok.')).toBeTruthy();
    await act(async () => {
      vi.setSystemTime(an('2027-01-16T00:01:00'));
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.queryByText('Bugün etkinlik yok.')).toBeNull();
    expect(screen.getByText(/Son paket 15 Ocak tarihli/)).toBeTruthy();
    // Hassas görünürlük kapanınca eski pakette özel başlık yazılmaz.
    act(() => uygula(istemci, bugunPaketi(1), {
      mac: { cevrimici: false, sonGorulme: Date.now() - 20 * 60_000 },
      kayit: { acik: false, sonKapali: Date.now() - 16 * 60_000 },
    }));
    expect(screen.queryByText('Kardiyoloji')).toBeNull();
    expect(screen.getByText('Etkinlik')).toBeTruthy();
  });

  it('aynı günün paketi gelince normal başlık, sayaç ve boş durum döner', async () => {
    const istemci = await gece({});
    await act(async () => {
      vi.setSystemTime(an('2027-01-16T00:01:00'));
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText(/Son paket 15 Ocak/)).toBeTruthy();
    act(() => uygula(istemci, bugunPaketi(1, {
      gun: '2027-01-16', takvim: [], sayilar: { hatirlatma: 0, yapilacak: 0, takvim: 0, vade: 0 },
    })));
    expect(screen.queryByText(/Son paket/)).toBeNull();
    expect(screen.getByText('Bugün etkinlik yok.')).toBeTruthy();
    expect(screen.queryByText(/15 Ocak/)).toBeNull();
  });
});

describe('Bugün: şu an ve sıradaki etkinlik', () => {
  const sa = (s: string): number => an(`2027-01-15T${s}:00`);
  const et = (id: string, baslik: string, b: string, e: string, ek: Record<string, unknown> = {}) => ({
    sinif: 'is' as const, id, baslik, baslangic: sa(b), bitis: sa(e), tumGun: false, ...ek,
  });
  const takvim = [
    et('a', 'Sabah toplantı', '09:00', '10:00'),
    et('b', 'Öğle yemeği', '12:00', '13:00'),
    et('c', 'Öğle ikizi', '12:00', '14:00'),
    et('d', 'Tüm gün iş', '00:00', '23:59', { tumGun: true }),
  ];
  const sayilar = { hatirlatma: 0, yapilacak: 0, takvim: 4, vade: 0 };
  const satir = (ad: string): HTMLElement => screen.getByText(ad).closest('li') as HTMLElement;
  const rozetler = (ad: string): string[] =>
    Array.from(satir(ad).querySelectorAll('.t-rozet')).map((r) => r.textContent ?? '');

  const kurSaat = async (ek: Parameters<typeof bugunPaketi>[1], an0: string) => {
    const istemci = await kur();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(sa(an0));
    uygula(istemci, bugunPaketi(0, ek), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
  };
  // 30 sn'lik yenileme tam z + fark anında çalışır (saat bir aralık geriye kurulup aralık kadar ilerletilir).
  const ilerle = (z: string, fark = 0) =>
    act(async () => {
      vi.setSystemTime(sa(z) + fark - 30_000);
      vi.advanceTimersByTime(30_000);
    });

  it('saat sınırları geçince rozetler yeni paket gelmeden doğru satıra taşınır; eşit başlangıçta tek Sıradaki', async () => {
    await kurSaat({ gun: '2027-01-15', takvim, sayilar }, '08:30');
    expect(rozetler('Sabah toplantı')).toEqual(['Sıradaki']);
    expect(rozetler('Öğle yemeği')).toEqual([]);
    await ilerle('09:00', -1);
    expect(rozetler('Sabah toplantı')).toEqual(['Sıradaki']);
    await ilerle('09:00');
    expect(rozetler('Sabah toplantı')).toEqual(['Şu an']);
    expect(rozetler('Öğle yemeği')).toEqual(['Sıradaki']);
    expect(rozetler('Öğle ikizi')).toEqual([]);
    expect(screen.getAllByText('Sıradaki', { selector: '.t-rozet' })).toHaveLength(1);
    await ilerle('10:00', -1);
    expect(rozetler('Sabah toplantı')).toEqual(['Şu an']);
    await ilerle('10:00');
    expect(rozetler('Sabah toplantı')).toEqual([]);
    expect(rozetler('Öğle yemeği')).toEqual(['Sıradaki']);
    await ilerle('12:00');
    expect(rozetler('Öğle yemeği')).toEqual(['Şu an']);
    expect(rozetler('Öğle ikizi')).toEqual(['Şu an']);
    expect(screen.queryByText('Sıradaki', { selector: '.t-rozet' })).toBeNull();
    await ilerle('14:00');
    expect(screen.queryByText(/^(Şu an|Sıradaki)$/, { selector: '.t-rozet' })).toBeNull();
    expect(rozetler('Tüm gün iş')).toEqual([]);
  });

  it('dünkü pakette rozet çıkmaz; tüm gün etkinliği seçilmez; hassas başlık Etkinlik kalır', async () => {
    await kurSaat({ gun: '2027-01-14', takvim, sayilar }, '09:30');
    expect(screen.queryByText(/^(Şu an|Sıradaki)$/, { selector: '.t-rozet' })).toBeNull();
    cleanup();
    const istemci = await kur();
    const ozel = et('o', 'Gizli randevu', '09:00', '10:00', { sinif: 'ozel' });
    uygula(istemci, bugunPaketi(0, { gun: '2027-01-15', takvim: [ozel, takvim[3]!], sayilar }), {
      mac: { cevrimici: false, sonGorulme: Date.now() - 20 * 60_000 },
      kayit: { acik: false, sonKapali: Date.now() - 16 * 60_000 },
    });
    cizim(istemci, createElement(Bugun));
    expect(screen.queryByText('Gizli randevu')).toBeNull();
    expect(satir('Etkinlik').textContent).toContain('Şu an');
    expect(screen.getAllByText(/^(Şu an|Sıradaki)$/, { selector: '.t-rozet' })).toHaveLength(1);
  });
});

describe('Bugün: vadeler', () => {
  const v = (id: string, tarih: string, ek: Record<string, unknown> = {}) => ({
    sinif: 'is' as const, id, tarih, baslik: `Ödeme ${id}`, tutar: '100 TL', ...ek,
  });
  const sayilar = { hatirlatma: 0, yapilacak: 0, takvim: 1, vade: 4 };
  const grup = (ad: string): HTMLElement => {
    const basliklar = screen.getAllByRole('heading', { level: 4, name: ad });
    return basliklar[basliklar.length - 1]!.parentElement as HTMLElement;
  };

  it('karışık sıradaki vadeler doğru grupta ve tarihe göre sıralı görünür; boş grup yok', async () => {
    const istemci = await kur();
    // Telefon günü paket günüyle aynı: gerçek saat 15 Ocak'ı geçince de 'b' Bugün'de kalır.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(an('2027-01-15T10:00:00'));
    const vadeler = [v('y2', '2027-01-20'), v('b', '2027-01-15'), v('y1', '2027-01-17'), v('g', '2027-01-10')];
    uygula(istemci, bugunPaketi(0, { vadeler, sayilar }), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Gecikti', 'Bugün', 'Yaklaşan']);
    expect(within(grup('Gecikti')).getByText('Ödeme g')).toBeTruthy();
    expect(within(grup('Bugün')).getByText('Ödeme b')).toBeTruthy();
    const yaklasan = Array.from(grup('Yaklaşan').querySelectorAll('li')).map((l) => l.textContent);
    expect(yaklasan[0]).toContain('Ödeme y1');
    expect(yaklasan[1]).toContain('Ödeme y2');
  });

  it('23.59 -> 00.01: bugünün ödemesi Gecikti, yarınki Bugün olur; paket günü okunur', async () => {
    const istemci = await kur();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(an('2027-01-15T23:59:00'));
    uygula(istemci, bugunPaketi(0, { vadeler: [v('b', '2027-01-15'), v('y', '2027-01-16')], sayilar }), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
    expect(within(grup('Bugün')).getByText('Ödeme b')).toBeTruthy();
    expect(within(grup('Yaklaşan')).getByText('Ödeme y')).toBeTruthy();
    await act(async () => {
      vi.setSystemTime(an('2027-01-16T00:01:00'));
      vi.advanceTimersByTime(30_000);
    });
    expect(within(grup('Gecikti')).getByText('Ödeme b')).toBeTruthy();
    expect(within(grup('Bugün')).getByText('Ödeme y')).toBeTruthy();
    expect(screen.getByText(/^Vadeler 15 Ocak tarihli pakete aittir/)).toBeTruthy();
  });

  it('hassas görünürlük kapalıyken özel başlık ve tutar DOM’a girmez', async () => {
    const istemci = await kur();
    const o = v('o', '2027-01-14', { sinif: 'ozel', baslik: 'Gizli kira', tutar: '9999 TL' });
    uygula(istemci, bugunPaketi(0, { vadeler: [o], sayilar }), {
      mac: { cevrimici: false, sonGorulme: Date.now() - 20 * 60_000 },
      kayit: { acik: false, sonKapali: Date.now() - 16 * 60_000 },
    });
    cizim(istemci, createElement(Bugun));
    expect(screen.queryByText('Gizli kira')).toBeNull();
    expect(screen.queryByText('9999 TL')).toBeNull();
    expect(screen.getByText('Ödeme')).toBeTruthy();
  });
});

describe('Bugün: rutinler', () => {
  it('telafi_bekliyor Türkçe etiketle gösterilir', async () => {
    const istemci = await kur();
    uygula(istemci, bugunPaketi(0, { rutinler: [{ id: 'r1', durum: 'telafi_bekliyor' }] }), MAC_ACIK);
    cizim(istemci, createElement(Bugun));
    expect(screen.getByText(/Telafi bekliyor/)).toBeTruthy();
    expect(screen.queryByText(/telafi_bekliyor/)).toBeNull();
  });
});
