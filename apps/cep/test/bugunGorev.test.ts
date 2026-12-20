// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MacYuk } from '@ofis/mobil-protokol';
import { macYukUygula, type CepAnlik } from '../src/cekirdek/durum.js';
import { CepSaglayici, type TarayiciYuzeyi } from '../src/bilesenler/CepBaglami.js';
import { CepIstemcisi } from '../src/bilesenler/CepIstemcisi.js';
import { Bugun } from '../src/ekranlar/Bugun.js';
import { bugunPaketi, ElleSaat, eslenmisDepo, macKur, ROLE, SahteRole, SahteWs } from './sahte.js';

const tarayici: TarayiciYuzeyi = { bildirimIzni: () => 'granted', bildirimIzniIste: async () => 'granted', swKaydi: async () => null };
const MAC_ACIK: Partial<CepAnlik> = { mac: { cevrimici: true, sonGorulme: null } };

async function kur() {
  const e = await eslenmisDepo(await macKur());
  return new CepIstemcisi({ depo: e.depo, fetch: new SahteRole().fetch, wsFabrikasi: (u) => new SahteWs(u), zaman: new ElleSaat(), saat: () => Date.now(), kok: ROLE });
}
function uygula(istemci: CepIstemcisi, yuk: MacYuk, ek: Partial<CepAnlik> = MAC_ACIK): void {
  istemci.durum.guncelle((a) => ({ ...(macYukUygula(a, yuk, Date.now())?.anlik ?? a), hazir: true, eslesme: 'etkin', ...ek }));
}
function cizim(istemci: CepIstemcisi, govde: ReactElement) {
  const gezinme = { ekran: 'bugun' as const, taslak: null, git: vi.fn() };
  return render(createElement(CepSaglayici, { istemci, gezinme, tarayici, children: govde }));
}
const oge = (id: string, kaynak: 'google' | 'apple' | 'yerel', ek: Record<string, unknown> = {}) =>
  ({ sinif: 'is' as const, id, kaynak, baslik: `Öğe ${id}`, vade: null, revizyon: kaynak === 'yerel' ? 1 : null, tamamlanabilir: kaynak !== 'apple', ...ek });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Bugün: Google görevi', () => {
  it('tamamlanabilir Google görevinde Tamamla görünür ve gorevId ile çağrılır; Yarına yok', async () => {
    const istemci = await kur();
    const casus = vi.spyOn(istemci, 'gorevTamamla').mockResolvedValue('i1');
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [oge('g:abc', 'google')] }));
    cizim(istemci, createElement(Bugun));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Tamamla/ }));
      fireEvent.click(screen.getByRole('button', { name: /Tamamla/ }));
    });
    expect(casus.mock.calls).toEqual([['g:abc']]);
    expect(screen.queryByRole('button', { name: 'Yarına' })).toBeNull();
  });

  it('Apple ve tamamlanamaz Google görevinde Tamamla yok', async () => {
    const istemci = await kur();
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [oge('a1', 'apple'), oge('g:x', 'google', { tamamlanabilir: false })] }));
    cizim(istemci, createElement(Bugun));
    expect(screen.queryByRole('button', { name: /Tamamla/ })).toBeNull();
  });

  it('ret sonucu rozetle görünür ve düğme yeniden etkinleşir', async () => {
    const istemci = await kur();
    vi.spyOn(istemci, 'gorevTamamla').mockResolvedValue('i2');
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [oge('g:abc', 'google')] }));
    cizim(istemci, createElement(Bugun));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Tamamla/ })); });
    act(() => istemci.durum.guncelle((a) => ({ ...a, islemler: { ...a.islemler, i2: { tur: 'gorev.tamamla', durum: 'ret', kod: 'google_yazma_izni', zaman: 1 } } })));
    expect(screen.getByText(/Google yazma izni yok/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Tamamla/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('Bugün: görev ekle', () => {
  it('başlık ve gün doğru gönderilir, alanlar temizlenir', async () => {
    const istemci = await kur();
    const casus = vi.spyOn(istemci, 'gorevEkle').mockResolvedValue('i3');
    uygula(istemci, bugunPaketi(0));
    cizim(istemci, createElement(Bugun));
    fireEvent.change(screen.getByLabelText('Yeni görev'), { target: { value: '  Süt al  ' } });
    fireEvent.change(screen.getByLabelText(/Gün/), { target: { value: '2027-01-20' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Görev ekle/ })); });
    expect(casus.mock.calls).toEqual([['Süt al', '2027-01-20']]);
    expect((screen.getByLabelText('Yeni görev') as HTMLInputElement).value).toBe('');
  });

  it('boş başlıkta göndermez', async () => {
    const istemci = await kur();
    const casus = vi.spyOn(istemci, 'gorevEkle').mockResolvedValue('i4');
    uygula(istemci, bugunPaketi(0));
    cizim(istemci, createElement(Bugun));
    fireEvent.change(screen.getByLabelText('Yeni görev'), { target: { value: '   ' } });
    const dugme = screen.getByRole('button', { name: /Görev ekle/ }) as HTMLButtonElement;
    expect(dugme.disabled).toBe(true);
    await act(async () => { fireEvent.submit(dugme.closest('form')!); });
    expect(casus).not.toHaveBeenCalled();
  });

  it('kasa kilitliyken devre dışıdır', async () => {
    const istemci = await kur();
    uygula(istemci, bugunPaketi(0, { kasa: 'kilitli' }));
    cizim(istemci, createElement(Bugun));
    expect((screen.getByLabelText('Yeni görev') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Görev ekle/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Bugün: Google görevi düzenle, sil, geri al', () => {
  const gun = (s: string) => Date.parse(`${s}T00:00:00+03:00`);

  it('satıra dokununca alan açılır; yalnız değişen alanlar gider; boş not ve gün temizler', async () => {
    const istemci = await kur();
    const casus = vi.spyOn(istemci, 'gorevGuncelle').mockResolvedValue('d1');
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [oge('g:abc', 'google', { vade: gun('2027-01-20'), not: 'eski not', notUzun: false })] }));
    cizim(istemci, createElement(Bugun));
    fireEvent.click(screen.getByRole('button', { name: /Öğe g:abc/ }));
    expect((screen.getByLabelText('Başlık') as HTMLInputElement).value).toBe('Öğe g:abc');
    expect((screen.getByLabelText('Not') as HTMLTextAreaElement).value).toBe('eski not');
    expect((screen.getByRole('button', { name: /Kaydet/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Başlık'), { target: { value: ' Yeni ad ' } });
    fireEvent.change(screen.getByLabelText('Not'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(/Gün \(boş/), { target: { value: '' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Kaydet/ })); });
    expect(casus.mock.calls).toEqual([['g:abc', { baslik: 'Yeni ad', not: null, vadeGun: null }]]);
    expect(screen.queryByLabelText('Başlık')).toBeNull();
  });

  it('uzun notta not alanı yok; eski pakette (notUzun yok) not alanı gösterilmez', async () => {
    const istemci = await kur();
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [oge('g:u', 'google', { notUzun: true }), oge('g:e', 'google')] }));
    cizim(istemci, createElement(Bugun));
    fireEvent.click(screen.getByRole('button', { name: /Öğe g:u/ }));
    expect(screen.queryByLabelText('Not')).toBeNull();
    expect(screen.getByText(/Mac’te düzenlenir/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Öğe g:e/ }));
    expect(screen.getAllByLabelText('Başlık')).toHaveLength(2);
    expect(screen.queryByLabelText('Not')).toBeNull();
  });

  it('hassas sınıfta not gizli kalır ve gönderilmez; açık formdaki fark açılış görüntüsüne göredir', async () => {
    const istemci = await kur();
    const casus = vi.spyOn(istemci, 'gorevGuncelle').mockResolvedValue('h1');
    const kapali = { mac: { cevrimici: false, sonGorulme: null } };
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [oge('g:oz', 'google', { sinif: 'ozel', not: 'GIZLI', notUzun: false, vade: Date.parse('2027-01-20T00:00:00+03:00') })] }), kapali);
    cizim(istemci, createElement(Bugun));
    fireEvent.click(screen.getByRole('button', { name: /ayrıntı gizli/ }));
    expect(screen.queryByLabelText('Not')).toBeNull();
    expect(screen.queryByText('GIZLI')).toBeNull();
    // Form açıkken paket tazelenir (Mac'te gün değişti): yalnız başlık değişikliği gider.
    uygula(istemci, bugunPaketi(1, { yapilacaklar: [oge('g:oz', 'google', { sinif: 'ozel', not: 'GIZLI', notUzun: false, vade: Date.parse('2027-02-01T00:00:00+03:00') })] }), kapali);
    fireEvent.change(screen.getByLabelText('Başlık'), { target: { value: 'Yeni' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Kaydet/ })); });
    expect(casus.mock.calls).toEqual([['g:oz', { baslik: 'Yeni' }]]);
  });

  it('sil iki adımlıdır', async () => {
    const istemci = await kur();
    const casus = vi.spyOn(istemci, 'gorevSil').mockResolvedValue('s1');
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [oge('g:abc', 'google')] }));
    cizim(istemci, createElement(Bugun));
    fireEvent.click(screen.getByRole('button', { name: /Öğe g:abc/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Sil' }));
    expect(casus).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Evet, sil' })); });
    expect(casus.mock.calls).toEqual([['g:abc']]);
  });

  it('bugün tamamlananlar ayrı bölümde; Geri al tamamlandi:false gönderir ve sayılmaz', async () => {
    const istemci = await kur();
    const casus = vi.spyOn(istemci, 'gorevGuncelle').mockResolvedValue('g1');
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [oge('g:bitti', 'google', { tamamlandi: true })] }));
    cizim(istemci, createElement(Bugun));
    expect(screen.getByText('Bugün tamamlananlar')).toBeTruthy();
    expect(screen.getByText('Bugün için yapılacak yok.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Tamamla/ })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Geri al' })); });
    expect(casus.mock.calls).toEqual([['g:bitti', { tamamlandi: false }]]);
    expect((screen.getByRole('button', { name: 'Geri al' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('salt okunur Google görevi yeniden bağlama ipucu gösterir, düzenlenemez', async () => {
    const istemci = await kur();
    uygula(istemci, bugunPaketi(0, { yapilacaklar: [oge('g:x', 'google', { tamamlanabilir: false })] }));
    cizim(istemci, createElement(Bugun));
    expect(screen.getByText(/Mac’te Google’ı yeniden bağla/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Öğe g:x/ })).toBeNull();
  });
});
