import type { IsListeYuku, MasaIsi } from '@ofis/mobil-protokol';
import { expect, it } from 'vitest';
import { BOS_MASA, isListeUygula, masaGorduAlani, masaMaskele, masaOlayEkle, masaYanitiEkle, terminalGorunurMu } from '../src/cekirdek/masaIsleri.js';

const is = (gorevId: string, ek: Partial<MasaIsi> = {}): MasaIsi => ({
  gorevId, asama: 'calisiyor', gizli: false, olusturuldu: 1, guncellendi: 2, ...ek,
});
const liste = (rev: number, ...isler: MasaIsi[]): IsListeYuku => ({ tur: 'is.liste', modRev: 0, rev, isler });
const OLAY = { ts: 1, tur: 'adim', ozet: 'İçerik' };

it('eski listeyi atar, aynı revizyonu uygular', () => {
  const masa = isListeUygula(BOS_MASA, liste(2, is('g1')));
  expect(isListeUygula(masa, liste(1))).toBe(masa);
  expect(isListeUygula(masa, liste(2)).liste?.isler).toEqual([]);
});

it('çıkan veya gizlenen görevlerin kayıtlarını budar, yeniden açılan satırı listeden alır', () => {
  const soru = { sorular: [{ soru: 'Hangi?', coklu: false, secenekler: [{ etiket: 'A' }] }] };
  let masa = isListeUygula(BOS_MASA, liste(1, is('g1', { asama: 'bitti', ozet: 'Bitti', soru }), is('g2'), is('g3')));
  for (const id of ['g1', 'g2', 'g3']) {
    masa = masaOlayEkle(masa, id, [OLAY]);
    masa = masaYanitiEkle(masa, id, 'y1', 'Devam', 3);
  }
  const yeni = isListeUygula(masa, liste(2, is('g1'), is('g3', { gizli: true })));
  expect(yeni.liste?.isler[0]).toEqual(is('g1'));
  expect(yeni.olaylar).toEqual({ g1: [OLAY] });
  expect(yeni.yanitlar).toEqual({ g1: [{ islemId: 'y1', metin: 'Devam', zaman: 3 }] });
});

it('olaylar yalnız listedeki görünür görevlere eklenir; görev başına en yeni 200 olay ve 20 yanıt kalır', () => {
  let masa = isListeUygula(BOS_MASA, liste(1, is('g1'), is('g2', { gizli: true }), is('constructor')));
  expect(masaOlayEkle(masa, 'g2', [OLAY])).toBe(masa);
  expect(masaOlayEkle(masa, 'yok', [OLAY])).toBe(masa);
  masa = masaOlayEkle(masa, 'constructor', [OLAY]);
  const olaylar = Array.from({ length: 201 }, (_, ts) => ({ ...OLAY, ts }));
  masa = masaOlayEkle(masa, 'g1', olaylar);
  for (let i = 0; i < 21; i += 1) masa = masaYanitiEkle(masa, 'g1', `y${i}`, 'Yanıt', i);
  expect(masa.olaylar['constructor']).toEqual([OLAY]);
  expect(masa.olaylar['g1']).toEqual(olaylar.slice(1));
  expect(masa.yanitlar['g1']?.map((y) => y.zaman)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
});

it('maskeleme listeyi ve olayları siler, yanıtta yalnız işlem kimliği ve zaman kalır', () => {
  const masa = masaYanitiEkle(masaOlayEkle(isListeUygula(BOS_MASA, liste(1, is('g1'))), 'g1', [OLAY]), 'g1', 'y1', 'Devam', 3);
  expect(masaMaskele(masa)).toEqual({ liste: null, olaylar: {}, yanitlar: { g1: [{ islemId: 'y1', metin: '', zaman: 3 }] } });
  expect(masa.yanitlar['g1']?.[0]?.metin).toBe('Devam');
});

it('kayıt modunda liste içeriksiz uygulanır: iş görünür (durdurulabilir), başlık/özet saklanmaz', () => {
  const masa = isListeUygula(BOS_MASA, liste(1, is('g1', { baslik: 'Gizli başlık', ozet: 'Özet' })), true);
  expect(masa.liste?.isler).toEqual([{ gorevId: 'g1', asama: 'calisiyor', olusturuldu: 1, guncellendi: 2, gizli: true }]);
  expect(JSON.stringify(masa)).not.toContain('Gizli');
});

it('kayıt modunda terminal hedefi ve uzaktan bilgisi maskelenir; eski yükte alan eklenmez', () => {
  const terminal = { termId: '12345678-1234-1234-1234-123456789abc', durum: 'calisiyor' as const,
    gizli: false, hedefTur: 'proje' as const, projeId: 'ornek', uzaktan: true, olusturuldu: 1, guncellendi: 2 };
  const masa = isListeUygula(BOS_MASA, { ...liste(1), terminaller: [terminal] }, true);
  expect(masa.liste?.terminaller).toEqual([{ termId: terminal.termId, durum: 'calisiyor', gizli: true,
    uzaktan: false, olusturuldu: 1, guncellendi: 2 }]);
  expect(isListeUygula(BOS_MASA, liste(1), true).liste).not.toHaveProperty('terminaller');
});

it('yanıtın gordu alanı telefondaki satırın güncellemesidir; satır yoksa alan yok', () => {
  const masa = isListeUygula(BOS_MASA, liste(1, is('g1', { guncellendi: 7 })));
  expect(masaGorduAlani(masa, 'g1')).toEqual({ gordu: 7 });
  expect(masaGorduAlani(masa, 'yok')).toEqual({});
});

const TID = '12345678-1234-1234-1234-123456789abc';
const TERM = { termId: TID, durum: 'calisiyor' as const, gizli: false, hedefTur: 'proje' as const, projeId: 'ornek',
  uzaktan: true, olusturuldu: 1, guncellendi: 2 };

it('isListeUygula görünür terminalin yanıt kaydını korur, gizli ya da olmayanınkini siler', () => {
  const ham = { ...liste(1), terminaller: [TERM] };
  const masa = masaYanitiEkle(isListeUygula(BOS_MASA, ham), TID, 'y1', 'Merhaba', 3);
  expect(isListeUygula(masa, { ...ham, rev: 2 }).yanitlar[TID]).toHaveLength(1);
  expect(isListeUygula(masa, { ...ham, rev: 2, terminaller: [{ ...TERM, gizli: true }] }).yanitlar).toEqual({});
  expect(isListeUygula(masa, liste(2)).yanitlar).toEqual({});
});

it('kayıt modunda terminalin meşgul alanları düşer', () => {
  const t = { ...TERM, sonOlay: 5, acikArac: { ad: 'Bash', baslangic: 1 }, sirada: 2, dongu: true as const };
  const masa = isListeUygula(BOS_MASA, { ...liste(1), terminaller: [t] }, true);
  expect(masa.liste?.terminaller).toEqual([{ termId: TID, durum: 'calisiyor', gizli: true, uzaktan: false, olusturuldu: 1, guncellendi: 2 }]);
});

it('terminalGorunurMu yalnız gizli olmayan terminali kabul eder', () => {
  const masa = isListeUygula(BOS_MASA, { ...liste(1), terminaller: [TERM, { ...TERM, termId: 'gizli', gizli: true }] });
  expect(terminalGorunurMu(masa, TID)).toBe(true);
  expect(terminalGorunurMu(masa, 'gizli')).toBe(false);
  expect(terminalGorunurMu(masa, 'yok')).toBe(false);
  expect(terminalGorunurMu(BOS_MASA, TID)).toBe(false);
});
