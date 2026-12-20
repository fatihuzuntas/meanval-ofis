import { describe, expect, it } from 'vitest';
import { ilanAyariCoz } from '../../../src/kisisel/ilan/ayar.js';
import {
  gorulenSatirlari, SONUC_AZAMI_BAYT, SONUC_AZAMI_SATIR, SONUC_AZAMI_SATIR_BAYT, sonucAyristir,
} from '../../../src/kisisel/ilan/iceAl.js';

const AYAR = ilanAyariCoz({
  etkin: true,
  kaynaklar: ['kariyer_net', 'kariyer_kapisi', 'iskur'],
  sirketler: [{ id: 'ornek', ad: 'Örnek A.Ş.', adres: 'https://ornek-sirket.com.tr/kariyer' }],
  arama: { anahtarKelimeler: ['TypeScript'] },
  olcutler: ['TypeScript', 'Node.js', 'İstanbul'],
  esikPuan: 60,
});

const jsonl = (...satirlar: unknown[]): string =>
  satirlar.map(s => (typeof s === 'string' ? s : JSON.stringify(s))).join('\n');

describe('sonucAyristir', () => {
  it('geçerli ilan ve başvuru satırlarını ayrıştırır, host\'ta puanlar', () => {
    const girdi = jsonl(
      {
        tur: 'ilan',
        url: 'https://www.kariyer.net/is-ilani/ts-1?utm_source=arama',
        ilanId: 'ts-1',
        baslik: 'Kıdemli TypeScript Geliştirici',
        sirket: 'Örnek Yazılım',
        konum: 'İstanbul',
        aciklama: 'Node.js ve SQLite ile servis geliştirme.',
        etiketler: ['İstanbul', 'Uzaktan'],
      },
      {
        tur: 'ilan',
        url: 'https://ornek-sirket.com.tr/kariyer/ilan/9',
        baslik: 'Java Geliştirici',
        aciklama: 'Spring Boot deneyimi.',
      },
      {
        tur: 'basvuru',
        url: 'https://kariyer.net/is-ilani/ts-1',
        ilanId: 'ts-1',
        durum: 'gonderildi',
        not: 'Ön yazı eklendi',
      },
    );

    const s = sonucAyristir(girdi, AYAR);
    expect(s.bozukSatir).toBe(0);
    expect(s.reddedilen).toEqual([]);
    expect(s.yinelenen).toBe(0);
    expect(s.ilanlar).toHaveLength(2);
    expect(s.ilanlar[0]).toMatchObject({
      anahtar: 'kariyer_net|id|ts-1',
      kaynak: 'kariyer_net',
      sirketId: null,
      url: 'https://kariyer.net/is-ilani/ts-1',
      puan: 100,
      eslesen: ['TypeScript', 'Node.js', 'İstanbul'],
      eksik: [],
      durum: 'uygun',
    });
    expect(s.ilanlar[1]).toMatchObject({
      kaynak: 'sirket',
      sirketId: 'ornek',
      puan: 0,
      durum: 'yeni',
      sirket: null,
      konum: null,
    });
    expect(s.basvurular).toEqual([{
      anahtar: 'kariyer_net|id|ts-1',
      kaynak: 'kariyer_net',
      sirketId: null,
      url: 'https://kariyer.net/is-ilani/ts-1',
      ilanId: 'ts-1',
      durum: 'gonderildi',
      kayitDurumu: 'basvuruldu',
      not: 'Ön yazı eklendi',
    }]);
  });

  it('kapalı hazır kaynakları (LinkedIn dahil), kısa bağlantı, http ve izinsiz ana makineyi reddeder', () => {
    const kisitli = { ...AYAR, kaynaklar: ['kariyer_net'] as const };
    const girdi = jsonl(
      { tur: 'ilan', url: 'https://www.linkedin.com/jobs/view/1', baslik: 'LI', aciklama: 'x' },
      { tur: 'ilan', url: 'https://lnkd.in/abc', baslik: 'Kısa', aciklama: 'x' },
      { tur: 'ilan', url: 'http://www.kariyer.net/is-ilani/1', baslik: 'HTTP', aciklama: 'x' },
      { tur: 'ilan', url: 'https://bilinmeyen-site.example/ilan/1', baslik: 'Yabancı', aciklama: 'x' },
      { tur: 'ilan', url: 'https://ornek-sirket.com.tr/blog/1', baslik: 'Yol dışı', aciklama: 'x' },
      { tur: 'ilan', url: 'https://esube.iskur.gov.tr/ilan/5', baslik: 'Kapalı kaynak', aciklama: 'x' },
      { tur: 'basvuru', url: 'https://tr.linkedin.com/jobs/view/2', durum: 'gonderildi' },
      { tur: 'ilan', url: 'https://kariyer.net/is-ilani/ok', baslik: 'Geçerli', aciklama: 'TypeScript' },
    );

    const s = sonucAyristir(girdi, kisitli);
    expect(s.ilanlar.map(i => i.url)).toEqual(['https://kariyer.net/is-ilani/ok']);
    expect(s.basvurular).toEqual([]);
    expect(s.reddedilen.map(r => r.neden)).toEqual([
      'izinsiz_kaynak',
      'izinsiz_kaynak',
      'https_degil',
      'izinsiz_kaynak',
      'yol_kapsam_disi',
      'izinsiz_kaynak',
      'izinsiz_kaynak',
    ]);
  });

  it('bozuk JSON, katı şema ihlali ve >8 KiB satır diğer geçerli satırları düşürmez', () => {
    const uzunSatir = JSON.stringify({
      tur: 'ilan',
      url: 'https://kariyer.net/is-ilani/uzun',
      baslik: 'Uzun',
      aciklama: 'a'.repeat(SONUC_AZAMI_SATIR_BAYT),
    });
    const girdi = jsonl(
      '{bozuk json',
      { tur: 'ilan', url: 'https://kariyer.net/is-ilani/ekstra', baslik: 'Ekstra', aciklama: 'x', puan: 100 },
      { tur: 'bilinmeyen', url: 'https://kariyer.net/x' },
      uzunSatir,
      { tur: 'ilan', url: 'https://kariyer.net/is-ilani/saglam', baslik: 'Sağlam İlan', aciklama: 'TypeScript' },
    );

    const s = sonucAyristir(girdi, AYAR);
    expect(s.bozukSatir).toBe(4);
    expect(s.ilanlar.map(i => i.baslik)).toEqual(['Sağlam İlan']);
  });

  it('aynı ilan iki satırda tek kayıt olur; gönderildi başvurusu sonraki belirsiz satırla geri alınmaz', () => {
    const girdi = jsonl(
      { tur: 'ilan', url: 'https://www.kariyer.net/is-ilani/abc?utm_source=1', baslik: 'İlk Başlık', aciklama: 'TypeScript' },
      { tur: 'ilan', url: 'https://kariyer.net/is-ilani/abc/', baslik: 'İkinci Başlık', aciklama: 'Değişti' },
      { tur: 'basvuru', url: 'https://kariyer.net/is-ilani/abc', durum: 'belirsiz', not: 'bekliyor' },
      { tur: 'basvuru', url: 'https://www.kariyer.net/is-ilani/abc/', durum: 'gonderildi', not: 'tamam' },
      { tur: 'basvuru', url: 'https://kariyer.net/is-ilani/abc', durum: 'vazgecildi' },
    );

    const s = sonucAyristir(girdi, AYAR);
    expect(s.ilanlar).toHaveLength(1);
    expect(s.ilanlar[0]?.baslik).toBe('İlk Başlık');
    expect(s.basvurular).toHaveLength(1);
    expect(s.basvurular[0]).toMatchObject({ durum: 'gonderildi', kayitDurumu: 'basvuruldu', not: 'tamam' });
    expect(s.yinelenen).toBe(3);
  });

  it('300 satır ve 512 KiB dosya sınırlarını uygular', () => {
    const cokSatir = Array.from({ length: SONUC_AZAMI_SATIR + 15 }, (_, i) =>
      JSON.stringify({ tur: 'ilan', url: `https://kariyer.net/is-ilani/${i}`, baslik: `İlan ${i}`, aciklama: 'x' }),
    ).join('\n');
    const s1 = sonucAyristir(cokSatir, AYAR);
    expect(s1.satirSiniri).toBe(true);
    expect(s1.kesildi).toBe(false);
    expect(s1.ilanlar).toHaveLength(SONUC_AZAMI_SATIR);

    const ilk = JSON.stringify({ tur: 'ilan', url: 'https://kariyer.net/is-ilani/ilk', baslik: 'İlk', aciklama: 'x' });
    const dev = `${ilk}\n${'x'.repeat(SONUC_AZAMI_BAYT + 100)}`;
    const s2 = sonucAyristir(dev, AYAR);
    expect(s2.kesildi).toBe(true);
    expect(s2.ilanlar.map(i => i.baslik)).toEqual(['İlk']);
  });

  it('yüzde kodlamayla uzayan ilan ve başvuru adreslerini reddeder', () => {
    const url = `https://kariyer.net/${'ş'.repeat(400)}`;
    const s = sonucAyristir(jsonl(
      { tur: 'ilan', url, baslik: 'İlan', aciklama: '' },
      { tur: 'basvuru', url, durum: 'gonderildi' },
      { tur: 'ilan', url: 'https://kariyer.net/ilan/1', baslik: 'Sağlam', aciklama: '' },
    ));
    expect(s.bozukSatir).toBe(2);
    expect(s.ilanlar.map(i => i.baslik)).toEqual(['Sağlam']);
    expect(s.basvurular).toEqual([]);
  });
});

describe('gorulenSatirlari', () => {
  it('yalnız ilan kimliği parametrelerini tutar ve e-posta değerlerini siler', () => {
    const mevcut = 'https://kariyer.net/ilan?jobId=1&email=aday%40ornek.test&token=gizli\n';
    const yeni = 'https://kariyer.net/ilan?ID=2&no=aday%40ornek.test&basvuruAnahtari=gizli';
    expect(gorulenSatirlari(mevcut, [yeni])).toBe('https://kariyer.net/ilan?jobId=1\nhttps://kariyer.net/ilan?ID=2\n');
  });

  it('izinli kimlik adlarını korur, diğerlerini ve kodlanmış e-postaları atar', () => {
    const adres = 'https://kariyer.net/ilan?id=1&ilanid=2&ilan_id=3&jobid=4&job_id=5&ilanno=6&no=7'
      + '&ID=kisi%40ornek.test&job_id_extra=8&token=gizli';
    expect(gorulenSatirlari('', [adres])).toBe(
      'https://kariyer.net/ilan?id=1&ilan_id=3&ilanid=2&ilanno=6&job_id=5&jobid=4&no=7\n',
    );
  });

  it('kimliği sorguda taşıyan farklı ilanlar ayrı satır kalır; oturum kimliği ve uzun ya da özel karakterli değer atılır', () => {
    const iskur = 'https://esube.iskur.gov.tr/Istihdam/AcikIsIlanDetay.aspx?uiID=';
    expect(gorulenSatirlari('', [
      iskur + '1', iskur + '2', 'https://ornek.com.tr/detay?pid=1', 'https://ornek.com.tr/detay?pid=2',
      'https://boards.greenhouse.io/acme?gh_jid=77&gh_src=x',
    ])).toBe([
      iskur + '1', iskur + '2', 'https://ornek.com.tr/detay?pid=1', 'https://ornek.com.tr/detay?pid=2',
      'https://boards.greenhouse.io/acme?gh_jid=77', '',
    ].join('\n'));
    expect(gorulenSatirlari('', ['https://ornek.com.tr/detay?pid=a%20b&jsessionid=abc&sid=1&ilanNo=' + 'x'.repeat(65)]))
      .toBe('https://ornek.com.tr/detay\n');
  });

  it('normalleştirilmiş yeni adresleri tekilleştirip ekler ve üst sınırda en eskileri atar', () => {
    const ilk = gorulenSatirlari(
      'https://kariyer.net/is-ilani/1\n\nhttps://www.kariyer.net/is-ilani/2/?utm_source=x\n',
      ['https://kariyer.net/is-ilani/2', 'https://kariyer.net/is-ilani/3', 'https://kariyer.net/is-ilani/3'],
    );
    expect(ilk).toBe(
      'https://kariyer.net/is-ilani/1\nhttps://kariyer.net/is-ilani/2\nhttps://kariyer.net/is-ilani/3\n',
    );

    const kirpilmis = gorulenSatirlari(ilk, ['https://kariyer.net/is-ilani/4'], 2);
    expect(kirpilmis).toBe('https://kariyer.net/is-ilani/3\nhttps://kariyer.net/is-ilani/4\n');
    expect(gorulenSatirlari('', [])).toBe('');
  });
});
