import { readdirSync, readFileSync } from 'node:fs';
import { FIYAT_KALEMLERI, KalemKoduSemasi, REFERANS_SENARYOLAR } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { hucreleriTuret, kalibrasyonEksikleri, katalogOner } from '../../src/fiyat/katalogOner.js';
import { testKalibrasyonu, testKatalogu } from './ortak.js';

const hucre = (k: ReturnType<typeof testKatalogu>, kalem: string, karmasiklik: string) =>
  k.hucreler.find((h) => h.kalem === kalem && h.karmasiklik === karmasiklik);

describe('katalog önerisi (sürüm 1)', () => {
  it('boş kalibrasyonda bütün alanlar eksik ve öneri çıkmaz', () => {
    expect(kalibrasyonEksikleri({})).toEqual([
      'paraBirimi', 'bazYil', 'saatlikKurus', 'asgariEkIsKurus', 'yuvarlamaKurus', 'yuvarlamaYonu', 'aciliyetBp',
      'yilCarpanlari', 'bakimKapsami', 'cevaplar', 'siteBantlari', 'bakimTarifesi', 'kdvOraniBp',
    ]);
    expect(katalogOner({})).toMatchObject({ tur: 'eksik' });
    expect(katalogOner(null)).toMatchObject({ tur: 'eksik' });
  });

  it('senaryosuz kalibrasyon geçerli (`cevaplar: {}`), alan yoksa eksik; açıkça verilmemiş aciliyet eksik, null geçerli', () => {
    const g = testKalibrasyonu();
    const senaryosuz = katalogOner({ ...g, cevaplar: {} });
    expect(senaryosuz.tur).toBe('oneri');
    if (senaryosuz.tur === 'oneri') expect(senaryosuz.katalog.hucreler.every((h) => h.kaynak === 'yok' && h.birimKurus === null)).toBe(true);
    const cevapsiz: Partial<typeof g> = { ...g };
    delete cevapsiz.cevaplar;
    expect(kalibrasyonEksikleri(cevapsiz)).toEqual(['cevaplar']);
    expect(kalibrasyonEksikleri({ ...g, asgariEkIsKurus: null, bakimTarifesi: null, kdvOraniBp: null })).toEqual([]);
    expect(kalibrasyonEksikleri({ ...g, siteBantlari: { backendsiz: { altKurus: 5, ustKurus: 5 }, backendli: { altKurus: 1, ustKurus: 2 } } }))
      .toEqual(['siteBantlari']);
    const aciliyetsiz: Partial<typeof g> = { ...g };
    delete aciliyetsiz.aciliyetBp;
    expect(kalibrasyonEksikleri(aciliyetsiz)).toEqual(['aciliyetBp']);
    expect(kalibrasyonEksikleri({ ...g, aciliyetBp: null })).toEqual([]);
    expect(kalibrasyonEksikleri({ ...g, saatlikKurus: 0 })).toEqual(['saatlikKurus']);
    expect(kalibrasyonEksikleri({ ...g, aciliyetBp: 10_000 })).toEqual(['aciliyetBp']);
  });

  it('cevaplı hücre senaryo, oran zinciri olan hücre oran, kalan yok; efor bandı birimden', () => {
    const k = testKatalogu();
    expect(k.surum).toBe(1);
    expect(k.hucreler).toHaveLength(14 * 3);
    expect(hucre(k, 'yeni_sayfa', 'orta')).toEqual({ kalem: 'yeni_sayfa', karmasiklik: 'orta', birimKurus: 800_000, kaynak: 'senaryo', eforBandi: 'b5' });
    // basit→orta oranı 2,00 (yalnız yeni sayfa); orta→yüksek oranı 2,00 ve 2,50'nin medyanı 2,25.
    expect(hucre(k, 'sayfa_revizyonu', 'orta')).toMatchObject({ birimKurus: 200_000, kaynak: 'oran', eforBandi: 'b3' });
    expect(hucre(k, 'sayfa_revizyonu', 'yuksek')).toMatchObject({ birimKurus: 450_000, kaynak: 'oran' });
    expect(hucre(k, 'form', 'basit')).toMatchObject({ birimKurus: 300_000, kaynak: 'oran' });
    expect(hucre(k, 'form', 'yuksek')).toMatchObject({ birimKurus: 1_350_000, kaynak: 'oran' });
    expect(hucre(k, 'entegrasyon', 'basit')).toMatchObject({ birimKurus: 500_000, kaynak: 'oran' });
    expect(hucre(k, 'hata_duzeltme', 'basit')).toMatchObject({ birimKurus: 50_000, kaynak: 'senaryo', eforBandi: 'b1' });
    expect(hucre(k, 'yonetim_paneli', 'orta')).toEqual({ kalem: 'yonetim_paneli', karmasiklik: 'orta', birimKurus: null, kaynak: 'yok', eforBandi: null });
    expect(k.hucreler.some((h) => (h.kalem as string) === 'diger')).toBe(false);
  });

  it('tek karmaşıklık cevaplıysa oran yoktur; hücreler boş kalır', () => {
    const g = testKalibrasyonu();
    const hucreler = hucreleriTuret({ ...g, cevaplar: { ...g.cevaplar, R01: null, R03: null, R07: null } });
    const bul = (kalem: string, karmasiklik: string) => hucreler.find((h) => h.kalem === kalem && h.karmasiklik === karmasiklik);
    expect(bul('form', 'basit')).toMatchObject({ birimKurus: null, kaynak: 'yok' });
    expect(bul('yeni_sayfa', 'orta')).toMatchObject({ birimKurus: 800_000, kaynak: 'senaryo' });
  });

  it('deterministik: aynı kalibrasyon aynı katalog; senaryo kontrolü cevap ile hesabı yan yana verir', () => {
    expect(katalogOner(testKalibrasyonu())).toEqual(katalogOner(testKalibrasyonu()));
    const r = katalogOner(testKalibrasyonu());
    if (r.tur !== 'oneri') throw new Error('öneri bekleniyordu');
    expect(r.senaryoKontrol.find((s) => s.kod === 'R01')).toEqual({ kod: 'R01', cevapKurus: 400_000, hesapKurus: 400_000 });
    // Asgari ek iş bedeli tek hata düzeltmesini yukarı çeker.
    expect(r.senaryoKontrol.find((s) => s.kod === 'R10')).toEqual({ kod: 'R10', cevapKurus: 50_000, hesapKurus: 300_000 });
    expect(r.senaryoKontrol.find((s) => s.kod === 'R09')).toEqual({ kod: 'R09', cevapKurus: null, hesapKurus: null });
  });

  it('kodda varsayılan TL yok: sözlükler fiyat taşımaz, kaynaklarda sabit kuruş ataması yok', () => {
    expect(Object.keys(FIYAT_KALEMLERI).sort()).toEqual([...KalemKoduSemasi.options].sort());
    for (const s of REFERANS_SENARYOLAR) expect(Object.keys(s).sort()).toEqual(['adet', 'kalem', 'karmasiklik', 'kod', 'metin']);
    const kok = new URL('../../src/fiyat/', import.meta.url);
    const kaynaklar = readdirSync(kok).map((d) => readFileSync(new URL(d, kok), 'utf8'));
    kaynaklar.push(readFileSync(new URL('../../../contracts/src/fiyat.ts', import.meta.url), 'utf8'));
    for (const metin of kaynaklar) expect(metin).not.toMatch(/(?:Kurus|kurus)\s*[:=]\s*\d|\?\?\s*\d{3,}/);
  });
});
