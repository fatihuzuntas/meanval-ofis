// Cep terminal ekranı köprüsü: terminal.ekran.iste ekran yükü + tamam, terminal.tus tuşu yazar, terminal.kapat sonlandırır; kayıt modu,
// kayıtsız termId, bayrak, kurtarma ve çevrimdışı tuş reddi.
import type { TelYuk } from '@ofis/mobil-protokol';
import { TerminalEkranYukuSemasi } from '@ofis/mobil-protokol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import type { IslemBaglami } from '../../src/mobil/gelen.js';
import { TERMINAL_EKRAN_GONDER } from '../../src/mobil/terminalIsleri.js';
import { terminalYonlendirmeKur } from '../../src/mobil/terminalYonlendirme.js';
import type { TerminalTusu } from '@ofis/mobil-protokol';

const TERM_ID = '11111111-1111-4111-8111-111111111111';
const ISLEM_ID = 'abcdefghijklmnopqrstuv';
const b: IslemBaglami = { cihazId: 'telefon', zaman: 123, cevrimdisi: false };
const iste = { tur: 'terminal.ekran.iste', islemId: ISLEM_ID, gorevId: TERM_ID } as const satisfies TelYuk;
const kapat = { tur: 'terminal.kapat', islemId: ISLEM_ID, gorevId: TERM_ID } as const satisfies TelYuk;
const tus = (t: TerminalTusu) => ({ tur: 'terminal.tus', islemId: ISLEM_ID, gorevId: TERM_ID, tus: t }) as const satisfies TelYuk;

function kur() {
  const kayitModu = { acik: false, rev: 7 };
  const kapi = {
    isVer: vi.fn(), mesaj: vi.fn(), durdur: vi.fn(),
    kayitli: vi.fn((termId: string) => termId === TERM_ID),
    sonradanAcildi: vi.fn(() => false),
    ekran: vi.fn(async () => ({ satirlar: ['Do you trust this folder?', '❯ 1. Yes'], sutun: 120, imlecSatir: 1 }) as
      { satirlar: string[]; sutun: number; imlecSatir?: number } | undefined),
    tus: vi.fn<(termId: string, t: TerminalTusu) => Promise<{ ok: boolean }>>(async () => ({ ok: true })),
    kapat: vi.fn<(termId: string) => { ok: boolean }>(() => ({ ok: true })),
  };
  const kopru = terminalYonlendirmeKur({
    kapi, etkin: () => null, kimlik: { coz: (_t, id) => id }, kayitModu, ekler: null,
    depo: { gelenYetkili: vi.fn() }, yetkili: vi.fn(() => false), saat: () => 5000,
  });
  return { kopru, kapi, kayitModu };
}

afterEach(() => { TERMINAL_EKRAN_GONDER.acik = true; });

describe('Cep terminal ekranı', () => {
  it('ekran isteği şemaya uyan ekran yükü ve tamam döner; Mac PIN oturumu istemez', async () => {
    const k = kur();
    const r = await k.kopru.ekran(iste, b);
    expect(r.sonuc).toEqual({ durum: 'tamam', gorevId: TERM_ID });
    expect(r.ekran).toEqual({
      tur: 'terminal.ekran', modRev: 7, termId: TERM_ID, satirlar: ['Do you trust this folder?', '❯ 1. Yes'], sutun: 120, imlecSatir: 1, zaman: 5000,
    });
    expect(TerminalEkranYukuSemasi.safeParse(r.ekran).success).toBe(true);
    // Ekran isteği tekrar edilebilir (kurtarma/çevrimdışı engel değil).
    expect((await k.kopru.ekran(iste, { ...b, cevrimdisi: true, kurtarma: { alindi: 1, yetkili: false } })).sonuc.durum).toBe('tamam');
  });

  it('ayna yoksa (terminal bitti) ret, ekran yükü yok', async () => {
    const k = kur();
    k.kapi.ekran.mockResolvedValueOnce(undefined);
    expect(await k.kopru.ekran(iste, b)).toEqual({ sonuc: { durum: 'ret', kod: 'surdurulemez', mesaj: 'Terminal çalışmıyor.' } });
  });

  it.each(['enter', 'esc', 'yukari', '1'] as const)('%s tuşu kapıya geçer', async (t) => {
    const k = kur();
    expect(await k.kopru.ekran(tus(t), b)).toEqual({ sonuc: { durum: 'tamam', gorevId: TERM_ID } });
    expect(k.kapi.tus).toHaveBeenCalledWith(TERM_ID, t);
    expect(k.kapi.ekran).not.toHaveBeenCalled();
  });

  it('canlı olmayan terminale tuş ret', async () => {
    const k = kur();
    k.kapi.tus.mockResolvedValueOnce({ ok: false });
    expect((await k.kopru.ekran(tus('enter'), b)).sonuc).toMatchObject({ durum: 'ret', kod: 'surdurulemez' });
  });

  it('kayıt modu ve kayıtsız termId reddedilir; kapı çağrılmaz', async () => {
    const k = kur();
    k.kayitModu.acik = true;
    expect((await k.kopru.ekran(iste, b)).sonuc).toEqual({ durum: 'ret', kod: 'kayit_modu' });
    expect((await k.kopru.ekran(tus('enter'), b)).sonuc).toEqual({ durum: 'ret', kod: 'kayit_modu' });
    k.kayitModu.acik = false;
    const baska = '22222222-2222-4222-8222-222222222222';
    expect((await k.kopru.ekran({ ...iste, gorevId: baska }, b)).sonuc).toEqual({ durum: 'ret', kod: 'gorev_yok' });
    expect((await k.kopru.ekran({ ...tus('enter'), gorevId: baska }, b)).sonuc).toEqual({ durum: 'ret', kod: 'gorev_yok' });
    expect((await k.kopru.ekran({ ...kapat, gorevId: baska }, b)).sonuc).toEqual({ durum: 'ret', kod: 'gorev_yok' });
    k.kayitModu.acik = true;
    expect((await k.kopru.ekran(kapat, b)).sonuc).toEqual({ durum: 'ret', kod: 'kayit_modu' });
    expect(k.kapi.ekran).not.toHaveBeenCalled();
    expect(k.kapi.tus).not.toHaveBeenCalled();
    expect(k.kapi.kapat).not.toHaveBeenCalled();
  });

  it('sonlandırma kapıya gider; canlı değilse ret, kurtarmada yinelenmez, çevrimdışı gelse de uygulanır', async () => {
    const k = kur();
    expect((await k.kopru.ekran(kapat, b)).sonuc).toEqual({ durum: 'tamam', gorevId: TERM_ID });
    expect(k.kapi.kapat).toHaveBeenCalledWith(TERM_ID);
    k.kapi.kapat.mockReturnValueOnce({ ok: false });
    expect((await k.kopru.ekran(kapat, b)).sonuc).toMatchObject({ durum: 'ret', kod: 'surdurulemez' });
    expect((await k.kopru.ekran(kapat, { ...b, kurtarma: { alindi: 1, yetkili: false } })).sonuc).toEqual({ durum: 'belirsiz', kod: 'belirsiz' });
    expect((await k.kopru.ekran(kapat, { ...b, cevrimdisi: true })).sonuc.durum).toBe('tamam');
    expect(k.kapi.kapat).toHaveBeenCalledTimes(3);
  });

  it('kurtarmada tuş yeniden yazılmaz (belirsiz), çevrimdışı birikmiş tuş reddedilir', async () => {
    const k = kur();
    expect((await k.kopru.ekran(tus('enter'), { ...b, kurtarma: { alindi: 1, yetkili: false } })).sonuc)
      .toEqual({ durum: 'belirsiz', kod: 'belirsiz' });
    expect((await k.kopru.ekran(tus('enter'), { ...b, cevrimdisi: true })).sonuc).toMatchObject({ durum: 'ret', kod: 'surdurulemez' });
    expect(k.kapi.tus).not.toHaveBeenCalled();
  });

  it('kapı hatası Cep koduna çevrilir; bayrak kapalıyken desteklenmiyor', async () => {
    const k = kur();
    k.kapi.ekran.mockRejectedValueOnce(new IpcHatasi('kayit_modu', 'KANARYA'));
    expect((await k.kopru.ekran(iste, b)).sonuc).toEqual({ durum: 'ret', kod: 'kayit_modu' });
    TERMINAL_EKRAN_GONDER.acik = false;
    expect((await k.kopru.ekran(iste, b)).sonuc).toEqual({ durum: 'ret', kod: 'desteklenmiyor' });
    expect((await k.kopru.ekran(tus('esc'), b)).sonuc).toEqual({ durum: 'ret', kod: 'desteklenmiyor' });
  });
});
