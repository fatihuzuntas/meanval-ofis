import { describe, expect, it } from 'vitest';
import { OfisYamlSemasi } from '../src/index.js';

function ornek(rutin: Record<string, unknown>, calisanProjeleri: unknown = ['p1']): Record<string, unknown> {
  return {
    surum: 4,
    ofis: { ad: 'Meanval Ofis', takmaAd: 'Stüdyo Ofis', saatDilimi: 'Europe/Istanbul' },
    kurumlar: {
      meanval: { ad: 'Meanval', takmaAd: 'Kurum A', renk: '#2F80ED' },
      kisisel: { ad: 'Kişisel', takmaAd: 'Özel', renk: '#56CCF2' },
    },
    hesaplar: [{ id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' }],
    odalar: [{ id: 'beyin', ad: 'Beyin' }],
    projeler: {
      p1: { kurum: 'meanval', durum: 'aktif' },
      p2: { kurum: 'meanval', durum: 'aktif' },
      sorumlu: { kurum: 'meanval', durum: 'aktif', sorumlu: { saglayici: 'claude', hesap: 'claude-ana' } },
    },
    calisanlar: [
      { id: 'yazar', oda: 'beyin', rol: 'Yazar', projeler: calisanProjeleri, saglayici: 'claude', hesap: 'claude-ana' },
    ],
    rutinler: [{ id: 'sabah', her: 'gun', saat: '09:00', calisan: 'yazar', ...rutin }],
  };
}

function hataYollari(veri: Record<string, unknown>): string[] {
  const sonuc = OfisYamlSemasi.safeParse(veri);
  return sonuc.success ? [] : sonuc.error.issues.map((i) => i.path.join('.'));
}

describe('rutin proje, istem ve aralikGun', () => {
  it('alanların hiçbiri olmayan eski rutin aynen kabul edilir', () => {
    expect(OfisYamlSemasi.safeParse(ornek({ etkin: false, telafi: 'sor' })).success).toBe(true);
  });

  it('geçerli projeli rutin kabul edilir (dizi ve tum-aktif kapsam)', () => {
    expect(hataYollari(ornek({ proje: 'p1', istem: 'PR’ları gözden geçir', aralikGun: 3 }))).toEqual([]);
    expect(hataYollari(ornek({ proje: 'p2' }, 'tum-aktif'))).toEqual([]);
  });

  it('çalışanın kapsamı dışındaki proje reddedilir', () => {
    expect(hataYollari(ornek({ proje: 'p2' }))).toEqual(['rutinler.0.proje']);
  });

  it('tanımsız proje reddedilir', () => {
    expect(hataYollari(ornek({ proje: 'yok' }))).toEqual(['rutinler.0.proje']);
  });

  it('proje sorumlusunun rutinine proje verilemez', () => {
    expect(hataYollari(ornek({ calisan: 'sorumlu', proje: 'p1' }))).toEqual(['rutinler.0.proje']);
  });

  it("2000 karakterden uzun istem reddedilir", () => {
    expect(hataYollari(ornek({ istem: 'a'.repeat(2001) }))).toEqual(['rutinler.0.istem']);
    expect(hataYollari(ornek({ istem: 'a'.repeat(2000) }))).toEqual([]);
  });

  it('aralikGun yalnız günlük rutinde ve 2-30 aralığında', () => {
    expect(hataYollari(ornek({ her: 'hafta', aralikGun: 3 }))).toEqual(['rutinler.0.aralikGun']);
    expect(hataYollari(ornek({ aralikGun: 1 }))).toEqual(['rutinler.0.aralikGun']);
    expect(hataYollari(ornek({ aralikGun: 31 }))).toEqual(['rutinler.0.aralikGun']);
  });

  it('kabulOlcutu 1-500 karakter; alansız eski rutin geçerli kalır', () => {
    expect(hataYollari(ornek({ kabulOlcutu: 'a'.repeat(500) }))).toEqual([]);
    expect(hataYollari(ornek({ kabulOlcutu: 'a'.repeat(501) }))).toEqual(['rutinler.0.kabulOlcutu']);
    expect(hataYollari(ornek({ kabulOlcutu: '' }))).toEqual(['rutinler.0.kabulOlcutu']);
    expect(hataYollari(ornek({ kabulOlcutu: '   ' }))).toEqual(['rutinler.0.kabulOlcutu']);
    expect(hataYollari(ornek({ etkin: true }))).toEqual([]);
  });
});
