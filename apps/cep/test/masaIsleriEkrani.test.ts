// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MacYuk, MasaIsi } from '@ofis/mobil-protokol';
import { isKartiEkle, macYukUygula, type CepAnlik } from '../src/cekirdek/durum.js';
import { CepSaglayici, type TarayiciYuzeyi } from '../src/bilesenler/CepBaglami.js';
import { CepIstemcisi } from '../src/bilesenler/CepIstemcisi.js';
import { KotaOzeti } from '../src/bilesenler/KotaOzeti.js';
import { Gorevler } from '../src/ekranlar/Gorevler.js';
import { ElleSaat, eslenmisDepo, jsonYanit, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

const tarayici: TarayiciYuzeyi = { bildirimIzni: () => 'granted', bildirimIzniIste: async () => 'granted', swKaydi: async () => null };

async function kur() {
  const role = new SahteRole().yol('POST', '/v1/zarf', (i) => jsonYanit({ alindi: (JSON.parse(i.govde) as { id: string }).id }));
  const e = await eslenmisDepo(await macKur());
  const istemci = new CepIstemcisi({
    depo: e.depo, fetch: role.fetch, wsFabrikasi: (u) => new SahteWs(u), zaman: new ElleSaat(), saat: () => Date.now(), kok: ROLE,
  });
  return istemci;
}

function uygula(istemci: CepIstemcisi, yuk: MacYuk, ek: Partial<CepAnlik> = {}): void {
  istemci.durum.guncelle((a) => ({ ...(macYukUygula(a, yuk, Date.now())?.anlik ?? a), hazir: true, eslesme: 'etkin', ...ek }));
}

const is = (gorevId: string, ek: Partial<MasaIsi> = {}): MasaIsi => ({ gorevId, asama: 'calisiyor', gizli: false, baslik: 'Rapor hazırla', olusturuldu: 1, guncellendi: Date.now(), ...ek });
const liste = (...isler: MasaIsi[]): MacYuk => ({ tur: 'is.liste', modRev: 0, rev: 1, isler });
const OTURUM: Partial<CepAnlik> = { oturum: { durum: 'acik', bitis: null } };

function cizim(istemci: CepIstemcisi, govde: ReactElement) {
  const gezinme = { ekran: 'gorevler' as const, taslak: null, git: vi.fn() };
  return render(createElement(CepSaglayici, { istemci, gezinme, tarayici, children: govde }));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Açılır satırı başlığıyla açar (aynı anda tek satır açık kalır). */
function satirAc(ad: string | RegExp): void {
  fireEvent.click(screen.getByRole('button', { name: ad, expanded: false }));
}

describe('Masaüstü işleri', () => {
  it('kart çizilir: başlık, durum rozeti; liste boşken gün grubu yok ve "Görev yok."', async () => {
    const istemci = await kur();
    uygula(istemci, liste());
    cizim(istemci, createElement(Gorevler));
    expect(screen.getByText('Görev yok.')).toBeTruthy();
    expect(screen.queryByText(/^Bugün/)).toBeNull();
    act(() => uygula(istemci, { ...(liste(is('g1', { projeId: 'acme' }))) as Extract<MacYuk, { tur: 'is.liste' }>, rev: 2 }));
    expect(screen.getByText('Bugün (1)')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Rapor hazırla/ })).toBeTruthy();
    expect(screen.getByText('Çalışıyor')).toBeTruthy();
    expect(screen.queryByText('Görev yok.')).toBeNull();
  });

  it('satır tek satırlık özettir; dokununca açılır, başkası açılınca kapanır (aria-expanded)', async () => {
    const istemci = await kur();
    istemci.durum.guncelle((a) => isKartiEkle(isKartiEkle(a,
      { islemId: 'a'.repeat(22), metin: 'Birinci iş', durum: 'bitti', gorevId: 'g-1', olaylar: [], olusturuldu: 1, guncellendi: 1 }),
      { islemId: 'b'.repeat(22), metin: 'İkinci iş', durum: 'bitti', gorevId: 'g-2', olaylar: [], olusturuldu: 2, guncellendi: 2 }));
    cizim(istemci, createElement(Gorevler));
    expect(screen.queryByRole('textbox', { name: 'Yanıt yaz' })).toBeNull();
    satirAc(/Birinci iş/);
    expect(screen.getByRole('button', { name: /Birinci iş/ }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Yanıt yaz' })).toBeTruthy();
    satirAc(/İkinci iş/);
    expect(screen.getByRole('button', { name: /Birinci iş/ }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getAllByRole('textbox', { name: 'Yanıt yaz' })).toHaveLength(1);
  });

  it('gizli masa kartı açılınca da sonuç ve çalışan ayrıntısı çizilmez', async () => {
    const istemci = await kur();
    uygula(istemci, liste(is('g1', { gizli: true, asama: 'bitti', ozet: 'GIZLI-SONUC', adimlar: [{ calisanId: 'gizli-calisan', durum: 'bitti' }] })), OTURUM);
    const { container } = cizim(istemci, createElement(Gorevler));
    fireEvent.click(screen.getByRole('button', { name: /içerik gizli/ }));
    expect(container.textContent).not.toContain('GIZLI-SONUC');
    expect(container.textContent).not.toContain('gizli-calisan');
  });

  it('başka satır açılıp kapanınca yazılmış yanıt taslağı korunur', async () => {
    const istemci = await kur();
    uygula(istemci, liste(is('g1', { asama: 'bitti', baslik: 'Alfa' }), is('g2', { asama: 'bitti', baslik: 'Beta' })), OTURUM);
    cizim(istemci, createElement(Gorevler));
    satirAc(/Alfa/);
    fireEvent.change(screen.getByRole('textbox', { name: 'Yanıt yaz' }), { target: { value: 'taslak metin' } });
    satirAc(/Beta/);
    satirAc(/Alfa/);
    expect((screen.getByRole('textbox', { name: 'Yanıt yaz' }) as HTMLTextAreaElement).value).toBe('taslak metin');
  });

  it('onay bekleyen iş varsayılan açık gelir', async () => {
    const istemci = await kur();
    istemci.durum.guncelle((a) => isKartiEkle(a,
      { islemId: 'a'.repeat(22), metin: 'Onaylı iş', durum: 'onay_bekliyor', gorevId: 'g-1', olaylar: [], olusturuldu: 1, guncellendi: 1 }));
    cizim(istemci, createElement(Gorevler));
    expect(screen.getByRole('button', { name: /Onaylı iş/ }).getAttribute('aria-expanded')).toBe('true');
  });

  it('gizli kartta başlık, yanıt formu ve yönlendirme yok; Durdur var', async () => {
    const istemci = await kur();
    uygula(istemci, liste(is('g1', { gizli: true, asama: 'calisiyor' }), is('g2', { gizli: true, asama: 'bitti' })), OTURUM);
    const { container } = cizim(istemci, createElement(Gorevler));
    expect(container.textContent).not.toContain('Rapor hazırla');
    expect(screen.getAllByText('Masaüstü görevi (içerik gizli)')).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: /içerik gizli/ })[0]!);
    expect(screen.queryByLabelText('Yanıt yaz')).toBeNull();
    expect(screen.queryByText('Durdur ve yönlendir')).toBeNull();
    expect(screen.getAllByRole('button', { name: /Durdur/ })).toHaveLength(1);
    fireEvent.click(screen.getAllByRole('button', { name: /içerik gizli/, expanded: false })[0]!);
    expect(screen.queryByLabelText('Yanıt yaz')).toBeNull();
    expect(screen.queryByRole('button', { name: /Durdur/ })).toBeNull();
  });

  it("telefon işi: Mac'te planlanmış (gorevId'li) iş durdurulur, henüz Mac'e ulaşmamış iş kuyruktan iptal edilir", async () => {
    const istemci = await kur();
    uygula(istemci, liste());
    act(() => istemci.durum.guncelle((a) => isKartiEkle(isKartiEkle(a,
      { islemId: 'p'.repeat(22), gorevId: 'g9', metin: 'Planlı iş', durum: 'planlandi', olaylar: [], olusturuldu: 1, guncellendi: 1 }),
      { islemId: 'r'.repeat(22), metin: 'Rölede iş', durum: 'rolede', olaylar: [], olusturuldu: 2, guncellendi: 2 })));
    cizim(istemci, createElement(Gorevler));
    satirAc(/Planlı iş/);
    expect(screen.getAllByRole('button', { name: /^Durdur$/ })).toHaveLength(1);
    satirAc(/Rölede iş/);
    expect(screen.getAllByRole('button', { name: /Kuyruktan iptal et/ })).toHaveLength(1);
  });

  it("gorevId'li mac_aldi kartı kuyruktan iptal göstermez, Durdur gösterir", async () => {
    const istemci = await kur();
    uygula(istemci, liste());
    act(() => istemci.durum.guncelle((a) => isKartiEkle(a,
      { islemId: 'm'.repeat(22), gorevId: 'g8', metin: 'Alınan iş', durum: 'mac_aldi', olaylar: [], olusturuldu: 1, guncellendi: Date.now() })));
    cizim(istemci, createElement(Gorevler));
    satirAc(/Alınan iş/);
    expect(screen.queryByRole('button', { name: /Kuyruktan iptal et/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Durdur$/ })).toHaveLength(1);
  });

  it('biten telefon işi kendi gününde, süren iş Bugün\'de: baştan gönder, listeden kaldır ve toplu temizle', async () => {
    const istemci = await kur();
    uygula(istemci, liste());
    act(() => istemci.durum.guncelle((a) => isKartiEkle(isKartiEkle(a,
      { islemId: 'b'.repeat(22), gorevId: 'g7', terminal: true, kod: 'terminal_kapandi', metin: 'Biten iş', durum: 'bitti', olaylar: [], olusturuldu: 1, guncellendi: 1 }),
      { islemId: 's'.repeat(22), gorevId: 'g6', metin: 'Süren iş', durum: 'calisiyor', olaylar: [], olusturuldu: 2, guncellendi: 2 })));
    cizim(istemci, createElement(Gorevler));
    expect(screen.getByText('Bugün (1)')).toBeTruthy();
    // Biten iş (1970) kendi tarih grubunda; temizle düğmesi yalnız biten telefon işini sayar.
    expect(screen.getByText(/^(1 Ocak 1970 Perşembe|31 Aralık 1969 Çarşamba) \(1\)$/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Bitenleri temizle \(1\)/ })).toBeTruthy();
    satirAc(/Biten iş/);
    expect(screen.getByText(/Terminal oturumu kapandı/)).toBeTruthy();
    expect(screen.getByLabelText('Aynı terminalde devam et')).toBeTruthy();
    const gonder = vi.spyOn(istemci, 'isGonder').mockResolvedValue('x'.repeat(22));
    fireEvent.click(screen.getByRole('button', { name: /Baştan yeniden gönder/ }));
    expect(gonder).toHaveBeenCalledWith(expect.objectContaining({ metin: 'Biten iş', kaynak: 'elle' }));
    fireEvent.click(screen.getByRole('button', { name: /Bitenleri temizle \(1\)/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Evet, 1 işi kaldır/ })); });
    expect(istemci.anlik().isler.map((k) => k.metin)).toEqual(['Süren iş']);
    expect(screen.queryByText(/Bitenleri temizle/)).toBeNull();
  });

  it('Durdur iki adımda isDurdur çağırır', async () => {
    const istemci = await kur();
    uygula(istemci, liste(is('g1')));
    cizim(istemci, createElement(Gorevler));
    satirAc(/Rapor hazırla/);
    const durdur = vi.spyOn(istemci, 'isDurdur');
    fireEvent.click(screen.getByRole('button', { name: /^Durdur$/ }));
    expect(durdur).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Evet, durdur/ }));
      await durdur.mock.results[0]?.value;
    });
    expect(durdur).toHaveBeenCalledTimes(1);
    expect(durdur).toHaveBeenCalledWith('g1');
  });

  it('PIN oturumu kapalıyken de yanıt formu açık; yanıt masaYanitla’ya gider', async () => {
    const istemci = await kur();
    uygula(istemci, liste(is('g1', { asama: 'bitti', ozet: 'Bitti' })));
    cizim(istemci, createElement(Gorevler));
    satirAc(/Rapor hazırla/);
    expect(screen.queryByLabelText('Mac PIN’i')).toBeNull();
    const yanitla = vi.spyOn(istemci, 'masaYanitla');
    fireEvent.change(screen.getByLabelText('Yanıt yaz'), { target: { value: 'Devam et' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Gönder, devam etsin/ }));
      await yanitla.mock.results[0]?.value;
    });
    expect(yanitla).toHaveBeenCalledWith('g1', 'Devam et');
    expect(screen.getByText(/Devam et/)).toBeTruthy();
  });

  it('Terminalde yeni görev ver: süren işi durdurur, aynı projede terminale iş gönderir', async () => {
    const istemci = await kur();
    uygula(istemci, liste(is('g1', { projeId: 'acme' })));
    cizim(istemci, createElement(Gorevler));
    satirAc(/Rapor hazırla/);
    const D = 'd'.repeat(22);
    const durdur = vi.spyOn(istemci, 'isDurdur').mockResolvedValue(D);
    const gonder = vi.spyOn(istemci, 'isGonder').mockResolvedValue('x'.repeat(22));
    fireEvent.click(screen.getByRole('button', { name: /Terminalde yeni görev ver/ }));
    expect(gonder).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Evet, durdur ve terminalde ver/ })); });
    expect(durdur).toHaveBeenCalledWith('g1');
    // Mac durdurmayı kabul etti ama iş listede hâlâ sürüyor: gönderilmez.
    act(() => istemci.durum.guncelle((a) => ({ ...a, islemler: { ...a.islemler, [D]: { tur: 'is.durdur', durum: 'tamam', zaman: 1 } } })));
    expect(gonder).not.toHaveBeenCalled();
    expect(screen.getByText(/durunca terminale gönderilecek/)).toBeTruthy();
    await act(async () => { uygula(istemci, { ...(liste(is('g1', { projeId: 'acme', asama: 'iptal' }))) as Extract<MacYuk, { tur: 'is.liste' }>, rev: 2 }); });
    expect(gonder).toHaveBeenCalledWith({ metin: 'Masaüstünde verilen göreve terminalde devam et: Rapor hazırla', kaynak: 'elle', projeId: 'acme' });
    expect(screen.getByText(/Terminale yeni görev olarak gönderildi/)).toBeTruthy();
  });

  it('Terminalde yeni görev ver: Mac durdurmayı reddederse terminale gönderilmez', async () => {
    const istemci = await kur();
    uygula(istemci, liste(is('g1')));
    cizim(istemci, createElement(Gorevler));
    satirAc(/Rapor hazırla/);
    const D = 'e'.repeat(22);
    vi.spyOn(istemci, 'isDurdur').mockResolvedValue(D);
    const gonder = vi.spyOn(istemci, 'isGonder').mockResolvedValue('x'.repeat(22));
    fireEvent.click(screen.getByRole('button', { name: /Terminalde yeni görev ver/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Evet, durdur ve terminalde ver/ })); });
    act(() => istemci.durum.guncelle((a) => ({ ...a, islemler: { ...a.islemler, [D]: { tur: 'is.durdur', durum: 'ret', kod: 'surdurulemez', zaman: 1 } } })));
    expect(gonder).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Görev durdurulamadı');
  });

  it('kayıt modu açıkken yanıt alanı devre dışı', async () => {
    const istemci = await kur();
    uygula(istemci, liste(is('g1', { asama: 'bitti' })), { ...OTURUM, kayit: { acik: true, sonKapali: null } });
    cizim(istemci, createElement(Gorevler));
    satirAc(/Rapor hazırla/);
    expect(screen.getByLabelText('Yanıt yaz').matches(':disabled')).toBe(true);
  });
});

describe('Kota özeti', () => {
  it('kota null iken boş; doluysa hesap, yüzde ve eski veri notu', async () => {
    const istemci = await kur();
    const { container } = cizim(istemci, createElement(KotaOzeti));
    expect(container.innerHTML).toBe('');
    act(() => uygula(istemci, {
      tur: 'kota.ozet', modRev: 0, rev: 1, guncellendi: Date.now(),
      hesaplar: [{ id: 'claude-1', saglayici: 'claude', saglik: 'iyi', limitBitis: null, bayat: true, pencereler: [{ ad: '5s', kullanim: 0.42, sifirlanma: Date.now() + 3600_000 }] }],
    }));
    expect(screen.getByText('Kota')).toBeTruthy();
    expect(screen.getByText('Claude 1')).toBeTruthy();
    expect(screen.getByText('%42')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: 'Claude 1 5s kullanımı' })).toBeTruthy();
    expect(screen.getByText(/Eski veri/)).toBeTruthy();
  });
});
