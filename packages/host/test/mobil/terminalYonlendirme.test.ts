import type { OfisYaml, TerminalIsVerParams, TerminalIsVerSonucu } from '@ofis/contracts';
import type { TelYuk } from '@ofis/mobil-protokol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import type { IslemBaglami } from '../../src/mobil/gelen.js';
import { IS_TERMINALE_GONDER, terminalYonlendirmeKur } from '../../src/mobil/terminalYonlendirme.js';
import type { TerminalIsKapisi } from '../../src/terminal/isGirisi.js';

const TERM_ID = '11111111-1111-4111-8111-111111111111';
const ISLEM_ID = 'abcdefghijklmnopqrstuv';
const EK_ID = 'bcdefghijklmnopqrstuvw';
const b: IslemBaglami = { cihazId: 'telefon', zaman: 123, cevrimdisi: false };
const is: Extract<TelYuk, { tur: 'is.gonder' }> = { tur: 'is.gonder', islemId: ISLEM_ID, kaynak: 'elle', metin: 'İşi yap' };
const yanit = { tur: 'is.yanitla', islemId: ISLEM_ID, gorevId: TERM_ID, metin: 'Devam et' } as const;
const durdur = { tur: 'is.durdur', islemId: ISLEM_ID, gorevId: TERM_ID } as const;

const calisan = { oda: 'oda', rol: 'Çalışan', hesap: 'hesap' };
const yaml: OfisYaml = {
  surum: 4, ofis: { ad: 'Test' }, kurumlar: {},
  calisanlar: [
    { ...calisan, id: 'gelistirici', saglayici: 'claude' },
    { ...calisan, id: 'finans', saglayici: 'claude', mcpProfili: 'finans' },
    { ...calisan, id: 'codex', saglayici: 'codex' },
    { ...calisan, id: 'agy', saglayici: 'agy' },
  ],
};

function kur() {
  const kayitModu = { acik: false, rev: 0 };
  const yetkili = vi.fn(() => true);
  const ekler = { yukle: vi.fn(), yuklemeleriDogrula: vi.fn(), birak: vi.fn() };
  const depo = { gelenYetkili: vi.fn() };
  const kapi = {
    isVer: vi.fn<(p: TerminalIsVerParams) => Promise<TerminalIsVerSonucu>>(async () => ({
      termId: TERM_ID, sessionId: TERM_ID, yeni: true, hedef: { tur: 'kisisel', konu: 'genel' },
    })),
    mesaj: vi.fn(async () => ({ termId: TERM_ID, yeni: false })),
    durdur: vi.fn<TerminalIsKapisi['durdur']>(async () => ({ ok: true })),
    kayitli: vi.fn((termId: string) => termId === TERM_ID),
    sonradanAcildi: vi.fn(() => false),
  };
  const kimlik = { coz: vi.fn((_t, id: string) => id.replace(/^opak-/, '')) };
  const kopru = terminalYonlendirmeKur({ kapi, etkin: () => yaml, kimlik, kayitModu, ekler, depo, yetkili });
  return { kopru, kapi, kayitModu, yetkili, ekler, depo };
}

beforeEach(() => { IS_TERMINALE_GONDER.acik = true; });
afterEach(() => { IS_TERMINALE_GONDER.acik = true; });

describe('Cep terminal yönlendirmesi', () => {
  it('bayrak kapalıyken is.gonder terminale gitmez; yanıt/durdur termId\'si yine terminale bağlı', async () => {
    IS_TERMINALE_GONDER.acik = false;
    const k = kur();
    expect(k.kopru.gonder(is, b)).toBeUndefined();
    expect(k.kapi.isVer).not.toHaveBeenCalled();
    expect(k.kopru.kayitli(TERM_ID)).toBe(true);
    // Kişisel konu SDK yolunda kaybolmasın: açık ret.
    expect(await k.kopru.gonder({ ...is, kisiselKonu: 'iş arama' }, b)).toMatchObject({ durum: 'ret', kod: 'desteklenmiyor' });
  });

  it('kişisel konu ASCII slug\'a iner', async () => {
    const k = kur();
    await k.kopru.gonder({ ...is, kisiselKonu: 'İş Arama' }, b);
    expect(k.kapi.isVer).toHaveBeenCalledWith(expect.objectContaining({ kisiselKonu: 'is-arama' }));
  });

  it.each(['codex', 'agy', 'finans', 'silinmis'])('%s SDK yolunda kalır', (calisanId) => {
    const k = kur();
    expect(k.kopru.gonder({ ...is, calisanId }, b)).toBeUndefined();
    expect(k.kapi.isVer).not.toHaveBeenCalled();
  });

  it('Soru kaynaklı iş SDK yolunda kalır', () => {
    const k = kur();
    expect(k.kopru.gonder({ ...is, kaynak: 'soru' }, b)).toBeUndefined();
    expect(k.kapi.isVer).not.toHaveBeenCalled();
  });

  it('boş hedefi öneriye bırakır, yeni veya mevcut terminalin kimliğini döndürür', async () => {
    const k = kur();
    expect(await k.kopru.gonder(is, b)).toEqual({ durum: 'tamam', gorevId: TERM_ID });
    expect(k.kapi.isVer).toHaveBeenCalledWith({ soru: 'İşi yap' });
    expect(k.depo.gelenYetkili).toHaveBeenCalledWith(ISLEM_ID);
    expect(k.depo.gelenYetkili.mock.invocationCallOrder[0]).toBeLessThan(k.kapi.isVer.mock.invocationCallOrder[0]!);
    k.kapi.isVer.mockResolvedValueOnce({ termId: TERM_ID, sessionId: TERM_ID, yeni: false, hedef: { tur: 'kisisel', konu: 'genel' } });
    expect(await k.kopru.gonder(is, b)).toEqual({ durum: 'tamam', gorevId: TERM_ID });
  });

  it('çalışanın hesabını, proje veya kişisel konuyu ve fotoğraf kimliklerini geçirir', async () => {
    const k = kur();
    await k.kopru.gonder({ ...is, calisanId: 'opak-gelistirici', projeId: 'opak-web', ekler: [EK_ID] }, b);
    expect(k.ekler.yuklemeleriDogrula).toHaveBeenCalledWith([`cep-${EK_ID}`]);
    expect(k.kapi.isVer).toHaveBeenCalledWith({ soru: is.metin, projeId: 'web', hesapId: 'hesap', ekler: [`cep-${EK_ID}`] });
    await k.kopru.gonder({ ...is, kisiselKonu: 'ev' }, b);
    expect(k.kapi.isVer).toHaveBeenLastCalledWith({ soru: is.metin, kisiselKonu: 'ev' });
  });

  it('yanıtı fotoğraflarla, durdurmayı varsa metinle terminale geçirir', async () => {
    const k = kur();
    expect(k.kopru.kayitli(TERM_ID)).toBe(true);
    expect(k.kopru.kayitli('sdk')).toBe(false);
    expect(await k.kopru.yurut({ ...yanit, ekler: [EK_ID] }, b)).toEqual({ durum: 'tamam', gorevId: TERM_ID });
    expect(k.kapi.mesaj).toHaveBeenCalledWith(TERM_ID, yanit.metin, [`cep-${EK_ID}`]);
    expect(await k.kopru.yurut(durdur, b)).toEqual({ durum: 'tamam', gorevId: TERM_ID });
    expect(k.kapi.durdur).toHaveBeenLastCalledWith(TERM_ID, undefined, undefined);
    await k.kopru.yurut({ ...durdur, metin: 'Önce test' }, b);
    expect(k.kapi.durdur).toHaveBeenLastCalledWith(TERM_ID, 'Önce test', undefined);
  });

  it('koşullu durdur koşulu kapıya geçirir; tur değiştiyse "Durum değişti" reddi', async () => {
    const k = kur();
    expect((await k.kopru.yurut({ ...durdur, kosul: { acikArac: 7 } }, b)).durum).toBe('tamam');
    expect(k.kapi.durdur).toHaveBeenLastCalledWith(TERM_ID, undefined, { acikArac: 7 });
    k.kapi.durdur.mockResolvedValueOnce({ ok: false, degisti: true });
    expect(await k.kopru.yurut({ ...durdur, kosul: { dongu: true } }, b)).toMatchObject({ durum: 'ret', kod: 'surdurulemez', mesaj: expect.stringContaining('Durum değişti') });
  });

  it('Mac PIN oturumu olmadan da açar, yazar ve durdurur', async () => {
    const k = kur();
    k.yetkili.mockReturnValue(false);
    expect((await k.kopru.gonder(is, b))?.durum).toBe('tamam');
    expect((await k.kopru.yurut(yanit, b)).durum).toBe('tamam');
    expect((await k.kopru.yurut(durdur, b)).durum).toBe('tamam');
  });

  it('kayıt modu açmayı, yazmayı ve durdurmayı engeller', async () => {
    const k = kur();
    k.kayitModu.acik = true;
    const ret = { durum: 'ret', kod: 'kayit_modu' };
    expect(await k.kopru.gonder(is, b)).toEqual(ret);
    expect(await k.kopru.yurut(yanit, b)).toEqual(ret);
    expect(await k.kopru.yurut(durdur, b)).toEqual(ret);
    expect(k.kapi.isVer).not.toHaveBeenCalled();
    expect(k.kapi.mesaj).not.toHaveBeenCalled();
    expect(k.kapi.durdur).not.toHaveBeenCalled();
  });

  it('kurtarmada açma ya da yazma ihtimali varsa işi tekrarlamaz', async () => {
    const k = kur();
    const kurtarma = { alindi: 100, yetkili: false };
    const belirsiz = { durum: 'belirsiz', kod: 'belirsiz' };
    k.kapi.sonradanAcildi.mockReturnValueOnce(true);
    expect(await k.kopru.gonder(is, { ...b, kurtarma })).toEqual(belirsiz);
    expect(k.kapi.sonradanAcildi).toHaveBeenCalledWith(100);
    expect(await k.kopru.gonder(is, { ...b, kurtarma: { ...kurtarma, yetkili: true } })).toEqual(belirsiz);
    expect(await k.kopru.yurut(yanit, { ...b, kurtarma })).toEqual(belirsiz);
    expect(await k.kopru.yurut(durdur, { ...b, kurtarma })).toEqual(belirsiz);
    expect(k.kapi.isVer).not.toHaveBeenCalled();
    expect(k.kapi.mesaj).not.toHaveBeenCalled();
    expect(k.kapi.durdur).not.toHaveBeenCalled();
    expect(await k.kopru.gonder(is, { ...b, kurtarma })).toEqual({ durum: 'tamam', gorevId: TERM_ID });
  });

  it.each(['onay_bekliyor', 'oturum_mesgul'])('%s eski Cep koduna çevrilir, ham hata iletilmez', async (kod) => {
    const k = kur();
    k.kapi.mesaj.mockRejectedValueOnce(new IpcHatasi(kod, 'KANARYA'));
    const sonuc = await k.kopru.yurut(yanit, b);
    expect(sonuc).toMatchObject({ durum: 'ret', kod: 'surdurulemez', mesaj: expect.any(String) });
    expect(sonuc.mesaj).not.toContain('KANARYA');
  });

  it('hedef hatasını seçilen hedefe göre eşler, bağlanmayan ekleri bırakır', async () => {
    const k = kur();
    k.kapi.isVer.mockRejectedValue(new IpcHatasi('hedef_gecersiz', 'KANARYA'));
    expect(await k.kopru.gonder(is, b)).toMatchObject({ durum: 'ret', kod: 'gm_kapali' });
    expect(await k.kopru.gonder({ ...is, projeId: 'web', ekler: [EK_ID] }, b)).toMatchObject({ durum: 'ret', kod: 'proje_yok' });
    expect(k.ekler.birak).toHaveBeenCalledWith([`cep-${EK_ID}`]);
  });

  it('Cep\'ten gelen işte GM yeni_proje önerisi kişisel konuya düşer (proje açılmaz)', async () => {
    const k = kur();
    k.kapi.isVer.mockResolvedValueOnce({
      termId: TERM_ID, sessionId: TERM_ID, yeni: true, hedef: { tur: 'kisisel', konu: 'yeni-is-fikri' },
    });
    const sonuc = await k.kopru.gonder({ ...is, metin: 'yeni iş fikri araştır' }, b);
    expect(sonuc).toEqual({ durum: 'tamam', gorevId: TERM_ID });
    expect(k.kapi.isVer).toHaveBeenCalledWith({ soru: 'yeni iş fikri araştır' });
  });
});
