// @vitest-environment jsdom
// Görev akışı görünümü: satır sınırı, kayıt modu, gizli içerik, düz metin, girinti, durum metinleri, kaydırma.
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AKIS_GORUNEN_SATIR, type AkisSatiri } from '../../src/renderer/sekmeler/gorev/akisTurleri.js';
import { GorevAkisi } from '../../src/renderer/sekmeler/gorev/GorevAkisi.js';

afterEach(cleanup);

// `new URL(..., import.meta.url)` Vite'ta varlık yoluna çevrildiği için kök elle çıkarılır (duzen.test.ts gibi).
const KOK = decodeURIComponent(import.meta.url.replace(/^file:\/\//, '').replace(/test\/renderer\/[^/]+$/, ''));

const taban = (id: number, derinlik = 0) => ({ id, ts: id * 1000, runId: 'r1', derinlik });
const metin = (id: number, m: string, derinlik = 0): AkisSatiri => ({ ...taban(id, derinlik), tur: 'metin', metin: m });
const arac = (id: number, ek: Partial<Extract<AkisSatiri, { tur: 'arac' }>> = {}): AkisSatiri => ({
  ...taban(id), tur: 'arac', araId: `t${id}`, ad: 'Read', ozet: 'src/a.ts', kind: 'read', durum: 'tamam',
  sureMs: null, akisAdi: null, ilerleme: null, ...ek,
});

function ciz(satirlar: readonly AkisSatiri[], ek: Partial<Parameters<typeof GorevAkisi>[0]> = {}) {
  return render(createElement(GorevAkisi, { satirlar, kayitModu: false, ...ek }));
}

const satirlarDom = () => Array.from(document.querySelectorAll('.akis-liste > li'));

describe('GorevAkisi', () => {
  it('varsayılan son 12 satır; Tümünü göster hepsini açar ve geçmişi ister, Daralt geri alır', () => {
    const satirlar = Array.from({ length: 20 }, (_, i) => metin(i + 1, `satır ${i + 1}`));
    const iste = vi.fn();
    ciz(satirlar, { tumunuIste: iste, toplamBilinen: 30 });
    expect(AKIS_GORUNEN_SATIR).toBe(12);
    expect(satirlarDom()).toHaveLength(12);
    expect(screen.queryByText('satır 8')).toBeNull();
    expect(screen.getByText('satır 9')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü göster (30)' }));
    expect(iste).toHaveBeenCalledTimes(1);
    expect(satirlarDom()).toHaveLength(20);
    expect(screen.getByText('satır 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Daralt' }));
    expect(satirlarDom()).toHaveLength(12);
  });

  it('12 satır ya da altında düğme yok; yüklenirken durum gösterir', () => {
    const { rerender } = ciz([metin(1, 'tek')]);
    expect(screen.queryByRole('button', { name: /Tümünü göster/ })).toBeNull();
    const cok = Array.from({ length: 13 }, (_, i) => metin(i + 1, `s${i + 1}`));
    rerender(createElement(GorevAkisi, { satirlar: cok, kayitModu: false, tumuYukleniyor: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Tümünü göster (13)' }));
    expect(screen.getByRole('status').textContent).toBe('Geçmiş yükleniyor…');
  });

  it('kayıt modunda içerik DOM\'a yazılmaz', () => {
    ciz([metin(1, 'gizli müşteri metni'), arac(2, { ad: 'Bash', ozet: 'gizli komut' })], { kayitModu: true });
    expect(screen.getByText('Kayıt modunda akış gizli')).toBeTruthy();
    expect(document.body.textContent).not.toContain('gizli müşteri metni');
    expect(document.body.textContent).not.toContain('gizli komut');
    expect(screen.queryByRole('log')).toBeNull();
  });

  it('boş içerik "(gizli)" çizilir', () => {
    ciz([
      metin(1, ''),
      arac(2, { ad: 'Bash', ozet: '' }),
      arac(3, { ad: '', ozet: '' }),
      { ...taban(4), tur: 'onay', ozet: '', durum: 'bekliyor' },
      { ...taban(5), tur: 'not', seviye: 'bilgi', metin: '' },
    ]);
    const s = satirlarDom();
    expect(s[0]?.textContent).toContain('(gizli)');
    expect(s[1]?.textContent).toContain('Bash((gizli))');
    expect(s[2]?.textContent).toContain('(gizli)');
    expect(s[3]?.textContent).toContain('Onay: (gizli)');
    expect(s[4]?.textContent).toContain('(gizli)');
  });

  it('HTML yorumlanmaz: <script> metin olarak kalır', () => {
    ciz([metin(1, '<script>alert(1)</script><b>kalin</b>')]);
    expect(document.querySelector('.akis-log script')).toBeNull();
    expect(document.querySelector('.akis-log b')).toBeNull();
    expect(screen.getByText('<script>alert(1)</script><b>kalin</b>')).toBeTruthy();
  });

  it('uzun metin 8 satırda kesilir, devamı ile açılır', () => {
    const uzun = Array.from({ length: 12 }, (_, i) => `L${i + 1}`).join('\n');
    ciz([metin(1, uzun)]);
    const duz = () => document.querySelector('.akis-duz')?.textContent ?? '';
    expect(duz()).toContain('L8');
    expect(duz()).not.toContain('L9');
    fireEvent.click(screen.getByRole('button', { name: 'devamı' }));
    expect(duz()).toContain('L12');
    expect(screen.getByRole('button', { name: 'kısalt' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('alt ajan girintisi derinlik sınıfıyla; tavan 4; CSS 1.25rem adımında', () => {
    ciz([metin(1, 'kök'), metin(2, 'alt', 1), metin(3, 'torun', 2), metin(4, 'çok derin', 9)]);
    const s = satirlarDom();
    expect(s[0]?.classList.contains('akis-d0')).toBe(true);
    expect(s[1]?.classList.contains('akis-d1')).toBe(true);
    expect(s[2]?.classList.contains('akis-d2')).toBe(true);
    expect(s[3]?.classList.contains('akis-d4')).toBe(true);
    const css = readFileSync(`${KOK}src/renderer/sekmeler/gorev/gorevAkisi.css`, 'utf8');
    expect(css).toContain('.akis-d1 { margin-inline-start: 1.25rem; }');
    expect(css).toContain('.akis-d2 { margin-inline-start: 2.5rem; }');
    expect(css).toMatch(/prefers-reduced-motion: no-preference/);
    expect(css).not.toMatch(/#[0-9a-f]{3,6}\b/i);
  });

  it('araç durum metinleri, süre biçimi, ilerleme ve iş akışı rozeti', () => {
    ciz([
      arac(1, { durum: 'suruyor', ilerleme: '3/5 dosya', akisAdi: 'inceleme' }),
      arac(2, { durum: 'tamam', sureMs: 400 }),
      arac(3, { durum: 'basarisiz', sureMs: 72_000 }),
      arac(4, { durum: 'reddedildi', sureMs: 12_300 }),
    ]);
    const s = satirlarDom();
    expect(s[0]?.textContent).toContain('Read(src/a.ts)');
    expect(s[0]?.textContent).toContain('sürüyor · 3/5 dosya');
    expect(s[0]?.querySelector('.rozet')?.textContent).toBe('inceleme');
    expect(s[0]?.classList.contains('akis-durum-suruyor')).toBe(true);
    expect(s[1]?.textContent).toContain('tamam · 0,4 sn');
    expect(s[2]?.textContent).toContain('başarısız · 1 dk 12 sn');
    expect(s[3]?.textContent).toContain('reddedildi · 12 sn');
  });

  it('onay, soru, yapılacak, düşünce, not ve koşu satırları', () => {
    ciz([
      { ...taban(1), tur: 'kosu', olay: 'basladi', metin: '' },
      { ...taban(2), tur: 'dusunce', metin: 'düşünüyorum' },
      { ...taban(3), tur: 'onay', ozet: 'Bash: rm x', durum: 'uzak' },
      { ...taban(4), tur: 'soru', soru: { sorular: [{ soru: 'Hangisi?', baslik: 'Seçim', coklu: false, secenekler: [{ etiket: 'A', aciklama: 'ilk' }, { etiket: 'B' }] }] } },
      { ...taban(5), tur: 'yapilacak', degisenler: [{ metin: 'test yaz', durum: 'bitti' }] },
      { ...taban(6), tur: 'not', seviye: 'hata', metin: 'bağlantı koptu' },
    ]);
    const s = satirlarDom();
    expect(s[0]?.textContent).toContain('Koşu başladı');
    expect(s[1]?.textContent).toContain('✻');
    expect(s[1]?.textContent).toContain('Düşünce: düşünüyorum');
    expect(s[2]?.textContent).toContain("claude.ai'de cevaplandı");
    expect(s[3]?.textContent).toContain('Seçim: Hangisi?');
    expect(s[3]?.textContent).toContain('A — ilk');
    expect(s[4]?.textContent).toContain('Bitti: test yaz');
    expect(s[5]?.textContent).toContain('Hata: bağlantı koptu');
  });

  it('erişilebilirlik: log yalnız eklemeleri duyurur, kap odaklanabilir', () => {
    ciz([metin(1, 'a')]);
    const log = screen.getByRole('log');
    expect(log.getAttribute('aria-live')).toBe('polite');
    expect(log.getAttribute('aria-relevant')).toBe('additions');
    expect(log.getAttribute('tabindex')).toBe('0');
  });

  it('dipteyken yeni satırda dibe kalır; yukarıdaysa konum korunur ve En sona git çıkar', () => {
    const { rerender } = ciz([metin(1, 'a')]);
    const log = screen.getByRole('log');
    let yukseklik = 1000;
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => yukseklik });
    Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 200 });
    rerender(createElement(GorevAkisi, { satirlar: [metin(1, 'a'), metin(2, 'b')], kayitModu: false }));
    expect(log.scrollTop).toBe(1000);
    expect(screen.queryByRole('button', { name: /En sona git/ })).toBeNull();
    act(() => { log.scrollTop = 100; fireEvent.scroll(log); });
    const dugme = screen.getByRole('button', { name: /En sona git/ });
    yukseklik = 1200;
    rerender(createElement(GorevAkisi, { satirlar: [metin(1, 'a'), metin(2, 'b'), metin(3, 'c')], kayitModu: false }));
    expect(log.scrollTop).toBe(100);
    fireEvent.click(dugme);
    expect(log.scrollTop).toBe(1200);
    expect(screen.queryByRole('button', { name: /En sona git/ })).toBeNull();
  });
});
