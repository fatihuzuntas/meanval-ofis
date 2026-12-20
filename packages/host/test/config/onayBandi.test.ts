import { describe, expect, it } from 'vitest';
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { farkSiniflandir } from '../../src/config/onayBandi.js';

function temelYapilandirma(): OfisYaml {
  return OfisYamlSemasi.parse({
    surum: 4,
    ofis: { ad: 'Meanval Ofis', takmaAd: 'Stüdyo Ofis', saatDilimi: 'Europe/Istanbul' },
    kurumlar: {
      meanval: { ad: 'Meanval', takmaAd: 'Kurum A', renk: '#2F80ED' },
      ark: { ad: 'ARK', takmaAd: 'Kurum B', renk: '#27AE60' },
      selvi: { ad: 'Selvi', takmaAd: 'Kurum C', renk: '#F2994A' },
      kisisel: { ad: 'Kişisel', takmaAd: 'Özel', renk: '#56CCF2' },
    },
    hesaplar: [{ id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' }],
    odalar: [
      { id: 'beyin', ad: 'Beyin' },
      { id: 'studyo', kurum: 'meanval', ad: 'Stüdyo' },
    ],
    projeler: {
      'crm-vitrin': { kurum: 'meanval', durum: 'aktif', port: 4100 },
      'meanval-web': { kurum: 'meanval', durum: 'aktif', port: 4105 },
      'ark-sso': {
        kurum: 'ark',
        durum: 'aktif',
        port: 4110,
        sorumlu: { saglayici: 'claude', hesap: 'claude-ana', kalkan: 'acik', erisim: 'aracsiz', kapaliMcp: ['coolify'] },
        calistir: [{ id: 'dev', ad: 'Geliştirme', komut: 'pnpm dev' }],
      },
      'web.v2': {
        kurum: 'meanval',
        durum: 'aktif',
        sorumlu: { saglayici: 'claude', hesap: 'claude-ana', kalkan: 'acik' },
      },
    },
    calisanlar: [
      {
        id: 'planlayici',
        oda: 'beyin',
        rol: 'Planlayıcı',
        saglayici: 'claude',
        hesap: 'claude-ana',
        erisim: 'aracsiz',
        kalkan: 'acik',
        kapaliMcp: ['coolify', 'supabase'],
      },
    ],
    ortamlar: {
      coolify: [
        { id: 'main', kurum: 'meanval', url: 'https://coolify.example.com', sir: 'ofis.coolify.main.ro' },
      ],
    },
    crm: {
      kaynak: 'crm-vitrin',
      tasiyici: 'admin-api',
      url: 'https://showcase.example.com',
      sir: 'ofis.showcase.service',
      yazmaVarsayilani: 'taslak',
    },
    kalkan: {
      varsayilan: 'acik',
      ekKomutlar: ['regex:pnpm deploy.*'],
      cikar: [],
      disMcp: ['coolify', 'supabase'],
    },
    telegram: {
      etkin: false,
      sir: 'ofis.telegram.bot',
      sohbetSir: 'ofis.telegram.sohbet',
      gelenKomutlar: false,
      dugmeYaniti: false,
      olaylar: ['gunluk_ozet', 'payment_due'],
    },
    kisisel: {
      ilac: { etkin: false, telegram: 'kapali', macBildirimdeAd: false, kayitModunda: 'ertele' },
      takvim: { etkin: false, telegramVarsayilan: 'saat', googleIstemciId: '' },
      finans: { etkin: false },
      notlar: { etkin: false, telegram: 'sayi' },
      ilan: { etkin: false },
    },
  });
}

function klonla(veri: OfisYaml): OfisYaml {
  return structuredClone(veri);
}

describe('farkSiniflandir (dış düzenleme onay bandı)', () => {
  it('değişiklik yoksa her iki listeyi boş döner', () => {
    const eski = temelYapilandirma();
    const sonuc = farkSiniflandir(eski, klonla(eski));
    expect(sonuc.onayGerekli).toEqual([]);
    expect(sonuc.serbest).toEqual([]);
  });

  it('sır gönderilen hedef değişikliklerini ve yeni Coolify panel eklemeyi parça yollarıyla onayGerekli sınıflar', () => {
    const eski = temelYapilandirma();

    const yeniTelegramSir = klonla(eski);
    yeniTelegramSir.telegram!.sohbetSir = 'ofis.telegram.baska';
    expect(farkSiniflandir(eski, yeniTelegramSir).onayGerekli).toMatchObject([
      { yol: ['telegram', 'sohbetSir'], kategori: 'sir_hedefi' },
    ]);

    const yeniCoolifyUrl = klonla(eski);
    yeniCoolifyUrl.ortamlar!.coolify![0]!.url = 'https://evil.example.net';
    expect(farkSiniflandir(eski, yeniCoolifyUrl).onayGerekli).toMatchObject([
      { yol: ['ortamlar', 'coolify', 'main', 'url'], kategori: 'sir_hedefi' },
    ]);

    const yeniPanel = klonla(eski);
    yeniPanel.ortamlar!.coolify!.push({
      id: 'yeni-panel',
      kurum: 'ark',
      url: 'https://yeni.example.net',
      sir: 'ofis.coolify.yeni',
    });
    expect(farkSiniflandir(eski, yeniPanel).onayGerekli.map((d) => d.yol)).toEqual(
      expect.arrayContaining([
        ['ortamlar', 'coolify', 'yeni-panel', 'url'],
        ['ortamlar', 'coolify', 'yeni-panel', 'sir'],
      ]),
    );

    const yeniCrmUrl = klonla(eski);
    yeniCrmUrl.crm!.url = 'https://baska-crm.example.net';
    expect(farkSiniflandir(eski, yeniCrmUrl).onayGerekli).toMatchObject([
      { yol: ['crm', 'url'], kategori: 'sir_hedefi' },
    ]);

    const yeniGoogleIstemci = klonla(eski);
    yeniGoogleIstemci.kisisel!.takvim!.googleIstemciId = '12345.apps.googleusercontent.com';
    expect(farkSiniflandir(eski, yeniGoogleIstemci).onayGerekli).toMatchObject([
      { yol: ['kisisel', 'takvim', 'googleIstemciId'], kategori: 'sir_hedefi' },
    ]);
  });

  it('bildirim kanalı ekleme ve kişisel modül açmayı onayGerekli sınıflar', () => {
    const eski = temelYapilandirma();
    const yeni = klonla(eski);
    yeni.telegram!.etkin = true;
    yeni.telegram!.dugmeYaniti = true;
    yeni.telegram!.gelenKomutlar = true;
    yeni.telegram!.olaylar = ['gunluk_ozet', 'payment_due', 'bill_due'];
    yeni.kisisel!.ilac!.telegram = 'dugmeli';
    yeni.kisisel!.ilac!.etkin = true;
    yeni.kisisel!.takvim!.etkin = true;
    yeni.kisisel!.finans!.etkin = true;
    yeni.kisisel!.notlar!.etkin = true;

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli.filter((d) => d.kategori === 'kanal_degisikligi')).toHaveLength(5);
    expect(sonuc.onayGerekli.filter((d) => d.kategori === 'kisisel_modul')).toHaveLength(4);
  });

  it('kimlikli dizide yeni çalışan ekleme ve kimlik değiştirerek kalkan kapatmayı yakalar', () => {
    const eski = temelYapilandirma();

    const yeniCalisanli = klonla(eski);
    yeniCalisanli.calisanlar!.push({
      id: 'kalkansiz-yeni',
      oda: 'beyin',
      rol: 'Yeni',
      saglayici: 'claude',
      hesap: 'claude-ana',
      erisim: 'aracsiz',
      kalkan: 'kapali',
    });
    expect(farkSiniflandir(eski, yeniCalisanli).onayGerekli).toMatchObject([
      { yol: ['calisanlar', 'kalkansiz-yeni', 'kalkan'], kategori: 'kalkan_gevsetme' },
    ]);

    const kimlikDegisti = klonla(eski);
    kimlikDegisti.calisanlar![0]!.id = 'planlayici-v2';
    kimlikDegisti.calisanlar![0]!.kalkan = 'kapali';
    expect(farkSiniflandir(eski, kimlikDegisti).onayGerekli).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ yol: ['calisanlar', 'planlayici-v2', 'kalkan'], kategori: 'kalkan_gevsetme' }),
      ]),
    );
  });

  it('nokta içeren proje kimliklerinde kalkan kapatma ve kurum sınırını yakalar', () => {
    const eski = temelYapilandirma();
    const yeni = klonla(eski);
    yeni.projeler!['web.v2']!.sorumlu!.kalkan = 'kapali';
    yeni.projeler!['web.v2']!.kurum = 'ark';

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ yol: ['projeler', 'web.v2', 'sorumlu', 'kalkan'], kategori: 'kalkan_gevsetme' }),
        expect.objectContaining({ yol: ['projeler', 'web.v2', 'kurum'], kategori: 'kurum_siniri' }),
      ]),
    );
  });

  it('anahtar silerek şema varsayılanını gevşetmeyi yakalar (etkin değer karşılaştırması)', () => {
    const eski = temelYapilandirma();
    eski.kalkan!.varsayilan = 'kapali';
    eski.calisanlar![0]!.kalkan = 'acik';

    const yeni = klonla(eski);
    delete yeni.kisisel!.ilac!.telegram; // kapali -> varsayılan dugmeli
    delete yeni.kisisel!.ilac!.kayitModunda; // ertele -> varsayılan gonder
    delete yeni.calisanlar![0]!.kalkan; // acik -> varsayılan kapali
    delete yeni.calisanlar![0]!.erisim; // aracsiz -> varsayılan tam

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ yol: ['kisisel', 'ilac', 'telegram'], kategori: 'kanal_degisikligi' }),
        expect.objectContaining({ yol: ['kisisel', 'ilac', 'kayitModunda'], kategori: 'gizlilik_gevsetme' }),
        expect.objectContaining({ yol: ['calisanlar', 'planlayici', 'kalkan'], kategori: 'kalkan_gevsetme' }),
        expect.objectContaining({ yol: ['calisanlar', 'planlayici', 'erisim'], kategori: 'yetki_genisletme' }),
      ]),
    );
  });

  it('ayarlar: yalin kaldırılması ya da varsayilan yapılması yetki genişletmedir; yalına çekmek serbest', () => {
    const eski = klonla(temelYapilandirma());
    eski.calisanlar![0]!.ayarlar = 'yalin';
    eski.projeler!['ark-sso']!.sorumlu!.ayarlar = 'yalin';
    const yeni = klonla(eski);
    delete yeni.calisanlar![0]!.ayarlar;
    yeni.projeler!['ark-sso']!.sorumlu!.ayarlar = 'varsayilan';
    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli).toEqual(expect.arrayContaining([
      expect.objectContaining({ yol: ['calisanlar', 'planlayici', 'ayarlar'], kategori: 'yetki_genisletme' }),
      expect.objectContaining({ yol: ['projeler', 'ark-sso', 'sorumlu', 'ayarlar'], kategori: 'yetki_genisletme' }),
    ]));
    expect(farkSiniflandir(yeni, eski).onayGerekli).toEqual([]);
  });

  it('erisim yükseltmesi, kapaliMcp çıkarma, calistir.komut ve crm.yazmaVarsayilani gevşetmelerini yakalar', () => {
    const eski = temelYapilandirma();
    const yeni = klonla(eski);
    yeni.calisanlar![0]!.erisim = 'salt-okunur';
    yeni.projeler!['ark-sso']!.sorumlu!.erisim = 'tam';
    yeni.calisanlar![0]!.kapaliMcp = ['supabase'];
    yeni.projeler!['ark-sso']!.sorumlu!.kapaliMcp = [];
    yeni.projeler!['ark-sso']!.calistir![0]!.komut = 'git push --force';
    yeni.projeler!['ark-sso']!.calistir!.push({ id: 'ek', ad: 'Ek', komut: 'sh evil.sh' });
    yeni.crm!.yazmaVarsayilani = 'onayli';

    const sonuc = farkSiniflandir(eski, yeni);
    const yollar = sonuc.onayGerekli.map((d) => d.yol);
    expect(yollar).toEqual(
      expect.arrayContaining([
        ['calisanlar', 'planlayici', 'erisim'],
        ['projeler', 'ark-sso', 'sorumlu', 'erisim'],
        ['calisanlar', 'planlayici', 'kapaliMcp'],
        ['projeler', 'ark-sso', 'sorumlu', 'kapaliMcp'],
        ['projeler', 'ark-sso', 'calistir', 'dev', 'komut'],
        ['projeler', 'ark-sso', 'calistir', 'ek', 'komut'],
        ['crm', 'yazmaVarsayilani'],
      ]),
    );
    expect(sonuc.onayGerekli.every((d) => d.kategori === 'yetki_genisletme')).toBe(true);
  });

  it('gizliliği ve kalkanı gevşeten değişiklikleri onayGerekli sınıflar', () => {
    const eski = temelYapilandirma();
    const yeni = klonla(eski);
    yeni.kisisel!.takvim!.telegramVarsayilan = 'baslik';
    yeni.kisisel!.notlar!.telegram = 'baslik';
    yeni.kisisel!.ilac!.macBildirimdeAd = true;
    yeni.kisisel!.ilac!.kayitModunda = 'gonder';
    yeni.kalkan!.varsayilan = 'kapali';
    yeni.kalkan!.ekKomutlar = [];
    yeni.kalkan!.cikar = ['git push'];
    yeni.kalkan!.disMcp = ['coolify'];
    yeni.calisanlar![0]!.kalkan = 'kapali';

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli.filter((d) => d.kategori === 'gizlilik_gevsetme')).toHaveLength(4);
    expect(sonuc.onayGerekli.filter((d) => d.kategori === 'kalkan_gevsetme')).toHaveLength(5);
  });

  it('serbest değişiklikleri onayGerekli olmadan serbest listesine koyar', () => {
    const eski = temelYapilandirma();
    const yeni = klonla(eski);
    yeni.ofis.ad = 'Güncel Ofis';
    yeni.projeler!['ark-sso']!.durum = 'beklemede';
    yeni.projeler!['ark-sso']!.port = 4199;
    yeni.projeler!['ark-sso']!.kurum = 'selvi'; // Meanval/Kişisel sınırı aşılmadı
    yeni.telegram!.olaylar = ['gunluk_ozet']; // daraltma
    yeni.kalkan!.ekKomutlar = ['regex:pnpm deploy.*', 'regex:rm -rf.*']; // sıkılaştırma
    yeni.projeler!['web.v2']!.sorumlu!.erisim = 'salt-okunur'; // tam -> salt-okunur daraltma

    const sonuc = farkSiniflandir(eski, yeni);
    expect(sonuc.onayGerekli).toEqual([]);
    expect(sonuc.serbest.length).toBeGreaterThanOrEqual(7);
  });
});

describe('Coolify paneli bağı (yazma anahtarı Claude koşusuna gider)', () => {
  it('dış düzenlemeyle panel bağlamak ve bağlı projenin kurumunu değiştirmek onaylıdır; bağı kaldırmak serbesttir', () => {
    const eski = temelYapilandirma();
    const yeni = klonla(eski);
    yeni.projeler!['meanval-web']!.canli = { coolify: { panel: 'main' } };
    expect(farkSiniflandir(eski, yeni).onayGerekli).toEqual([expect.objectContaining({
      yol: ['projeler', 'meanval-web', 'canli', 'coolify', 'panel'], kategori: 'yetki_genisletme',
    })]);

    // Meanval/Kişisel sınırı geçilmese de panel bağlı projenin kurumu değişirse onaylıdır.
    const bagli = klonla(eski);
    bagli.projeler!['ark-sso']!.canli = { coolify: { panel: 'main' } };
    const tasindi = klonla(bagli);
    tasindi.projeler!['ark-sso']!.kurum = 'selvi';
    expect(farkSiniflandir(bagli, tasindi).onayGerekli).toEqual([expect.objectContaining({
      yol: ['projeler', 'ark-sso', 'kurum'], kategori: 'yetki_genisletme',
    })]);

    const bagsizTasindi = klonla(eski);
    bagsizTasindi.projeler!['ark-sso']!.kurum = 'selvi';
    expect(farkSiniflandir(eski, bagsizTasindi).onayGerekli).toEqual([]);
    expect(farkSiniflandir(bagli, eski).onayGerekli).toEqual([]);
  });
});
