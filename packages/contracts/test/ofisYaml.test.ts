import { describe, expect, it } from 'vitest';
import {
  AYRILMIS_KURUM_KIMLIKLERI,
  MUSTERI_FINANSI_KURUMU,
  OfisYamlSemasi,
  type OfisYaml,
} from '../src/index.js';

function gecerliOrnek(): Record<string, unknown> {
  return {
    surum: 4,
    ofis: { ad: 'Meanval Ofis', takmaAd: 'Stüdyo Ofis', saatDilimi: 'Europe/Istanbul' },
    sinirlar: { genel: 3, claude: 1, codex: 1, agy: 1 },
    kota: {
      claude: { tasarrufEsigi: 0.75, ofisDur: 0.9, gunlukTavanUsd: 20 },
      gorevTavani: {
        haiku: { maxTurns: 40, maxBudgetUsd: 1 },
        sonnet: { maxTurns: 60, maxBudgetUsd: 3 },
      },
    },
    kalkan: {
      varsayilan: 'acik',
      ekKomutlar: ['regex:(npm|pnpm) (run )?deploy.*'],
      cikar: [],
      disMcp: ['coolify', 'supabase'],
    },
    yasamDongusu: {
      salonaOner: { etkinlikYokGun: 21 },
      arsiveOner: { etkinlikYokGun: 90 },
      cagirOner: { pencereGun: 3 },
      geciciVarsayilanGun: 14,
      ertelemeGun: 14,
    },
    hesaplar: [
      { id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' },
      { id: 'codex-ana', saglayici: 'codex', home: 'varsayilan' },
      { id: 'agy-ana', saglayici: 'agy', home: 'varsayilan' },
    ],
    kurumlar: {
      meanval: { ad: 'Meanval', takmaAd: 'Kurum A', renk: '#2F80ED' },
      ark: {
        ad: 'ARK',
        takmaAd: 'Kurum B',
        renk: '#27AE60',
        github: { repolar: ['ornek-gelistirici/ark-sso', 'ornekkullanici/ark-web'] },
      },
      selvi: { ad: 'Selvi', takmaAd: 'Kurum C', renk: '#F2994A', github: { sahipler: ['Selvi-Project'] } },
      kisisel: { ad: 'Kişisel', takmaAd: 'Özel', renk: '#56CCF2' },
    },
    odalar: [
      { id: 'beyin', ad: 'Beyin Takımı' },
      { id: 'studyo', kurum: 'meanval', ad: 'Stüdyo', renk: '#F2994A' },
      { id: 'ark-ofis', kurum: 'ark', ad: 'ARK', renk: '#27AE60' },
    ],
    projeler: {
      'crm-vitrin': {
        kurum: 'meanval',
        yol: '~/Documents/Projelerim/crm-vitrin',
        durum: 'aktif',
        oda: 'studyo',
        port: 4100,
        sorumlu: { saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana' },
        canli: { demo: 'https://showcase.example.com', coolify: { panel: 'main' } },
        calistir: [{ id: 'dev', ad: 'Geliştirme', komut: 'pnpm dev', hazir: { http: '/' } }],
      },
      'ark-sso': {
        kurum: 'ark',
        yol: '~/Projects/ark-sso',
        takmaAd: 'Platform 1',
        hassas: true,
        durum: 'beklemede',
        oda: 'ark-ofis',
        repoId: null,
        sorumlu: { saglayici: 'agy', model: 'gemini-3.8-flash-high', hesap: 'agy-ana' },
      },
    },
    calisanlar: [
      {
        id: 'planlayici',
        oda: 'beyin',
        rol: 'Planlayıcı',
        aciklama: 'Keşif ve uygulanabilir plan',
        tur: 'rol',
        projeler: 'tum-aktif',
        saglayici: 'claude',
        model: { normal: 'fable', tasarruf: 'sonnet' },
        hesap: 'claude-ana',
        erisim: 'tam',
        kalkan: 'acik',
        kapaliMcp: [],
        zamanAsimiDk: 30,
      },
    ],
    ortamlar: {
      coolify: [
        { id: 'main', kurum: 'meanval', url: 'https://coolify.example.com', sir: 'ofis.coolify.main.ro' },
        { id: 'arksso', kurum: 'ark', url: 'https://ark.example.com', sir: 'ofis.coolify.arksso.ro' },
      ],
    },
    rutinler: [
      { id: 'sabah-sagligi', her: 'gun', saat: '09:00', calisan: 'crm-vitrin', etkin: false, telafi: 'sor' },
    ],
    crm: {
      kaynak: 'crm-vitrin',
      tasiyici: 'admin-api',
      sir: 'ofis.showcase.service',
      yazmaVarsayilani: 'taslak',
    },
    finans: { yenilemeDk: 15 },
    vade: { pencereGun: [30, 7, 0] },
    github: {
      hesap: 'ornekkullanici',
      kapsam: ['owner', 'org', 'collaborator', 'contributions', 'forks'],
      senkronSaat: 6,
      klonKoku: '~/MeanvalOfis/projeler',
      kullaniciDurumunuKoru: true,
    },
    yetenekler: { yoklamaSaat: 24, otomatikUretimTesti: false },
    simdi: { psGorunurSn: 5, psArkaPlanSn: 30, deployAktifSn: 15 },
    telegram: {
      etkin: false,
      sir: 'ofis.telegram.bot',
      sohbetSir: 'ofis.telegram.sohbet',
      gelenKomutlar: false,
      gunlukOzet: '09:00',
      ozetBolumleri: 'kurum',
      dugmeYaniti: false,
      olaylar: ['gunluk_ozet', 'payment_due', 'bill_due', 'kisisel_hatirlatma'],
    },
    kisisel: {
      ilac: {
        etkin: false,
        telegram: 'dugmeli',
        ertelemeDk: 15,
        enFazlaErteleme: 4,
        gecerlilikDk: 120,
        macBildirimdeAd: false,
        kayitModunda: 'gonder',
      },
      takvim: { etkin: false, ufukGun: 14, telegramVarsayilan: 'saat', googleIstemciId: '' },
      finans: { etkin: false },
      notlar: { etkin: false, telegram: 'sayi' },
      ilan: { etkin: false },
    },
  };
}

describe('OfisYamlSemasi (surum 4)', () => {
  it('tam ve geçerli v4 yapılandırmasını kabul eder', () => {
    const ornek = gecerliOrnek();
    const sonuc = OfisYamlSemasi.safeParse(ornek);
    expect(sonuc.success).toBe(true);
    if (sonuc.success) {
      const veri: OfisYaml = sonuc.data;
      expect(veri).toEqual(ornek);
      expect(veri.surum).toBe(4);
      expect(AYRILMIS_KURUM_KIMLIKLERI).toEqual(['meanval', 'kisisel']);
      expect(MUSTERI_FINANSI_KURUMU).toBe('meanval');
    }
  });

  it('ofis.uyanikTut ve ofis.macBildirim isteğe bağlı; yeni anahtarsız yaml geçerli', () => {
    const ornek = gecerliOrnek();
    const ofis = ornek.ofis as Record<string, unknown>;
    expect(ofis.uyanikTut).toBeUndefined();
    expect(OfisYamlSemasi.safeParse(ornek).success).toBe(true);
    const ile = (ek: Record<string, unknown>) => OfisYamlSemasi.safeParse({ ...ornek, ofis: { ...ofis, ...ek } }).success;
    expect(ile({ uyanikTut: false, macBildirim: { onay: true, gorevBitti: false } })).toBe(true);
    expect(ile({ macBildirim: {} })).toBe(true);
    expect(ile({ uyanikTut: 'evet' })).toBe(false);
    expect(ile({ macBildirim: { vade: true } })).toBe(false);
    expect(ile({ macBildirim: { onay: 'evet' } })).toBe(false);
  });

  it('Claude çalışanı ve proje sorumlusunda cihaz eşlemesi isteğe bağlıdır', () => {
    const ornek = OfisYamlSemasi.parse(gecerliOrnek());
    const calisan = ornek.calisanlar![0]!;
    const sorumlu = ornek.projeler!['crm-vitrin']!.sorumlu!;
    calisan.tarayici = 'serbest';
    sorumlu.tarayici = 'onayli';
    expect(OfisYamlSemasi.parse(ornek)).toEqual(ornek);

    ornek.hesaplar![0]!.chromeCihazi = 'cihaz-01';
    ornek.hesaplar!.push({ id: 'claude-ek', saglayici: 'claude', home: 'ek', chromeCihazi: 'cihaz-02' });
    sorumlu.tarayici = 'kapali';
    expect(OfisYamlSemasi.parse(ornek)).toEqual(ornek);
  });

  it('Codex hesabında ve yinelenen hesap eşlemesinde Chrome cihazını reddeder', () => {
    const ornek = OfisYamlSemasi.parse(gecerliOrnek());
    const hesaplar = ornek.hesaplar!;
    hesaplar[0]!.chromeCihazi = 'cihaz-01';
    hesaplar[1]!.chromeCihazi = 'cihaz-02';
    hesaplar.push({ id: 'claude-ek', saglayici: 'claude', home: 'ek', chromeCihazi: 'cihaz-01' });

    const sonuc = OfisYamlSemasi.safeParse(ornek);
    expect(sonuc.error?.issues.map(hata => hata.path)).toEqual([
      ['hesaplar', 1, 'chromeCihazi'],
      ['hesaplar', 3, 'chromeCihazi'],
    ]);
  });

  it('agy çalışanı ve agy proje sorumlusunda tarayıcı kipini reddeder', () => {
    const ornek = OfisYamlSemasi.parse(gecerliOrnek());
    Object.assign(ornek.calisanlar![0]!, { saglayici: 'agy', hesap: 'agy-ana', tarayici: 'kapali' });
    ornek.projeler!['ark-sso']!.sorumlu!.tarayici = 'onayli';

    const sonuc = OfisYamlSemasi.safeParse(ornek);
    expect(sonuc.error?.issues.map(hata => hata.path)).toEqual([
      ['projeler', 'ark-sso', 'sorumlu', 'tarayici'],
      ['calisanlar', 0, 'tarayici'],
    ]);
  });

  it('finans MCP profili yalnız Claude çalışanında geçerlidir', () => {
    const ornek = OfisYamlSemasi.parse(gecerliOrnek());
    Object.assign(ornek.calisanlar![0]!, { saglayici: 'claude', hesap: 'claude-ana', mcpProfili: 'finans' });
    expect(OfisYamlSemasi.parse(ornek)).toEqual(ornek);
    Object.assign(ornek.calisanlar![0]!, { saglayici: 'codex', hesap: 'codex-ana' });
    expect(OfisYamlSemasi.safeParse(ornek).error?.issues.map(hata => hata.path)).toEqual([['calisanlar', 0, 'mcpProfili']]);
  });

  it('surum 4 dışındaki değerleri reddeder', () => {
    const v3 = { ...gecerliOrnek(), surum: 3 };
    const sonuc = OfisYamlSemasi.safeParse(v3);
    expect(sonuc.success).toBe(false);
  });

  it('ayrılmış kurum kimlikleri eksikse veya arşivlenmişse reddeder', () => {
    const eksik = gecerliOrnek();
    delete (eksik.kurumlar as Record<string, unknown>).kisisel;
    const s1 = OfisYamlSemasi.safeParse(eksik);
    expect(s1.success).toBe(false);

    const arsivli = gecerliOrnek();
    (arsivli.kurumlar as Record<string, Record<string, unknown>>).meanval!.arsiv = true;
    const s2 = OfisYamlSemasi.safeParse(arsivli);
    expect(s2.success).toBe(false);
  });

  it('bilinmeyen alanları reddeder (crm.kurum, telegram.ayrinti, finans.vadePencereleriGun)', () => {
    const crmKurumlu = gecerliOrnek();
    (crmKurumlu.crm as Record<string, unknown>).kurum = 'ark';
    expect(OfisYamlSemasi.safeParse(crmKurumlu).success).toBe(false);

    const eskiTelegram = gecerliOrnek();
    (eskiTelegram.telegram as Record<string, unknown>).ayrinti = 'ozet';
    expect(OfisYamlSemasi.safeParse(eskiTelegram).success).toBe(false);

    const eskiFinans = gecerliOrnek();
    (eskiFinans.finans as Record<string, unknown>).vadePencereleriGun = [30, 7];
    expect(OfisYamlSemasi.safeParse(eskiFinans).success).toBe(false);
  });

  it('kisisel.ilan: etkin iken anahtar kelime ve tanımlı Claude hesabı ister (şema ayrıntısı ilan.test.ts)', () => {
    const v = (ilan: unknown) => ({ ...gecerliOrnek(), kisisel: { ilan } });
    const arama = { anahtarKelimeler: ['typescript'] };
    for (const [ilan, beklenen] of [[{ etkin: true }, false], [{ etkin: true, arama }, true], [{ etkin: true, arama, hesap: 'claude-ana' }, true],
      [{ etkin: true, arama, hesap: 'codex-ana' }, false], [{ etkin: true, arama, hesap: 'yok' }, false], [{ etkin: false, hesap: 'yok' }, true]] as const) {
      expect(OfisYamlSemasi.safeParse(v(ilan)).success, JSON.stringify(ilan)).toBe(beklenen);
    }
  });

  it('etkin ilac dugmeli iken telegram.dugmeYaniti false ise reddeder', () => {
    const tutarsiz = gecerliOrnek();
    (tutarsiz.kisisel as Record<string, Record<string, unknown>>).ilac!.etkin = true;
    expect(OfisYamlSemasi.safeParse(tutarsiz).success).toBe(false);

    (tutarsiz.telegram as Record<string, unknown>).dugmeYaniti = true;
    expect(OfisYamlSemasi.safeParse(tutarsiz).success).toBe(true);
  });

  it('olmayan kurum, oda, hesap, panel ve çalışan referanslarını yakalar', () => {
    const olmayanKurum = gecerliOrnek();
    (olmayanKurum.projeler as Record<string, Record<string, unknown>>)['ark-sso']!.kurum = 'yokkurum';
    expect(OfisYamlSemasi.safeParse(olmayanKurum).success).toBe(false);

    const olmayanHesap = gecerliOrnek();
    ((olmayanHesap.projeler as Record<string, Record<string, unknown>>)['ark-sso']!.sorumlu as Record<string, unknown>).hesap =
      'olmayan-hesap';
    expect(OfisYamlSemasi.safeParse(olmayanHesap).success).toBe(false);

    const yanlisSaglayici = gecerliOrnek();
    ((yanlisSaglayici.projeler as Record<string, Record<string, unknown>>)['ark-sso']!.sorumlu as Record<string, unknown>).hesap =
      'claude-ana';
    expect(OfisYamlSemasi.safeParse(yanlisSaglayici).success).toBe(false);

    const olmayanRutinCalisan = gecerliOrnek();
    (olmayanRutinCalisan.rutinler as Array<Record<string, unknown>>)[0]!.calisan = 'kimse';
    expect(OfisYamlSemasi.safeParse(olmayanRutinCalisan).success).toBe(false);
  });

  it('yinelenen id ve proje-çalışan kimlik çakışmasını yakalar', () => {
    const yinelenenOda = gecerliOrnek();
    (yinelenenOda.odalar as Array<Record<string, unknown>>).push({ id: 'beyin', ad: 'İkinci Beyin' });
    expect(OfisYamlSemasi.safeParse(yinelenenOda).success).toBe(false);

    const cakisanCalisan = gecerliOrnek();
    (cakisanCalisan.calisanlar as Array<Record<string, unknown>>).push({
      id: 'ark-sso',
      oda: 'beyin',
      rol: 'Çakışan',
      saglayici: 'claude',
      hesap: 'claude-ana',
    });
    expect(OfisYamlSemasi.safeParse(cakisanCalisan).success).toBe(false);
  });

  it('crm.kaynak projesi meanval dışında ise reddeder (v4 §26.1)', () => {
    const yanlisCrm = gecerliOrnek();
    (yanlisCrm.crm as Record<string, unknown>).kaynak = 'ark-sso';
    const sonuc = OfisYamlSemasi.safeParse(yanlisCrm);
    expect(sonuc.success).toBe(false);
  });

  it('geçersiz proje durumunu reddeder ve dört geçerli durumu kabul eder (§4.1)', () => {
    for (const durum of ['aktif', 'gecici', 'beklemede', 'arsiv']) {
      const ornek = gecerliOrnek();
      (ornek.projeler as Record<string, Record<string, unknown>>)['ark-sso']!.durum = durum;
      expect(OfisYamlSemasi.safeParse(ornek).success).toBe(true);
    }

    const gecersiz = gecerliOrnek();
    (gecersiz.projeler as Record<string, Record<string, unknown>>)['ark-sso']!.durum = 'haric';
    expect(OfisYamlSemasi.safeParse(gecersiz).success).toBe(false);
  });

  it('Url yalnız https: veya http://localhost|127.0.0.1(:port) protokollerini kabul eder', () => {
    for (const gecerli of [
      'https://coolify.example.com',
      'https://showcase.example.com:8443/api',
      'http://localhost',
      'http://localhost:3000/health',
      'http://127.0.0.1:4100',
    ]) {
      const ornek = gecerliOrnek();
      (ornek.projeler as Record<string, Record<string, unknown>>)['crm-vitrin']!.canli = {
        url: gecerli,
        demo: gecerli,
      };
      expect(OfisYamlSemasi.safeParse(ornek).success).toBe(true);
    }

    for (const yasak of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'http://example.com',
      'http://localhost.evil.com',
      'http://127.0.0.1.evil.com',
      'ftp://files.example.com/a',
    ]) {
      const ornek = gecerliOrnek();
      (ornek.projeler as Record<string, Record<string, unknown>>)['crm-vitrin']!.canli = { url: yasak };
      expect(OfisYamlSemasi.safeParse(ornek).success).toBe(false);

      const coolifyOrnek = gecerliOrnek();
      ((coolifyOrnek.ortamlar as Record<string, unknown>).coolify as Array<Record<string, unknown>>)[0]!.url = yasak;
      expect(OfisYamlSemasi.safeParse(coolifyOrnek).success).toBe(false);
    }
  });

  it('plan §5.1, §5.4 ve §6.3 alanlarını (port nesnesi, hazir.log/zamanAsimiSn, onkosul, ac, uuid, ayarlar: yalin) kabul eder', () => {
    const ornek = gecerliOrnek();
    const proje = (ornek.projeler as Record<string, Record<string, unknown>>)['crm-vitrin']!;
    proje.canli = {
      url: 'https://showcase.example.com',
      demo: 'https://demo.showcase.example.com',
      coolify: { panel: 'main', uuid: 'uuid-abc-123' },
    };
    proje.calistir = [
      { id: 'db', ad: 'Docker DB', komut: 'docker compose up', hazir: { log: 'ready', zamanAsimiSn: 60 } },
      {
        id: 'dev',
        ad: 'Geliştirme',
        komut: 'pnpm dev',
        port: { tercih: 4100, env: 'PORT', arg: '--port' },
        hazir: { http: '/', zamanAsimiSn: 90 },
        onkosul: ['db'],
        ac: '/admin',
        kaynak: 'elle',
      },
    ];
    (proje.sorumlu as Record<string, unknown>).ayarlar = 'yalin';
    ((ornek.calisanlar as Array<Record<string, unknown>>)[0]!).ayarlar = 'yalin';

    const sonuc = OfisYamlSemasi.safeParse(ornek);
    expect(sonuc.success).toBe(true);
  });

  it('prototip anahtarlarını (toString, constructor) geçerli proje referansı saymaz (Object.hasOwn)', () => {
    const calisanProto = gecerliOrnek();
    ((calisanProto.calisanlar as Array<Record<string, unknown>>)[0]!).projeler = ['toString', 'constructor'];
    expect(OfisYamlSemasi.safeParse(calisanProto).success).toBe(false);

    const crmProto = gecerliOrnek();
    (crmProto.crm as Record<string, unknown>).kaynak = 'constructor';
    expect(OfisYamlSemasi.safeParse(crmProto).success).toBe(false);
  });
});
