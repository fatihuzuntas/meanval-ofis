// @vitest-environment jsdom
// Haftalık değerlendirme kartı: satırlar ve bayrak görünür; eski host ve kayıt modunda kart hiç çizilmez.
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Rutinler } from '../../src/renderer/sekmeler/Rutinler.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

// Bekleyen yanıtların işlenmesi için olay döngüsünü bir tur ilerletir.
const bosalt = () => act(() => new Promise<void>((r) => { setTimeout(r, 0); }));

const rutinListesi = () => ({ rutinler: [
  { rutinId: 'gunluk', calisanId: 'editor', her: 'gun', saat: '10:00', telafi: 'sor', sonraki: null, bekleyenZaman: null, etkin: true },
] });

const ozet = {
  gizli: false, baslangic: 1, bitis: 2, gorevler: { biten: 4, hata: 1, iptal: 2 },
  rutinler: [
    { rutinId: 'gunluk', calisti: 3, atlandi: 2, bekliyor: 1 },
    { rutinId: 'haftalik', calisti: 1, atlandi: 0, bekliyor: 0 },
  ],
  artefakt: 5, maliyetUsd: 1.5, maliyetiBilinmeyenKosu: 2, token: { giris: 10, cikis: 20 }, tokeniBilinmeyenKosu: 0,
  bayraklar: [{ tur: 'rutin_atlaniyor', rutinId: 'gunluk', adet: 2 }],
};

describe('Haftalık değerlendirme kartı', () => {
  it('satırlar ve bayrak metni görünür', async () => {
    const kopru = sahteKopru({ 'rutin.liste': rutinListesi, 'ozet.haftalik': () => ozet });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Haftalık değerlendirme' });
    const metin = kart.textContent;
    expect(metin).toContain('Son 7 gün');
    expect(metin).toContain('Görev: 4 bitti · 1 hata · 2 iptal');
    expect(metin).toContain('Rutin: 4 çalıştı · 2 atlandı · 1 karar bekliyor');
    expect(metin).toContain('Çıktı: 5 artefakt');
    expect(metin).toContain('Maliyet: $1.50 · 2 koşunun maliyeti bilinmiyor');
    expect(metin).toContain('gunluk: art arda 2 kez atlandı');
    expect(metin).toContain('Token: 10 giriş · 20 çıkış');
  });

  it('token sıfırken iki etiket de görünür', async () => {
    const kopru = sahteKopru({
      'rutin.liste': rutinListesi,
      'ozet.haftalik': () => ({ ...ozet, token: { giris: 0, cikis: 0 } }),
    });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Haftalık değerlendirme' });
    expect(kart.textContent).toContain('0 giriş');
    expect(kart.textContent).toContain('0 çıkış');
  });

  it('ölçülemeyen token sıfır gösterilmez; kısmen ölçülende eksik koşu sayısı yazılır', async () => {
    const kopru = sahteKopru({
      'rutin.liste': rutinListesi,
      'ozet.haftalik': () => ({ ...ozet, token: null, tokeniBilinmeyenKosu: 1 }),
    });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Haftalık değerlendirme' });
    expect(kart.textContent).toContain('Token: bilinmiyor · 1 koşunun token kullanımı bilinmiyor');
    expect(kart.textContent).not.toContain('0 giriş');
    cleanup();
    const kismi = sahteKopru({
      'rutin.liste': rutinListesi,
      'ozet.haftalik': () => ({ ...ozet, tokeniBilinmeyenKosu: 2 }),
    });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru: kismi });
    const ikinci = await screen.findByRole('region', { name: 'Haftalık değerlendirme' });
    expect(ikinci.textContent).toContain('Token: 10 giriş · 20 çıkış · 2 koşunun token kullanımı bilinmiyor');
  });

  it('maliyet bilinmiyorsa "bilinmiyor" yazar', async () => {
    const kopru = sahteKopru({
      'rutin.liste': rutinListesi,
      'ozet.haftalik': () => ({ ...ozet, maliyetUsd: null, maliyetiBilinmeyenKosu: 0, bayraklar: [] }),
    });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Haftalık değerlendirme' });
    expect(kart.textContent).toContain('Maliyet: bilinmiyor');
    expect(kart.textContent).not.toContain('koşunun maliyeti');
  });

  it('eski host (bilinmeyen_metod) kart ve alert çizmez; rutin listesi çizilir', async () => {
    const kopru = sahteKopru({ 'rutin.liste': rutinListesi });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    expect(await screen.findByText(/gunluk · Etkin/)).toBeTruthy();
    await bosalt();
    expect(screen.queryByRole('region', { name: 'Haftalık değerlendirme' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.body.textContent).not.toContain('bilinmeyen_metod');
  });

  it('gizli yanıtta kart çıkmaz', async () => {
    const kopru = sahteKopru({ 'rutin.liste': rutinListesi, 'ozet.haftalik': () => ({ ...ozet, gizli: true, rutinler: [], bayraklar: [] }) });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    expect(await screen.findByText(/gunluk · Etkin/)).toBeTruthy();
    await bosalt();
    expect(screen.queryByRole('region', { name: 'Haftalık değerlendirme' })).toBeNull();
    expect(document.body.textContent).not.toContain('giriş');
  });

  it('rutin kararı ve Yenile düğmesi kartı da tazeler', async () => {
    let bekliyor = 1;
    const kopru = sahteKopru({
      'rutin.liste': () => ({ rutinler: [{ ...rutinListesi().rutinler[0], bekleyenZaman: bekliyor > 0 ? 5 : null }] }),
      'rutin.atla': () => { bekliyor = 0; return { rutinId: 'gunluk', zaman: 5, durum: 'atlandi' }; },
      'ozet.haftalik': () => ({ ...ozet, rutinler: [{ rutinId: 'gunluk', calisti: 0, atlandi: 1 - bekliyor, bekliyor }] }),
    });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Haftalık değerlendirme' });
    expect(kart.textContent).toContain('0 atlandı · 1 karar bekliyor');
    fireEvent.click(await screen.findByRole('button', { name: 'Atla' }));
    expect((await screen.findAllByText(/1 atlandı · 0 karar bekliyor/)).length).toBeGreaterThan(0);
    const once = kopru.cagrilar.filter((c) => c.method === 'ozet.haftalik').length;
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    await bosalt();
    expect(kopru.cagrilar.filter((c) => c.method === 'ozet.haftalik').length).toBe(once + 1);
  });

  it('döküm: sütunlar üst toplama eşit, açmak ek RPC çağırmaz', async () => {
    const kopru = sahteKopru({ 'rutin.liste': rutinListesi, 'ozet.haftalik': () => ozet });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Haftalık değerlendirme' });
    const once = kopru.cagrilar.length;
    fireEvent.click(screen.getByText('Rutin dökümü'));
    const satirlar = Array.from(kart.querySelectorAll('li')).map((l) => l.textContent ?? '');
    expect(satirlar).toEqual([
      'gunluk: 3 çalıştı · 2 atlandı · 1 karar bekliyor',
      'haftalik: 1 çalıştı · 0 atlandı · 0 karar bekliyor',
    ]);
    const topla = (i: number) => satirlar.reduce((t, s) => t + Number(s.match(/(\d+) /g)?.[i]?.trim() ?? 0), 0);
    expect([topla(0), topla(1), topla(2)]).toEqual([4, 2, 1]);
    expect(kart.textContent).toContain('Rutin: 4 çalıştı · 2 atlandı · 1 karar bekliyor');
    await bosalt();
    expect(kopru.cagrilar.length).toBe(once);
  });

  it('proje dökümü: Toplam koşu süresi açılır listesi, eski yanıtta ve kayıt modunda yok', async () => {
    const projeler = [{ projeId: 'lig', kosu: 3, sureMs: 7_500_000 }, { projeId: 'ofis', kosu: 1, sureMs: 45_000 }];
    const kopru = sahteKopru({ 'rutin.liste': rutinListesi, 'ozet.haftalik': () => ({ ...ozet, projeler }) });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Haftalık değerlendirme' });
    const once = kopru.cagrilar.length;
    fireEvent.click(screen.getByText('Toplam koşu süresi'));
    expect(Array.from(kart.querySelectorAll('details')).at(-1)?.textContent).toContain('lig: 2 sa 5 dk · 3 koşu');
    expect(kart.textContent).toContain('ofis: 45 sn · 1 koşu');
    await bosalt();
    expect(kopru.cagrilar.length).toBe(once);
    cleanup();
    // Eski host projeler göndermez: ana kart çizilir, bölüm yok.
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru: sahteKopru({ 'rutin.liste': rutinListesi, 'ozet.haftalik': () => ozet }) });
    expect(await screen.findByRole('region', { name: 'Haftalık değerlendirme' })).toBeTruthy();
    expect(screen.queryByText('Toplam koşu süresi')).toBeNull();
    cleanup();
    // Kayıt modu (gizli): kart ve bölüm yok.
    ofisIle(createElement(Rutinler, { aktif: true }), {
      kopru: sahteKopru({ 'rutin.liste': rutinListesi, 'ozet.haftalik': () => ({ ...ozet, gizli: true, projeler }) }),
    });
    expect(await screen.findByText(/gunluk · Etkin/)).toBeTruthy();
    await bosalt();
    expect(screen.queryByText('Toplam koşu süresi')).toBeNull();
  });

  it('proje satırı: ölçülmüş sıfır, bilinmiyor, karışık ölçüm ve eski satır', async () => {
    const projeler = [
      { projeId: 'sifir', kosu: 1, sureMs: 90_000, maliyetUsd: 0, maliyetiBilinmeyenKosu: 0, token: { giris: 0, cikis: 0 }, tokeniBilinmeyenKosu: 0 },
      { projeId: 'sessiz', kosu: 1, sureMs: 80_000, maliyetUsd: null, maliyetiBilinmeyenKosu: 1, token: null, tokeniBilinmeyenKosu: 1 },
      { projeId: 'karisik', kosu: 3, sureMs: 70_000, maliyetUsd: 1.5, maliyetiBilinmeyenKosu: 2, token: { giris: 4, cikis: 6 }, tokeniBilinmeyenKosu: 1 },
      { projeId: 'eski', kosu: 2, sureMs: 60_000 },
    ];
    const kopru = sahteKopru({ 'rutin.liste': rutinListesi, 'ozet.haftalik': () => ({ ...ozet, projeler }) });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', { name: 'Haftalık değerlendirme' });
    const satir = (ad: string) => Array.from(kart.querySelectorAll('li')).map((l) => l.textContent ?? '').find((t) => t.startsWith(`${ad}:`));
    expect(satir('sifir')).toBe('sifir: 2 dk · 1 koşu · $0.00 · 0 giriş 0 çıkış');
    expect(satir('sessiz')).toBe('sessiz: 1 dk · 1 koşu · maliyet bilinmiyor · token bilinmiyor');
    expect(satir('karisik')).toBe('karisik: 1 dk · 3 koşu · $1.50 (2 koşu eksik) · 4 giriş 6 çıkış (1 koşu eksik)');
    expect(satir('eski')).toBe('eski: 1 dk · 2 koşu');
  });

  it('boş rutin listesinde döküm yok', async () => {
    const kopru = sahteKopru({ 'rutin.liste': rutinListesi, 'ozet.haftalik': () => ({ ...ozet, rutinler: [], bayraklar: [] }) });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    await screen.findByRole('region', { name: 'Haftalık değerlendirme' });
    expect(screen.queryByText('Rutin dökümü')).toBeNull();
  });

  it('gizli yanıtta döküm de yok', async () => {
    const kopru = sahteKopru({ 'rutin.liste': rutinListesi, 'ozet.haftalik': () => ({ ...ozet, gizli: true }) });
    ofisIle(createElement(Rutinler, { aktif: true }), { kopru });
    expect(await screen.findByText(/gunluk · Etkin/)).toBeTruthy();
    await bosalt();
    expect(screen.queryByText('Rutin dökümü')).toBeNull();
  });
});
