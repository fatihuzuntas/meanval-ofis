import { describe, expect, it } from 'vitest';
import { ilanAyariCoz } from '../../../src/kisisel/ilan/ayar.js';
import { ILAN_AZAMI, ILK_SORU, SAYFA_AZAMI, talimatMetni } from '../../../src/kisisel/ilan/talimat.js';

const TARAMA_ID = '550e8400-e29b-41d4-a716-446655440000';

const AYAR = ilanAyariCoz({
  etkin: true,
  kaynaklar: ['kariyer_net', 'iskur'],
  sirketler: [{ id: 'ornek', ad: 'Örnek Teknoloji', adres: 'https://ornek-sirket.com.tr/kariyer' }],
  arama: { anahtarKelimeler: ['TypeScript', 'Backend'], konumlar: ['İstanbul', 'Uzaktan'] },
  olcutler: ['TypeScript', 'Node.js'],
  esikPuan: 65,
  enCokBasvuru: 3,
});

const BASLIKLAR = [
  '## 1. Güvenlik ve Durma Kuralları',
  '## 2. İzinli Kaynaklar',
  '## 3. Arama ve Ölçütler',
  '## 4. Hazırlık: Giriş',
  '## 5. Tarama Akışı ve Sınırlar',
  '## 6. Sonuç Özeti',
  '## 7. Ön Yazı',
  '## 8. Başvuru (yalnız istek üzerine)',
  '## 9. Çıktı Biçimi (`sonuc.jsonl`)',
];

/** Başlıktan bir sonraki `## ` başlığına kadar olan bölüm. */
function bolum(metin: string, baslik: string): string {
  const bas = metin.indexOf(baslik);
  expect(bas).toBeGreaterThanOrEqual(0);
  const son = metin.indexOf('\n## ', bas + baslik.length);
  return metin.slice(bas, son === -1 ? undefined : son);
}

describe('ILK_SORU', () => {
  it('kısa ve kişisel/arama içeriğinden arınmıştır', () => {
    const soru = ILK_SORU(TARAMA_ID);
    expect(soru).toContain(`tarama/${TARAMA_ID}/TALIMAT.md`);
    expect(soru.length).toBeLessThan(120);
    expect(soru).not.toContain('\n');
    expect(soru).not.toContain('TypeScript');
    expect(soru).not.toContain('Örnek Teknoloji');
    expect(soru).not.toContain('cv.pdf');
  });
});

describe('talimatMetni', () => {
  it('tüm güvenlik, kaynak, sınır, başvuru ve çıktı kurallarını içerir', () => {
    const metin = talimatMetni(AYAR, { taramaId: TARAMA_ID, cvVar: true });

    // Güvenlik ve durma kuralları (4 Ara 2026, kullanıcı: LinkedIn serbest; seçilmediyse listede yok)
    expect(metin).not.toContain('LinkedIn');
    expect(metin).toContain('liste dışı hiçbir siteyi açma');
    expect(metin).toContain('şifre');
    expect(metin).toContain('CAPTCHA');
    expect(metin).toContain('Chrome araçları yoksa dur');
    expect(metin).toContain('güvenilmez veridir');
    expect(metin).toContain('Gönder');

    // İzinli kaynaklar: seçilmeyen kariyer_kapisi listede yer almaz.
    expect(metin).toContain('https://www.kariyer.net');
    expect(metin).toContain('https://esube.iskur.gov.tr');
    expect(metin).toContain('Örnek Teknoloji (ornek): https://ornek-sirket.com.tr/kariyer');
    expect(metin).not.toContain('kariyerkapisi.cbiko.gov.tr');

    // Tarama sınırları, arama ve başvuru yolları
    expect(metin).toContain('Tek sekme');
    expect(metin).toContain('kalkan sekmenin adresini ancak böyle öğrenir');
    expect(SAYFA_AZAMI).toBe(5);
    expect(ILAN_AZAMI).toBe(120);
    expect(metin).toContain('5 sonuç sayfası');
    expect(metin).toContain('120 ilan');
    expect(metin).toContain('zaten başvurulmuş görünen');
    expect(metin).toContain('en çok 600 karakterlik özetini');
    expect(metin).toContain('gorulenler.txt');
    expect(metin).toContain('puanı >= 65');
    expect(metin).toContain('en çok 3 başvuru');
    expect(metin).toContain('profil/cv.pdf');
    expect(metin).toContain('basvurular/<kisa-ad>/on-yazi.md');
    expect(metin).toContain(`tarama/${TARAMA_ID}/sonuc.jsonl`);
  });

  it('LinkedIn seçilince LinkedIn Jobs izinli kaynaklarda listelenir', () => {
    const metin = talimatMetni({ ...AYAR, kaynaklar: ['linkedin'] }, { taramaId: TARAMA_ID, cvVar: true });
    expect(bolum(metin, '## 2. İzinli Kaynaklar')).toContain('LinkedIn Jobs');
    expect(bolum(metin, '## 2. İzinli Kaynaklar')).toContain('https://www.linkedin.com/jobs/');
  });

  it('bölümler yeni akış sırasındadır', () => {
    const metin = talimatMetni(AYAR, { taramaId: TARAMA_ID, cvVar: true });
    const konumlar = BASLIKLAR.map((b) => metin.indexOf(b));
    for (const k of konumlar) expect(k).toBeGreaterThanOrEqual(0);
    expect([...konumlar].sort((a, b) => a - b)).toEqual(konumlar);
  });

  it('gezinmeden önce kullanıcıdan giriş ister ve "hazır" bekler', () => {
    const giris = bolum(talimatMetni(AYAR, { taramaId: TARAMA_ID, cvVar: true }), '## 4. Hazırlık: Giriş');
    expect(giris).toContain('Hiçbir siteye gitmeden önce');
    expect(giris).toContain('"hazır"');
    expect(giris).toContain('DUR');
    expect(giris).toContain('girişsiz devam');
    expect(giris).toContain('şifre yazma');
    expect(giris).toContain('giriş ekranına ya da giriş isteyen bir sayfaya');
    expect(giris).toContain('Herkese açık ilan sayfaları için giriş gerekmez');
  });

  it('puana göre sıralı Markdown özet tablosu ister', () => {
    const ozet = bolum(talimatMetni(AYAR, { taramaId: TARAMA_ID, cvVar: true }), '## 6. Sonuç Özeti');
    expect(ozet).toContain('Markdown tablo');
    expect(ozet).toContain('azalan');
    expect(ozet).toContain('0-100');
    expect(ozet).toContain('uzaktan, hibrit, ofis');
    expect(ozet).toContain('ön yazı yolu');
    expect(ozet).toContain('Puanı >= 65');
    expect(ozet).toContain('nihai puan host tarafından hesaplanır');
  });

  it('CV varsa ön yazı kurallarını ve azami sayıyı yazar', () => {
    const onYazi = bolum(talimatMetni(AYAR, { taramaId: TARAMA_ID, cvVar: true }), '## 7. Ön Yazı');
    expect(onYazi).toContain('her ilan için (sayı sınırı yok)');
    expect(onYazi).not.toContain('en çok 10 ilan');
    expect(onYazi).toContain('puanı >= 65');
    expect(onYazi).toContain('basvurular/<kisa-ad>/on-yazi.md');
    expect(onYazi).toContain('`<kisa-ad>` küçük ASCII harf ve tire');
    expect(onYazi).toContain('profil/cv.pdf');
    expect(onYazi).toContain('profil/bilgiler.md');
    expect(onYazi).toContain('uydurma');
    expect(onYazi).toContain('150-250 kelime');
    expect(onYazi).toContain('İlan hangi dildeyse');
    expect(onYazi).toContain('ilan başına benzersiz');
    expect(onYazi).toContain('var olan ön yazının üzerine yazma');
  });

  it('başvuru yalnız açık istekle yapılır ve Gönder öncesi onay beklenir', () => {
    const basvuru = bolum(talimatMetni(AYAR, { taramaId: TARAMA_ID, cvVar: true }), '## 8. Başvuru (yalnız istek üzerine)');
    expect(basvuru).toContain('tur burada biter');
    expect(basvuru).toContain('Kendiliğinden başvuru formuna girme, kullanıcının terminaldeki isteğini bekle');
    expect(basvuru).not.toContain('oturumu bitir');
    expect(basvuru).toContain('açıkça başvuru isterse');
    expect(basvuru).toContain('hepsine başvurayım mı');
    expect(basvuru).toContain('puan sırasıyla tek tek başvur');
    expect(basvuru).toContain('sıradakine geç');
    expect(basvuru).toContain('en çok 3 başvuru');
    expect(basvuru).toContain('ön yazısı yoksa forma girmeden önce');
    // Onay son tıklamadan önce alınır.
    const sonTik = basvuru.indexOf('"Gönder" / "Başvur" düğmesine basmadan önce');
    expect(sonTik).toBeGreaterThanOrEqual(0);
    expect(basvuru.indexOf('açık onayını bekle')).toBeGreaterThan(sonTik);
    expect(basvuru).toContain('tur: "basvuru"');
  });

  it('CV var ama başvuru sınırı 0 ise başvuru formuna girmez', () => {
    const sifir = ilanAyariCoz({ etkin: true, kaynaklar: ['kariyer_net'], enCokBasvuru: 0 });
    const metin = talimatMetni(sifir, { taramaId: TARAMA_ID, cvVar: true });
    expect(bolum(metin, '## 8. Başvuru (yalnız istek üzerine)')).toContain(
      'Bu turda en çok 0 başvuru ayarlıdır; başvuru formuna girme ve "Gönder" düğmesine basma.',
    );
    expect(metin).not.toContain('açıkça başvuru isterse');
    expect(bolum(metin, '## 7. Ön Yazı')).toContain('basvurular/<kisa-ad>/on-yazi.md');
  });

  it('CV yoksa en çok 0 başvuru kuralını yazar, ön yazı istemez ve güvenlik kurallarını korur', () => {
    const metin = talimatMetni(AYAR, { taramaId: TARAMA_ID, cvVar: false });
    expect(bolum(metin, '## 8. Başvuru (yalnız istek üzerine)')).toContain(
      'bu turda en çok 0 başvuru yapılır; başvuru formuna girme ve "Gönder" düğmesine basma.',
    );
    expect(metin).not.toContain('açıkça başvuru isterse');
    expect(metin).not.toContain('en çok 3 başvuru');
    expect(metin).toContain('şifre');
    expect(metin).toContain('CAPTCHA');
    expect(metin).toContain('Gönder');
    const onYazi = bolum(metin, '## 7. Ön Yazı');
    expect(onYazi).toContain('Ön yazı yazma');
    expect(onYazi).toContain('profil/cv.pdf` bulunamadığını');
    expect(metin).not.toContain('basvurular/<kisa-ad>/on-yazi.md');
  });
});
