// Kayıt modu takma ad süzgeci sahne yanıtında alan adlarını ve enum değerlerini bozmamalı.
import { describe, expect, it } from 'vitest';
import { SahneYerlesimSonucuSemasi, SONUC_SOZLESMELERI } from '@ofis/contracts';
import { cikisaHazirla, SUZGEC_HATASI } from '../src/cikis/cikis.js';
import { KayitModu } from '../src/cikis/kayitModu.js';

// `proje` klasör adı sözlükte: genel sunum() `projeler` anahtarını ve `ortak-proje` değerini bozuyordu.
const SOZLUK = { proje: 'Proje 1', Meanval: 'Kurum 1' };
const SONUC = {
  girdi: {
    kurumlar: [{ id: 'meanval', ad: 'Meanval', prestijli: true }],
    odalar: [{ id: 'po', ad: 'Proje Odası', tur: 'ortak-proje' }, { id: 'm', ad: 'Meanval Ofisi', kurum: 'meanval' }],
    calisanlar: [{ id: 'c', oda: 'po', tur: 'proje' }],
    projeler: [{ id: 'proje', kurum: 'meanval', durum: 'aktif', oda: 'po' }],
  },
  kayitModu: true,
  calisiyor: ['c'],
  observedAt: 1,
};

function hazirla(mod: KayitModu): unknown {
  const sunum = SONUC_SOZLESMELERI['sahne.yerlesim']?.sunum;
  const y = cikisaHazirla({ tur: 'yanit', yanit: { id: 'r', ok: true, result: SONUC }, baslangic: mod.anlik(), sunum }, mod);
  return y.ok ? y.result : y;
}

describe('sahne.yerlesim kayıt modu sunumu', () => {
  it('ad alanları takma ad alır; alan adları ve enum değerleri korunur', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    mod.ayarla(true);
    const s = SahneYerlesimSonucuSemasi.parse(hazirla(mod));
    expect(s.girdi.kurumlar).toStrictEqual([{ id: 'Kurum 1', ad: 'Kurum 1', prestijli: true }]);
    // Sözlük dışı kimlik ve kısmi eşleşen ad ("Proje Odası") nötr opak ad alır; enum değeri korunur.
    expect(s.girdi.odalar[0]).toStrictEqual({ id: 'oda-1', ad: 'oda-1', tur: 'ortak-proje' });
    expect(s.girdi.odalar[1]).toStrictEqual({ id: 'oda-2', ad: 'oda-2', kurum: 'Kurum 1' });
    expect(s.girdi.calisanlar).toStrictEqual([{ id: 'calisan-1', oda: 'oda-1', tur: 'proje' }]);
    expect(s.girdi.projeler).toStrictEqual([{ id: 'Proje 1', kurum: 'Kurum 1', durum: 'aktif', oda: 'oda-1' }]);
    expect(s.calisiyor).toStrictEqual(['calisan-1']);
    expect(JSON.stringify(s)).not.toMatch(/Meanval/);
  });

  it('mod kapalıyken sonuç olduğu gibi çıkar', () => {
    const mod = new KayitModu({ takmaAdlar: () => SOZLUK });
    expect(hazirla(mod)).toStrictEqual(SONUC);
  });

  it('sözlük yoksa mod açıkken fail-closed', () => {
    const mod = new KayitModu();
    mod.ayarla(true);
    expect(hazirla(mod)).toMatchObject({ ok: false, hata: SUZGEC_HATASI });
  });
});
