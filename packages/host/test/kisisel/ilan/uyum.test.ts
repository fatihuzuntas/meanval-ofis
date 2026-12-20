import { describe, expect, it } from 'vitest';
import {
  BASLAYALIM_SORUSU, IlanHatasi, ilanGezinmeAnaMakineleri, ilanlariTekillestir, ilanOnayServisiKur, kaynakDenetle, provaYurut, uyumPuani,
  type HamIlan, type IlanKaydi, type ProvaAdimi, type SirketKaynagi,
} from '../../../src/kisisel/ilan/uyum.js';

// Yalnız sentetik ilanlar; ağ ve gerçek CV yok.
const SIRKETLER: readonly SirketKaynagi[] = [
  { id: 'ornek', anaMakine: 'ornek-sirket.com.tr', yolOneki: '/kariyer' },
  { id: 'tumu', anaMakine: 'acik-sirket.com' },
];

const ham = (url: string, ek: Partial<HamIlan> = {}): HamIlan => ({
  url, baslik: 'Kıdemli TypeScript Geliştirici', aciklama: 'Node.js, React ve SQLite deneyimi; uzaktan çalışma.', ...ek,
});

const kayit = (url: string, ek: Partial<HamIlan> = {}): IlanKaydi => {
  const [ilan] = ilanlariTekillestir([ham(url, ek)], SIRKETLER).ilanlar;
  if (ilan === undefined) throw new Error('sentetik ilan geçersiz');
  return ilan;
};

describe('kaynakDenetle', () => {
  it.each([
    ['https://www.kariyer.net/is-ilani/abc-123', 'kariyer_net', null],
    ['https://kariyer.net/is-ilani/abc-123', 'kariyer_net', null],
    ['https://kariyerkapisi.cbiko.gov.tr/ilan/9', 'kariyer_kapisi', null],
    ['https://isealimkariyerkapisi.cbiko.gov.tr/ilan/9', 'kariyer_kapisi', null],
    ['https://esube.iskur.gov.tr/Istihdam/IsIlanDetay?id=5', 'iskur', null],
    ['https://ornek-sirket.com.tr/kariyer/ilan/7', 'sirket', 'ornek'],
    ['https://www.ornek-sirket.com.tr/kariyer', 'sirket', 'ornek'],
    ['https://acik-sirket.com/herhangi/yol', 'sirket', 'tumu'],
  ] as const)('%s → %s', (url, kaynak, sirketId) => {
    expect(kaynakDenetle(url, SIRKETLER)).toMatchObject({ gecerli: true, kaynak, sirketId });
  });

  it.each([
    ['https://kariyer.net.sahte-alan.com/is-ilani/1', 'izinsiz_kaynak'],
    ['https://sahtekariyer.net/is-ilani/1', 'izinsiz_kaynak'],
    ['https://iskur.gov.tr.example.org/ilan', 'izinsiz_kaynak'],
    ['https://alt.ornek-sirket.com.tr/kariyer/1', 'izinsiz_kaynak'],
    ['https://ornek-sirket.com.tr.kotu.com/kariyer/1', 'izinsiz_kaynak'],
    ['https://kariyer.net:8443/is-ilani/1', 'izinsiz_kaynak'],
    ['https://ornek-sirket.com.tr:8080/kariyer/1', 'izinsiz_kaynak'],
    ['https://ornek-sirket.com.tr/blog/1', 'yol_kapsam_disi'],
    ['https://ornek-sirket.com.tr/kariyer-sahte/1', 'yol_kapsam_disi'],
    ['http://www.kariyer.net/is-ilani/1', 'https_degil'],
    ['https://kullanici:sifre@kariyer.net/is-ilani/1', 'kimlik_bilgisi'],
    ['kariyer.net/is-ilani/1', 'gecersiz_url'],
    ['', 'gecersiz_url'],
  ] as const)('%s reddedilir (%s)', (url, neden) => {
    expect(kaynakDenetle(url, SIRKETLER)).toEqual({ gecerli: false, neden });
  });
});

describe('ilanlariTekillestir', () => {
  it('eşdeğer URL\'ler (www, büyük harf, sondaki /, parça, izleme ve sorgu sırası) tek ilan olur', () => {
    const s = ilanlariTekillestir([
      ham('https://www.kariyer.net/is-ilani/abc?b=2&a=1'),
      ham('https://KARIYER.NET/is-ilani/abc/?a=1&b=2#detay'),
      ham('https://kariyer.net/is-ilani/abc?utm_source=x&a=1&fbclid=y&b=2'),
    ], SIRKETLER);
    expect(s.ilanlar).toHaveLength(1);
    expect(s.yinelenen).toBe(2);
    expect(s.ilanlar[0]?.anahtar).toBe('kariyer_net|url|https://kariyer.net/is-ilani/abc?a=1&b=2');
  });

  it('ana makinenin sonundaki nokta ayrı ilan anahtarı üretmez', () => {
    const s = ilanlariTekillestir([
      ham('https://kariyer.net./is-ilani/1'),
      ham('https://kariyer.net/is-ilani/1'),
      ham('https://www.kariyer.net../is-ilani/1'),
    ], SIRKETLER);
    expect(s.ilanlar).toHaveLength(1);
    expect(s.yinelenen).toBe(2);
    expect(s.ilanlar[0]?.normalUrl).toBe('https://kariyer.net/is-ilani/1');
  });

  it('ilan kimliği varsa farklı URL\'ler aynı kaynakta birleşir, farklı kaynakta ayrı kalır', () => {
    const s = ilanlariTekillestir([
      ham('https://www.kariyer.net/is-ilani/a', { ilanId: '42' }),
      ham('https://www.kariyer.net/is-ilani/b', { ilanId: '42' }),
      ham('https://esube.iskur.gov.tr/ilan/a', { ilanId: '42' }),
      ham('https://www.kariyer.net/is-ilani/c', { ilanId: '43' }),
    ], SIRKETLER);
    expect(s.ilanlar.map(i => i.anahtar)).toEqual(['kariyer_net|id|42', 'iskur|id|42', 'kariyer_net|id|43']);
    expect(s.yinelenen).toBe(1);
  });

  it('izinsiz kaynaklar listeye girmez, nedenleriyle raporlanır', () => {
    const s = ilanlariTekillestir([
      ham('https://linkedin.com.sahte-alan.com/jobs/view/1'),
      ham('https://kariyer.net.sahte-alan.com/x'),
      ham('https://kariyer.net/x'),
    ], SIRKETLER);
    expect(s.ilanlar).toHaveLength(1);
    expect(s.reddedilen.map(r => r.neden)).toEqual(['izinsiz_kaynak', 'izinsiz_kaynak']);
  });
});

describe('LinkedIn hazır kaynak (4 Ara 2026, kullanıcı: LinkedIn serbest)', () => {
  it.each([
    'https://linkedin.com/jobs/view/1',
    'https://www.linkedin.com/jobs/view/1',
    'https://tr.linkedin.com/jobs/view/1',
    'https://LinkedIn.COM./jobs/view/1',
  ])('%s → linkedin', url => {
    expect(kaynakDenetle(url, SIRKETLER)).toMatchObject({ gecerli: true, kaynak: 'linkedin', sirketId: null });
  });

  it.each([
    'https://notlinkedin.com/ilan/1',
    'https://linkedin.com.kotu.com/jobs/view/1',
    'https://lnkd.in/abc123',
  ])('%s → izinsiz_kaynak (benzer ad ya da kısa bağlantı kaynak değil)', url => {
    expect(kaynakDenetle(url, SIRKETLER)).toEqual({ gecerli: false, neden: 'izinsiz_kaynak' });
  });

  it('LinkedIn ilanları kimlikle tekilleşir', () => {
    const s = ilanlariTekillestir([
      ham('https://www.linkedin.com/jobs/view/1', { ilanId: '1' }),
      ham('https://tr.linkedin.com/jobs/view/1', { ilanId: '1' }),
    ], SIRKETLER);
    expect(s.ilanlar.map(i => i.anahtar)).toEqual(['linkedin|id|1']);
    expect(s.yinelenen).toBe(1);
  });

  it('gezinme listesinde seçilince alt alanlı, şirket olarak eklenen LinkedIn de atlanmaz', () => {
    expect(ilanGezinmeAnaMakineleri(['linkedin'], [{ id: 'li', anaMakine: 'linkedin.com', yolOneki: '/company/x' }])).toEqual([
      { anaMakine: 'linkedin.com', altAlan: true },
      { anaMakine: 'linkedin.com', altAlan: false, yolOneki: '/company/x' },
    ]);
  });
});

describe('uyumPuani', () => {
  const ilan = ham('https://kariyer.net/x', { etiketler: ['İstanbul'] });

  it.each([
    [[], 0, [], true],
    [['  ', ''], 0, [], true],
    [['TypeScript', 'react', 'İSTANBUL'], 100, [], false],
    [['Go', 'Rust'], 0, ['Go', 'Rust'], false],
    [['TypeScript', 'Go', 'Rust'], 33, ['Go', 'Rust'], false],
    [['TypeScript', 'Go'], 50, ['Go'], false],
    [['typescript', 'TypeScript', 'Go'], 50, ['Go'], false],
  ] as const)('%j → %i', (olcutler, puan, eksik, olcutYok) => {
    const u = uyumPuani(ilan, olcutler);
    expect(u).toMatchObject({ puan, eksik, olcutYok });
    expect(u.puan).toBeGreaterThanOrEqual(0);
    expect(u.puan).toBeLessThanOrEqual(100);
  });

  it('ölçüt alt dizeyle değil harf/rakam sınırında eşleşir', () => {
    const js = { baslik: 'Kıdemli JavaScript geliştirici', aciklama: 'Google ürünleri, NoSQL, C++ ve Node.js (v20)' };
    expect(uyumPuani(js, ['Java', 'Go', 'SQL'])).toMatchObject({ puan: 0, eksik: ['Java', 'Go', 'SQL'] });
    expect(uyumPuani(js, ['JavaScript', 'C++', 'node.js', 'NoSQL'])).toMatchObject({ puan: 100, eksik: [] });
  });
});

describe('Başlayalım mı? onayı ve prova', () => {
  const OLCUTLER = ['TypeScript', 'Go'];
  const PLAN: readonly ProvaAdimi[] = [
    { tur: 'sayfa_ac', aciklama: 'İlan sayfası' },
    { tur: 'alan_doldur', aciklama: 'Ad alanı (sentetik)' },
    { tur: 'sifre', aciklama: 'Hesap şifresi' },
    { tur: 'alan_doldur', aciklama: 'Ön yazı' },
  ];

  it('önizleme tek ilana bağlı özet ve soruyu taşır', () => {
    const servis = ilanOnayServisiKur();
    const o = servis.onizle(kayit('https://kariyer.net/x'), OLCUTLER);
    expect(o.soru).toBe(BASLAYALIM_SORUSU);
    expect(o.ozet).toEqual({
      baslik: 'Kıdemli TypeScript Geliştirici', url: 'https://kariyer.net/x',
      aciklama: 'Node.js, React ve SQLite deneyimi; uzaktan çalışma.', etiketler: [], puan: 50, eksik: ['Go'],
    });
  });

  it('ret sıfır prova adımı üretir; ardından kabul de başlatmaz', () => {
    const servis = ilanOnayServisiKur();
    const ilan = kayit('https://kariyer.net/x');
    const { onizlemeHash } = servis.onizle(ilan, OLCUTLER);
    const ret = servis.yanitla({ ilan, olcutler: OLCUTLER, onizlemeHash, karar: 'ret' });
    expect(ret).toMatchObject({ karar: 'ret', baslangic: [], tekrar: false });
    expect(provaYurut(ret, PLAN)).toEqual({ anahtar: ilan.anahtar, durum: 'reddedildi', yapilan: [], bekleyen: null });
    const sonra = servis.yanitla({ ilan, olcutler: OLCUTLER, onizlemeHash, karar: 'kabul' });
    expect(sonra).toMatchObject({ karar: 'ret', baslangic: [], tekrar: true });
  });

  it('kabul tek başlangıç üretir; prova şifre adımında kullanıcıyı bekler', () => {
    const servis = ilanOnayServisiKur();
    const ilan = kayit('https://kariyer.net/x');
    const { onizlemeHash } = servis.onizle(ilan, OLCUTLER);
    const kabul = servis.yanitla({ ilan, olcutler: OLCUTLER, onizlemeHash, karar: 'kabul' });
    expect(kabul.baslangic.map(a => a.tur)).toEqual(['basla']);
    const p = provaYurut(kabul, PLAN);
    expect(p.durum).toBe('kullanici_bekleniyor');
    expect(p.yapilan.map(a => a.tur)).toEqual(['basla', 'sayfa_ac', 'alan_doldur']);
    expect(p.bekleyen?.tur).toBe('sifre');
  });

  it('CAPTCHA adımı da bekletir; insan adımı yoksa prova tamamlanır', () => {
    const servis = ilanOnayServisiKur();
    const ilan = kayit('https://acik-sirket.com/ilan/1');
    const kabul = servis.yanitla({ ilan, olcutler: [], onizlemeHash: servis.onizle(ilan, []).onizlemeHash, karar: 'kabul' });
    expect(provaYurut(kabul, [{ tur: 'captcha', aciklama: 'Doğrulama' }]).bekleyen?.tur).toBe('captcha');
    const tamam = provaYurut(kabul, [{ tur: 'basla', aciklama: 'yinelenen' }, { tur: 'sayfa_ac', aciklama: 'İlan' }]);
    expect(tamam).toMatchObject({ durum: 'tamam', bekleyen: null });
    expect(tamam.yapilan.filter(a => a.tur === 'basla')).toHaveLength(1);
  });

  it('yinelenen onay ikinci başlangıç üretmez (aynı hash ya da aynı ilanın yeni önizlemesi)', () => {
    const servis = ilanOnayServisiKur();
    const ilan = kayit('https://kariyer.net/x');
    const { onizlemeHash } = servis.onizle(ilan, OLCUTLER);
    servis.yanitla({ ilan, olcutler: OLCUTLER, onizlemeHash, karar: 'kabul' });
    const tekrar = servis.yanitla({ ilan, olcutler: OLCUTLER, onizlemeHash, karar: 'kabul' });
    expect(tekrar).toMatchObject({ karar: 'kabul', baslangic: [], tekrar: true });
    expect(provaYurut(tekrar, PLAN)).toEqual({ anahtar: ilan.anahtar, durum: 'tekrar', yapilan: [], bekleyen: null });
    const yeni = servis.onizle(ilan, ['TypeScript']);
    const ikinci = servis.yanitla({ ilan, olcutler: ['TypeScript'], onizlemeHash: yeni.onizlemeHash, karar: 'kabul' });
    expect(ikinci).toMatchObject({ baslangic: [], tekrar: true });
  });

  it('onay başka ilana ya da değişmiş ölçütlere taşınamaz', () => {
    const servis = ilanOnayServisiKur();
    const ilan = kayit('https://kariyer.net/x');
    const baska = kayit('https://kariyer.net/y');
    const { onizlemeHash } = servis.onizle(ilan, OLCUTLER);
    expect(() => servis.yanitla({ ilan: baska, olcutler: OLCUTLER, onizlemeHash, karar: 'kabul' })).toThrow(IlanHatasi);
    expect(() => servis.yanitla({ ilan, olcutler: ['Go'], onizlemeHash, karar: 'kabul' })).toThrow(/Önizleme değişti/);
    // Aynı puan ve eksik, farklı eşleşen ölçüt: eski onay geçmez.
    expect(() => servis.yanitla({ ilan, olcutler: ['Kıdemli', 'Go'], onizlemeHash, karar: 'kabul' })).toThrow(IlanHatasi);
    expect(servis.yanitla({ ilan: baska, olcutler: OLCUTLER, onizlemeHash: servis.onizle(baska, OLCUTLER).onizlemeHash, karar: 'kabul' }).tekrar).toBe(false);
  });

  it('açıklama değişirse eski onay geçmez; yeni önizleme yeni metni gösterir ve başlatır', () => {
    const servis = ilanOnayServisiKur();
    const ilan = kayit('https://kariyer.net/x');
    const eski = servis.onizle(ilan, OLCUTLER);
    const degisen = kayit('https://kariyer.net/x', { aciklama: ilan.aciklama.replace('uzaktan', 'ofisten') });
    const yeni = servis.onizle(degisen, OLCUTLER);
    // Anahtar, URL, başlık ve puan aynı; yalnız açıklama farklı.
    expect(yeni.anahtar).toBe(eski.anahtar);
    expect({ ...yeni.ozet, aciklama: '' }).toEqual({ ...eski.ozet, aciklama: '' });
    expect(yeni.ozet.aciklama).toContain('ofisten');
    expect(yeni.onizlemeHash).not.toBe(eski.onizlemeHash);
    let hata: unknown;
    try {
      servis.yanitla({ ilan: degisen, olcutler: OLCUTLER, onizlemeHash: eski.onizlemeHash, karar: 'kabul' });
    } catch (e) {
      hata = e;
    }
    expect(hata).toBeInstanceOf(IlanHatasi);
    expect((hata as IlanHatasi).kod).toBe('onizleme_degisti');
    const kabul = servis.yanitla({ ilan: degisen, olcutler: OLCUTLER, onizlemeHash: yeni.onizlemeHash, karar: 'kabul' });
    expect(kabul).toMatchObject({ karar: 'kabul', tekrar: false });
    expect(kabul.baslangic.map(a => a.tur)).toEqual(['basla']);
  });

  it('etiketler (konum, çalışma biçimi) değişirse eski onay geçmez; özet yeni etiketleri gösterir', () => {
    const servis = ilanOnayServisiKur();
    const ilan = kayit('https://kariyer.net/x', { etiketler: ['Uzaktan', 'İstanbul'] });
    const eski = servis.onizle(ilan, ['TypeScript']);
    expect(eski.ozet.etiketler).toEqual(['Uzaktan', 'İstanbul']);
    const degisen = kayit('https://kariyer.net/x', { etiketler: ['Ofiste', 'Ankara'] });
    // Ölçüt başlıkta geçer: puan ve eşleşme aynı, yalnız etiketler farklı.
    expect(uyumPuani(degisen, ['TypeScript'])).toEqual(uyumPuani(ilan, ['TypeScript']));
    const yeni = servis.onizle(degisen, ['TypeScript']);
    expect(yeni.ozet.etiketler).toEqual(['Ofiste', 'Ankara']);
    expect(yeni.onizlemeHash).not.toBe(eski.onizlemeHash);
    expect(() => servis.yanitla({ ilan: degisen, olcutler: ['TypeScript'], onizlemeHash: eski.onizlemeHash, karar: 'kabul' }))
      .toThrow(IlanHatasi);
    const kabul = servis.yanitla({ ilan: degisen, olcutler: ['TypeScript'], onizlemeHash: yeni.onizlemeHash, karar: 'kabul' });
    expect(kabul.baslangic.map(a => a.tur)).toEqual(['basla']);
  });
});
