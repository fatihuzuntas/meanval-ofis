import { describe, expect, it } from 'vitest';
import {
  UYARI_AZAMI_ADAY, UYARI_AZAMI_BAYT, uyariAyristir,
} from '../../../src/kisisel/ilan/uyariAyristir.js';
import { BASLAYALIM_SORUSU, ilanOnayServisiKur, type SirketKaynagi } from '../../../src/kisisel/ilan/uyum.js';

// Yalnız sentetik uyarı gövdeleri; posta hesabı, ağ ve model yok.
const SIRKETLER: readonly SirketKaynagi[] = [{ id: 'ornek', anaMakine: 'ornek-sirket.com.tr', yolOneki: '/kariyer' }];
const KONU = 'Yeni iş ilanları';

const blok = (baslik: string, url: string, ek = 'İstanbul · Uzaktan'): string => `${baslik}\n${ek}\n${url}`;
const govde = (...bloklar: string[]): string => ['Merhaba kullanıcı, sana uygun ilanlar:', ...bloklar, 'Aboneliği yönet'].join('\n\n');

describe('uyariAyristir', () => {
  it('izinli dört kaynak geçer, sonuç onizle çağrısına doğrudan verilir', () => {
    const s = uyariAyristir({
      konu: KONU,
      govde: govde(
        blok('Kıdemli TypeScript Geliştirici', 'https://www.kariyer.net/is-ilani/ts-1'),
        blok('Yazılım Uzmanı', 'https://kariyerkapisi.cbiko.gov.tr/ilan/9'),
        blok('Bilgi İşlem Personeli', 'https://esube.iskur.gov.tr/Istihdam/IsIlanDetay?id=5'),
        blok('Node.js Geliştirici', 'https://ornek-sirket.com.tr/kariyer/ilan/7'),
      ),
    }, SIRKETLER);
    expect(s.ilanlar.map(i => [i.kaynak, i.sirketId])).toEqual([
      ['kariyer_net', null], ['kariyer_kapisi', null], ['iskur', null], ['sirket', 'ornek'],
    ]);
    expect(s.ilanlar[0]).toMatchObject({ baslik: 'Kıdemli TypeScript Geliştirici', aciklama: 'İstanbul · Uzaktan' });
    expect(s.belirsiz).toEqual([]);
    expect(s.reddedilen).toEqual([]);
    const ilan = s.ilanlar[0];
    if (ilan === undefined) throw new Error('ilan yok');
    const o = ilanOnayServisiKur().onizle(ilan, ['TypeScript', 'Uzaktan']);
    expect(o).toMatchObject({ anahtar: ilan.anahtar, soru: BASLAYALIM_SORUSU, ozet: { puan: 100 } });
  });

  it.each([
    ['http://www.kariyer.net/is-ilani/1', 'https_degil'],
    ['https://bilinmeyen-ilan.com/is/1', 'izinsiz_kaynak'],
    ['https://ornek-sirket.com.tr/blog/1', 'yol_kapsam_disi'],
    ['https://www.linkedin.cn/jobs/view/1', 'izinsiz_kaynak'],
    ['https://lnkd.in/abc123', 'izinsiz_kaynak'],
  ] as const)('%s elenir (%s)', (url, neden) => {
    const s = uyariAyristir({ konu: KONU, govde: govde(blok('Geliştirici', url)) }, SIRKETLER);
    expect(s.ilanlar).toEqual([]);
    expect(s.reddedilen).toEqual([{ url, neden }]);
  });

  it('izleme parametreli tekrar tek önizleme verir', () => {
    const s = uyariAyristir({
      konu: KONU,
      govde: govde(
        blok('Backend Geliştirici', 'https://www.kariyer.net/is-ilani/be-2?utm_source=eposta&utm_campaign=uyari'),
        blok('Backend Geliştirici', 'https://kariyer.net/is-ilani/be-2?fbclid=xyz'),
        blok('Backend Geliştirici', 'https://kariyer.net/is-ilani/be-2'),
      ),
    }, SIRKETLER);
    expect(s.ilanlar).toHaveLength(1);
    expect(s.yinelenen).toBe(2);
    const servis = ilanOnayServisiKur();
    const hashler = new Set(s.ilanlar.map(i => servis.onizle(i, ['Node.js']).onizlemeHash));
    expect(hashler.size).toBe(1);
  });

  it('belirsiz bloklarda tahmin yapılmaz', () => {
    const s = uyariAyristir({
      konu: KONU,
      govde: govde(
        // İki farklı ilan bağlantısı tek blokta: hangisinin başlığa ait olduğu belli değil.
        'Geliştirici\nhttps://kariyer.net/is-ilani/a\nhttps://kariyer.net/is-ilani/b',
        // Başlıksız bağlantı.
        'https://kariyer.net/is-ilani/c',
        // Tıklama izleyici: doğrudan ilan değil.
        blok('Analist', 'https://kariyer.net/tikla?hedef=https%3A%2F%2Fkariyer.net%2Fis-ilani%2Fd'),
        // Aşırı uzun başlık.
        blok('A'.repeat(201), 'https://kariyer.net/is-ilani/e'),
        // Aynı bağlantı iki kez (biri satır içinde) belirsiz sayılmaz.
        'Veri Mühendisi\nBaşvur: <https://kariyer.net/is-ilani/f>.\nhttps://kariyer.net/is-ilani/f',
      ),
    }, SIRKETLER);
    expect(s.belirsiz.map(b => b.neden)).toEqual(['coklu_url', 'baslik_yok', 'yonlendirme', 'uzun']);
    expect(s.ilanlar.map(i => [i.baslik, i.normalUrl])).toEqual([['Veri Mühendisi', 'https://kariyer.net/is-ilani/f']]);
  });

  it('ayraç çizgisi ve madde işareti blokları ayırır, CRLF desteklenir', () => {
    const s = uyariAyristir({
      konu: KONU,
      govde: '- Ürün Yöneticisi\r\nhttps://kariyer.net/is-ilani/p1\r\n-----\r\n• Test Uzmanı\r\nhttps://kariyer.net/is-ilani/p2',
    });
    expect(s.ilanlar.map(i => i.baslik)).toEqual(['Ürün Yöneticisi', 'Test Uzmanı']);
  });

  it('boş konu hiçbir şey ayrıştırmaz', () => {
    const s = uyariAyristir({ konu: '  ', govde: govde(blok('Geliştirici', 'https://kariyer.net/is-ilani/1')) });
    expect(s.ilanlar).toEqual([]);
    expect(s.konu).toBe('');
  });

  it('gövde 64 KiB UTF-8 sınırında kesilir, yarım son blok atılır', () => {
    const tek = blok('Geliştirici ğüşıöç', 'https://kariyer.net/is-ilani/x', 'Açıklama ' + 'ş'.repeat(600));
    const bloklar: string[] = [];
    for (let i = 0; Buffer.byteLength(bloklar.join('\n\n'), 'utf8') <= UYARI_AZAMI_BAYT + 1024; i++) {
      bloklar.push(tek.replace('/x', `/x${i}`));
    }
    const s = uyariAyristir({ konu: KONU, govde: bloklar.join('\n\n') });
    expect(s.kesildi).toBe(true);
    expect(s.adaySiniri).toBe(false);
    const sigan = bloklar.filter((_, i) => Buffer.byteLength(bloklar.slice(0, i + 1).join('\n\n'), 'utf8') <= UYARI_AZAMI_BAYT);
    // Sınıra tam sığan bloklar kalır; kesilen son blok atılır.
    expect(s.ilanlar).toHaveLength(sigan.length);
    for (const i of s.ilanlar) expect(i.aciklama).toBe(`Açıklama ${'ş'.repeat(600)}`);
  });

  it('blok sınırından sonra kesilen uzun dipnot önceki tamamlanmış ilanı atmaz', () => {
    const s = uyariAyristir({ konu: KONU, govde: `${blok('Analist', 'https://kariyer.net/is-ilani/a1')}\n\n${'x'.repeat(UYARI_AZAMI_BAYT + 10)}` });
    expect(s.kesildi).toBe(true);
    expect(s.ilanlar.map(i => i.baslik)).toEqual(['Analist']);
  });

  it('çok büyük ASCII gövde yalnız sınır kadar işlenir', () => {
    const buyuk = `${blok('Analist', 'https://kariyer.net/is-ilani/a1')}\n\n${'x\n'.repeat(10 * 1024 * 1024)}`;
    const s = uyariAyristir({ konu: KONU, govde: buyuk });
    expect(s.kesildi).toBe(true);
    expect(s.ilanlar).toHaveLength(1);
  });

  it('abonelik altbilgisi bağlantısı ilan sayılmaz', () => {
    const s = uyariAyristir({
      konu: KONU,
      govde: govde(blok('Analist', 'https://kariyer.net/is-ilani/a1'), 'Aboneliği iptal et\nhttps://kariyer.net/abonelik/iptal',
        'E-posta ayarları\nhttps://kariyer.net/unsubscribe?u=1'),
    });
    expect(s.ilanlar.map(i => i.baslik)).toEqual(['Analist']);
    expect(s.belirsiz).toEqual([]);
  });

  it('ilan adresindeki dengeli kapanış parantezi korunur, sondaki fazla parantez atılır', () => {
    const s = uyariAyristir({
      konu: KONU,
      govde: govde(blok('Finans Analisti', 'https://kariyer.net/is-ilani/Analist_(Finans)'),
        'Muhasebe\n(bkz. https://kariyer.net/is-ilani/m2).'),
    });
    expect(s.ilanlar.map(i => i.url)).toEqual(['https://kariyer.net/is-ilani/Analist_(Finans)', 'https://kariyer.net/is-ilani/m2']);
  });

  it('sınırın altındaki gövde kesilmez', () => {
    const s = uyariAyristir({ konu: KONU, govde: 'ş'.repeat(UYARI_AZAMI_BAYT / 2) });
    expect(s.kesildi).toBe(false);
  });

  it('en fazla 100 aday blok işlenir', () => {
    const bloklar = Array.from({ length: UYARI_AZAMI_ADAY + 5 }, (_, i) => blok(`İlan ${i}`, `https://kariyer.net/is-ilani/${i}`));
    const s = uyariAyristir({ konu: KONU, govde: govde(...bloklar) });
    expect(s.ilanlar).toHaveLength(UYARI_AZAMI_ADAY);
    expect(s.adaySiniri).toBe(true);
    expect(s.ilanlar.at(-1)?.baslik).toBe(`İlan ${UYARI_AZAMI_ADAY - 1}`);
  });

  it('bağlantısız bloklar aday sayılmaz', () => {
    const s = uyariAyristir({ konu: KONU, govde: govde(...Array.from({ length: 150 }, (_, i) => `Bilgi ${i}`)) });
    expect(s.adaySiniri).toBe(false);
    expect(s.belirsiz).toEqual([]);
  });
});

describe('uyariAyristir HTML ve quoted-printable gövde', () => {
  const HTML = 'text/html; charset=utf-8';
  const QP = 'quoted-printable';
  const hBlok = (baslik: string, url: string, ek = 'İstanbul &#183; Uzaktan'): string =>
    `<p><a href="${url}">${baslik}</a><br>\n${ek}</p>`;
  const hGovde = (...bloklar: string[]): string => [
    '<html><head><style>a{background:url(https://kariyer.net/is-ilani/css)}</style></head><body>',
    '<p>Merhaba kullanıcı, sana uygun ilanlar:</p>',
    '<script>var u = "https://kariyer.net/is-ilani/js";</script><!-- https://kariyer.net/is-ilani/yorum -->',
    ...bloklar,
    '<p><a href="https://kariyer.net/abonelik">Aboneliği yönet</a></p></body></html>',
  ].join('\n');

  it('HTML gövde düz metinle aynı ilanları verir; script, style ve yorum atılır', () => {
    const urller = ['https://www.kariyer.net/is-ilani/ts-1', 'https://ornek-sirket.com.tr/kariyer/ilan/7?a=1&b=2'];
    const duz = uyariAyristir({ konu: KONU, govde: govde(blok('Geliştirici', urller[0] ?? ''), blok('Analist', urller[1] ?? '')) }, SIRKETLER);
    const html = uyariAyristir({
      konu: KONU,
      icerikTuru: HTML,
      govde: hGovde(hBlok('Geliştirici', urller[0] ?? ''), hBlok('Analist', 'https://ornek-sirket.com.tr/kariyer/ilan/7?a=1&amp;b=2')),
    }, SIRKETLER);
    expect(duz.ilanlar).toHaveLength(2);
    expect(html).toEqual(duz);
  });

  it('quoted-printable UTF-8 Türkçe başlık ve varlıklar çözülür', () => {
    const govdeQp = hGovde('<p><a href=3D"https://kariyer.net/is-ilani/t1">K&#305;demli Geli=C5=9Ftirici &amp; =C3=87=C3=B6z=C3=BCm Uzman=C4=B1</a></p>');
    const s = uyariAyristir({ konu: KONU, icerikTuru: HTML, aktarimKodlamasi: 'Quoted-Printable', govde: govdeQp });
    expect(s.ilanlar.map(i => i.baslik)).toEqual(['Kıdemli Geliştirici & Çözüm Uzmanı']);
  });

  it('yumuşak satır sonuyla bölünmüş URL birleştirilir (düz metin ve HTML)', () => {
    const duz = uyariAyristir({
      konu: KONU, aktarimKodlamasi: QP,
      govde: 'Veri M=C3=BChendisi\r\nhttps://www.kariyer.net/is-ila=\r\nni/v1?ref=3Deposta\r\n',
    });
    expect(duz.ilanlar.map(i => [i.baslik, i.url])).toEqual([['Veri Mühendisi', 'https://www.kariyer.net/is-ilani/v1?ref=eposta']]);
    const html = uyariAyristir({
      konu: KONU, icerikTuru: HTML, aktarimKodlamasi: QP,
      govde: '<p><a href=3D"https://www.kariyer.net/is-il=\r\nani/v2">Test Uzman=\r\n=C4=B1</a></p>',
    });
    expect(html.ilanlar.map(i => [i.baslik, i.url])).toEqual([['Test Uzmanı', 'https://www.kariyer.net/is-ilani/v2']]);
  });

  it('görünen metin izinli olsa da href izinsizse elenir', () => {
    const yabanci = 'https://bilinmeyen-ilan.com/is/42';
    const s = uyariAyristir({
      konu: KONU, icerikTuru: HTML,
      govde: hGovde(`<p><b>Geliştirici</b><br><a href="${yabanci}">https://www.kariyer.net/is-ilani/42</a></p>`),
    }, SIRKETLER);
    expect(s.ilanlar).toEqual([]);
    expect(s.reddedilen).toEqual([{ url: yabanci, neden: 'izinsiz_kaynak' }]);
  });

  it('LinkedIn ilan bağlantısı kabul edilir (4 Ara 2026, kullanıcı: LinkedIn serbest)', () => {
    const s = uyariAyristir({ konu: KONU, govde: govde(blok('Geliştirici', 'https://www.linkedin.com/jobs/view/1')) }, SIRKETLER);
    expect(s.reddedilen).toEqual([]);
    expect(s.ilanlar.map(i => i.kaynak)).toEqual(['linkedin']);
  });

  it('yönlendirme ve çok bağlantılı blokta tahmin yapılmaz', () => {
    const s = uyariAyristir({
      konu: KONU, icerikTuru: HTML,
      govde: hGovde(
        hBlok('Analist', 'https://kariyer.net/tikla?hedef=https%3A%2F%2Fkariyer.net%2Fis-ilani%2Fd'),
        '<p><a href="https://kariyer.net/is-ilani/a">İlan A</a><br><a href="https://kariyer.net/is-ilani/b">İlan B</a></p>',
      ),
    });
    expect(s.belirsiz.map(b => b.neden)).toEqual(['yonlendirme', 'coklu_url']);
    expect(s.ilanlar).toEqual([]);
  });

  it('64 KiB sınırı dönüşümden önce ham gövdeye uygulanır, kesilen son bloktan aday üretilmez', () => {
    const tekBlok = (i: number): string =>
      `<p><a href=3D"https://kariyer.net/is-ilani/x${i}">Geli=C5=9Ftirici ${i}</a><br>\nA=C3=A7=C4=B1klama ${'=C5=9F'.repeat(300)}\n</p>`;
    const bloklar: string[] = [];
    for (let i = 0; Buffer.byteLength(bloklar.join('\n'), 'utf8') <= UYARI_AZAMI_BAYT + 2048; i++) bloklar.push(tekBlok(i));
    const s = uyariAyristir({ konu: KONU, icerikTuru: HTML, aktarimKodlamasi: QP, govde: bloklar.join('\n') });
    expect(s.kesildi).toBe(true);
    // Kapanış satırı ve ardındaki satır sonu sınır içinde kalan bloklar tamamdır.
    const tam = bloklar.filter((_, i) => Buffer.byteLength(bloklar.slice(0, i + 1).join('\n'), 'utf8') < UYARI_AZAMI_BAYT).length;
    expect(s.ilanlar).toHaveLength(tam);
    expect(s.ilanlar.at(-1)?.baslik).toBe(`Geliştirici ${tam - 1}`);
    for (const i of s.ilanlar) expect(i.aciklama).toBe(`Açıklama ${'ş'.repeat(300)}`);
  });

  it('data-href önce gelse de ilan adresi gerçek href olur', () => {
    const s = uyariAyristir({
      konu: KONU, icerikTuru: HTML,
      govde: hGovde('<p><a data-href="https://kariyer.net/is-ilani/sahte" href="https://kariyer.net/is-ilani/gercek">Analist</a></p>'),
    });
    expect(s.ilanlar.map(i => i.url)).toEqual(['https://kariyer.net/is-ilani/gercek']);
  });

  it('tırnaklı nitelikteki > etiketi erken kapatmaz', () => {
    const s = uyariAyristir({
      konu: KONU, icerikTuru: HTML,
      govde: hGovde(`<p><a title="Seviye > 3" href='https://kariyer.net/is-ilani/s3'>Kıdemli Analist</a></p>`),
    });
    expect(s.ilanlar.map(i => [i.baslik, i.url])).toEqual([['Kıdemli Analist', 'https://kariyer.net/is-ilani/s3']]);
  });

  it('href içindeki kesme işareti adresi kesmez', () => {
    const s = uyariAyristir({
      konu: KONU, icerikTuru: HTML, govde: hGovde(`<p><a href="https://kariyer.net/is-ilani/O'Brien">Analist</a></p>`),
    });
    expect(s.ilanlar.map(i => i.url)).toEqual(["https://kariyer.net/is-ilani/O'Brien"]);
  });

  it('ardışık kardeş div ilanları ayrı bloktur; başlık div’i bağlantısıyla birlikte kalır', () => {
    const s = uyariAyristir({
      konu: KONU, icerikTuru: HTML,
      govde: hGovde(
        '<div><a href="https://kariyer.net/is-ilani/d1">Geliştirici</a><br>İstanbul</div>'
        + '<div><a href="https://kariyer.net/is-ilani/d2">Analist</a></div>'
        + '<div><div>Tasarımcı</div><div><a href="https://kariyer.net/is-ilani/d3">Başvur</a></div></div>',
      ),
    });
    expect(s.belirsiz).toEqual([]);
    expect(s.ilanlar.map(i => [i.baslik, i.url])).toEqual([
      ['Geliştirici', 'https://kariyer.net/is-ilani/d1'],
      ['Analist', 'https://kariyer.net/is-ilani/d2'],
      ['Tasarımcı', 'https://kariyer.net/is-ilani/d3'],
    ]);
  });

  it('satır sonu olmayan 64 KiB üstü HTML sınırdan önce kapanan ilanı korur', () => {
    const s = uyariAyristir({
      konu: KONU, icerikTuru: HTML,
      govde: `<p><a href="https://kariyer.net/is-ilani/t1">Analist</a></p><p>${'dipnot '.repeat(UYARI_AZAMI_BAYT / 6)}</p>`,
    });
    expect(s.kesildi).toBe(true);
    expect(s.ilanlar.map(i => i.baslik)).toEqual(['Analist']);
  });

  it('kesilmiş yarım etiket ve kapanmamış bağlantı aday üretmez', () => {
    const s = uyariAyristir({
      konu: KONU, icerikTuru: HTML,
      govde: `${hBlok('Analist', 'https://kariyer.net/is-ilani/a1')}\n<p><a href="https://kariyer.net/is-ilani/a2">Yarım\n${'x'.repeat(UYARI_AZAMI_BAYT)}`,
    });
    expect(s.kesildi).toBe(true);
    expect(s.ilanlar.map(i => i.baslik)).toEqual(['Analist']);
    expect(s.belirsiz).toEqual([]);
  });
});

describe('uyariAyristir base64 gövde', () => {
  const B64 = 'base64';
  // MIME gibi 76 karakterlik CRLF satırlarına sarılı base64.
  const b64 = (s: string, satir = 76): string =>
    (Buffer.from(s, 'utf8').toString('base64').match(new RegExp(`.{1,${satir}}`, 'gu')) ?? []).join('\r\n');

  it('satırlara sarılı Türkçe başlıklı düz metin kodlamasız gövdeyle aynı sonucu verir', () => {
    const metin = govde(blok('Kıdemli Geliştirici ğüşıöç', 'https://www.kariyer.net/is-ilani/ts-1'), blok('Çözüm Uzmanı', 'https://kariyer.net/is-ilani/c2'));
    const duz = uyariAyristir({ konu: KONU, govde: metin });
    const s = uyariAyristir({ konu: KONU, aktarimKodlamasi: 'Base64', govde: b64(metin) });
    expect(s.ilanlar.map(i => i.baslik)).toEqual(['Kıdemli Geliştirici ğüşıöç', 'Çözüm Uzmanı']);
    expect(s).toEqual(duz);
  });

  it('satırlara sarılı HTML çözülür, ilan adresi gerçek href olur', () => {
    const html = [
      '<html><body><p>Merhaba kullanıcı</p>',
      '<p><a data-href="https://kariyer.net/is-ilani/sahte" href="https://kariyer.net/is-ilani/gercek">K&#305;demli Analist</a><br>İstanbul</p>',
      '</body></html>',
    ].join('\n');
    const s = uyariAyristir({ konu: KONU, icerikTuru: 'text/html; charset=utf-8', aktarimKodlamasi: B64, govde: b64(html) });
    expect(s.ilanlar.map(i => [i.baslik, i.url, i.aciklama])).toEqual([['Kıdemli Analist', 'https://kariyer.net/is-ilani/gercek', 'İstanbul']]);
  });

  // Son bayt boşluk ve uzunluk 3k+1: kodlama `IA==` ile biter.
  const temel = ((): string => {
    let m = govde(blok('Analist', 'https://kariyer.net/is-ilani/a1'));
    while (Buffer.byteLength(m, 'utf8') % 3 !== 0) m += ' ';
    return Buffer.from(`${m} `, 'utf8').toString('base64');
  })();

  it('geçerli temel gövde ilan verir', () => {
    expect(temel.endsWith('IA==')).toBe(true);
    expect(uyariAyristir({ konu: KONU, aktarimKodlamasi: B64, govde: temel }).ilanlar).toHaveLength(1);
  });

  it.each([
    ['alfabe dışı karakter', `${temel.slice(0, 8)}*${temel.slice(9)}`],
    ['base64url karakteri', `${temel.slice(0, 8)}-${temel.slice(9)}`],
    ['ortada dolgu', `${temel.slice(0, 8)}=${temel.slice(9)}`],
    ['eksik dolgu', temel.slice(0, -2)],
    ['fazla dolgu', `${temel}=`],
    ['sıfır olmayan dolgu bitleri', `${temel.slice(0, -4)}IB==`],
    ['dolgudan sonra veri', `${temel}QUJD`],
  ])('tam ama bozuk girdi sıfır ilan verir: %s', (_, bozuk) => {
    const s = uyariAyristir({ konu: KONU, aktarimKodlamasi: B64, govde: bozuk });
    expect(s).toMatchObject({ ilanlar: [], reddedilen: [], yinelenen: 0, belirsiz: [], kesildi: false });
  });

  it('64 KiB üstü tek satırlı gövde kesilir; tam ilanlar kalır, yarım son ilan atılır', () => {
    const tek = blok('Geliştirici ğüşıöç', 'https://kariyer.net/is-ilani/x', 'Açıklama ' + 'ş'.repeat(600));
    const bloklar: string[] = [];
    for (let i = 0; Buffer.byteLength(bloklar.join('\n\n'), 'utf8') * 4 / 3 <= UYARI_AZAMI_BAYT + 4096; i++) {
      bloklar.push(tek.replace('/x', `/x${i}`));
    }
    const kodlu = Buffer.from(bloklar.join('\n\n'), 'utf8').toString('base64');
    // Önek ham satır sonu sınırı kaydırır: sınırda eksik son dörtlü kalır ve atılır.
    for (const [onek, cozulen] of [['', UYARI_AZAMI_BAYT / 4 * 3], ['\r\n', (UYARI_AZAMI_BAYT - 4) / 4 * 3]] as const) {
      const s = uyariAyristir({ konu: KONU, aktarimKodlamasi: B64, govde: `${onek}${kodlu}` });
      expect(s.kesildi).toBe(true);
      expect(s.belirsiz).toEqual([]);
      const tam = bloklar.filter((_, i) => Buffer.byteLength(bloklar.slice(0, i + 1).join('\n\n'), 'utf8') + 2 <= cozulen).length;
      expect(tam).toBeGreaterThan(0);
      expect(tam).toBeLessThan(bloklar.length);
      expect(s.ilanlar).toHaveLength(tam);
      expect(s.ilanlar.at(-1)?.url).toBe(`https://kariyer.net/is-ilani/x${tam - 1}`);
      for (const i of s.ilanlar) expect(i.aciklama).toBe(`Açıklama ${'ş'.repeat(600)}`);
    }
  });
});
