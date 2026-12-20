import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { ConfigYazici } from '../../src/config/yazici.js';
import { ConfigYukleyici, ofisYamlCozumle } from '../../src/config/yukleyici.js';
import { kurulumOnayla } from './kurulum.js';

const BU_DIZIN = dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIZINI = join(BU_DIZIN, '..', 'fixtures', 'config');

const geciciDizinler: string[] = [];

async function geciciDizinOlustur(): Promise<string> {
  const dizin = await mkdtemp(join(tmpdir(), 'ofis-yukleyici-'));
  geciciDizinler.push(dizin);
  return dizin;
}

afterEach(async () => {
  await Promise.all(geciciDizinler.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('ofisYamlCozumle ve ConfigYukleyici', () => {
  it('geçerli v4 fixture ve plandaki örnek YAML fixture’larını (§10.2, §25.2, v4 §26.1) doğrular', async () => {
    for (const dosya of ['gecerli-v4.yaml', 'plan-10-2.yaml', 'plan-25-2.yaml', 'plan-v4-26-1.yaml']) {
      const metin = await readFile(join(FIXTURE_DIZINI, dosya), 'utf8');
      const cozum = ofisYamlCozumle(metin, { dosyaYolu: dosya });
      expect(cozum.durum, `${dosya} geçerli olmalı`).toBe('gecerli');
    }

    const yukleyici = new ConfigYukleyici(join(FIXTURE_DIZINI, 'gecerli-v4.yaml'), {
      onayliDepo: new BellekOnayliDepo(),
    });
    await kurulumOnayla(yukleyici);
    expect(yukleyici.etkinYapilandirma()).toMatchObject({ surum: 4, projeler: { 'ark-sso': { kurum: 'ark' } } });
    expect(yukleyici.etkinYapilandirma()?.ofis.ad).toBe('Meanval Ofis');
  });

  it('ilk açılışta dosya yoksa açık yok durumu döner', async () => {
    const dizin = await geciciDizinOlustur();
    const yukleyici = new ConfigYukleyici(join(dizin, 'olmayan.yaml'), { onayliDepo: new BellekOnayliDepo() });
    const sonuc = await yukleyici.yukle('acilis');

    expect(sonuc.durum).toBe('yok');
    if (sonuc.durum === 'yok') {
      expect(sonuc.sonGecerli).toBeNull();
      expect(sonuc.hatalar.length).toBeGreaterThan(0);
    }
  });

  it('geçersiz fixture dosyalarında satır numaralı yol + mesaj döner', async () => {
    const ayrilmisEksik = await readFile(join(FIXTURE_DIZINI, 'gecersiz-ayrilmis-eksik.yaml'), 'utf8');
    const s1 = ofisYamlCozumle(ayrilmisEksik);
    expect(s1.durum).toBe('gecersiz');
    if (s1.durum === 'gecersiz') {
      expect(s1.hatalar.some((h) => h.yol === 'kurumlar.kisisel')).toBe(true);
      expect(s1.hatalar[0]?.satir).toBeTypeOf('number');
    }

    const yinelenenId = await readFile(join(FIXTURE_DIZINI, 'gecersiz-yinelenen-id.yaml'), 'utf8');
    const s2 = ofisYamlCozumle(yinelenenId);
    expect(s2.durum).toBe('gecersiz');
    if (s2.durum === 'gecersiz') {
      expect(s2.hatalar.some((h) => h.yol === 'odalar.1.id')).toBe(true);
      expect(s2.hatalar[0]?.satir).toBeGreaterThan(1);
    }

    const olmayanKurum = await readFile(join(FIXTURE_DIZINI, 'gecersiz-olmayan-kurum.yaml'), 'utf8');
    const s3 = ofisYamlCozumle(olmayanKurum);
    expect(s3.durum).toBe('gecersiz');
    if (s3.durum === 'gecersiz') {
      expect(s3.hatalar.some((h) => h.yol === 'projeler.bilinmeyen-is.kurum')).toBe(true);
      expect(s3.hatalar[0]?.satir).toBeGreaterThan(1);
    }
  });

  it('YAML sözdizimi ve toJS (tanımsız çapa) hatalarında kaynak satır/sır sızdırmaz ve konum döner', async () => {
    const dizin = await geciciDizinOlustur();
    const yol = join(dizin, 'ofis.yaml');
    await cp(join(FIXTURE_DIZINI, 'gecerli-v4.yaml'), yol);

    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);

    // Sözdizimi hatası: sır içeren satır hata mesajına sızmamalı
    const kanarya = 'SECRET_KANARYA_YAML_12345';
    await writeFile(yol, `surum: 4\nofis:\n  ad: "A" : ${kanarya}\n`, 'utf8');
    const bozuk = await yukleyici.yukle('izleyici');
    expect(bozuk.durum).toBe('gecersiz_son_korundu');
    if (bozuk.durum === 'gecersiz_son_korundu') {
      expect(bozuk.hatalar[0]?.satir).toBeTypeOf('number');
      expect(bozuk.hatalar[0]?.mesaj).toContain(yol);
      expect(JSON.stringify(bozuk.hatalar)).not.toContain(kanarya);
    }

    // doc.toJS() hatası: tanımsız çapa istisna atmadan gecersiz_son_korundu dönmeli
    const capaKanarya = 'tanimsiz_gizli_capa_999';
    await writeFile(yol, `surum: 4\nofis:\n  ad: *${capaKanarya}\n`, 'utf8');
    const toJsHatali = await yukleyici.yukle('izleyici');
    expect(toJsHatali.durum).toBe('gecersiz_son_korundu');
    if (toJsHatali.durum === 'gecersiz_son_korundu') {
      expect(toJsHatali.sonGecerli.ofis.ad).toBe('Meanval Ofis');
      expect(JSON.stringify(toJsHatali.hatalar)).not.toContain(capaKanarya);
    }
  });

  it('surum 3 dosyasında v4 §26.3 eşleme önerisi üretir (tohumsuz), prototip anahtarında çökmez ve diske yazmaz', async () => {
    const dizin = await geciciDizinOlustur();
    const yol = join(dizin, 'ofis.yaml');
    await cp(join(FIXTURE_DIZINI, 'surum-3.yaml'), yol);
    const eklenti = (await readFile(yol, 'utf8')) + '\n  constructor:\n    durum: aktif\n';
    await writeFile(yol, eklenti, 'utf8');
    const oncekiIcerik = await readFile(yol, 'utf8');

    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
    const sonuc = await yukleyici.yukle('acilis');

    expect(sonuc.durum).toBe('esleme_bekliyor');
    if (sonuc.durum === 'esleme_bekliyor') {
      const harita = new Map(sonuc.eslemeOnerileri.map((o) => [o.projeId, o]));
      // v3 yolunda kod içi kurum tohumu yok: kurumsuz her proje Meanval önerisi alır.
      for (const id of ['ark-sso', 'Selvi', 'atlas', 'crm-vitrin']) {
        expect(harita.get(id)).toStrictEqual(expect.objectContaining({ onerilenKurum: 'meanval' }));
        expect(harita.get(id)).not.toHaveProperty('kesinTohum');
      }
      expect(harita.get('acmeSite')).toMatchObject({ onerilenKurum: 'meanval', repoId: null });
      expect(harita.get('constructor')).toMatchObject({ onerilenKurum: 'meanval' });
    }
    expect(await readFile(yol, 'utf8')).toBe(oncekiIcerik);
  });

  it('DB kayıtlarında kullanılan kurum kaldırılırsa (veya prototip anahtarıysa) reddeder, arşivlenirse kabul eder', async () => {
    const temel = await readFile(join(FIXTURE_DIZINI, 'gecerli-v4.yaml'), 'utf8');
    const selviSilinmis = temel.replace(
      /\s+selvi:\n\s+ad: "Selvi"\n\s+takmaAd: "Kurum C"\n\s+renk: "#F2994A"\n/,
      '\n',
    );
    const silmeSonucu = ofisYamlCozumle(selviSilinmis, { kullanilanKurumlar: new Set(['selvi']) });
    expect(silmeSonucu.durum).toBe('gecersiz');

    const protoSonucu = ofisYamlCozumle(temel, { kullanilanKurumlar: new Set(['toString']) });
    expect(protoSonucu.durum).toBe('gecersiz');

    const arsivli = temel.replace('    renk: "#F2994A"', '    renk: "#F2994A"\n    arsiv: true');
    expect(ofisYamlCozumle(arsivli, { kullanilanKurumlar: new Set(['selvi']) }).durum).toBe('gecerli');
  });

  it('bekleyenOnayiKabulEt eşleşen özeti zorunlu kılar; geçersiz/surum 3 yüklemesi bekleyeni temizler', async () => {
    const dizin = await geciciDizinOlustur();
    const yol = join(dizin, 'ofis.yaml');
    await cp(join(FIXTURE_DIZINI, 'gecerli-v4.yaml'), yol);

    const yukleyici = new ConfigYukleyici(yol, { yazici: new ConfigYazici(), onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);

    // Düzenleme A: telegram.etkin: true
    const temel = await readFile(yol, 'utf8');
    await writeFile(yol, temel.replace('  etkin: false', '  etkin: true'), 'utf8');
    const sA = await yukleyici.yukle('izleyici');
    expect(sA.durum).toBe('onay_bekliyor');
    const ozetA = sA.durum === 'onay_bekliyor' ? sA.bekleyen.ozet : '';

    // Düzenleme B: ayrıca Coolify URL değişti
    await writeFile(
      yol,
      temel
        .replace('  etkin: false', '  etkin: true')
        .replace('https://coolify.example.com', 'https://saldirgan.example.net'),
      'utf8',
    );
    const sB = await yukleyici.yukle('izleyici');
    expect(sB.durum).toBe('onay_bekliyor');

    // Eski özet A ve boş özet ile kabul reddedilmelidir
    expect(yukleyici.bekleyenOnayiKabulEt(ozetA)).toBe(false);
    expect(yukleyici.bekleyenOnayiKabulEt('')).toBe(false);
    expect(yukleyici.etkinYapilandirma()?.telegram?.etkin).toBe(false);

    // Ardından dosya geçersiz hale gelirse bekleyen temizlenir
    await writeFile(yol, 'surum: 4\nofis: [\n', 'utf8');
    expect((await yukleyici.yukle('izleyici')).durum).toBe('gecersiz_son_korundu');
    expect(yukleyici.bekleyenOnay()).toBeNull();
    if (sB.durum === 'onay_bekliyor') {
      expect(yukleyici.bekleyenOnayiKabulEt(sB.bekleyen.ozet)).toBe(false);
    }

    // Aynı şekilde surum 3 gelirse de bekleyen temizlenir
    await writeFile(yol, temel.replace('  etkin: false', '  etkin: true'), 'utf8');
    expect((await yukleyici.yukle('izleyici')).durum).toBe('onay_bekliyor');
    await cp(join(FIXTURE_DIZINI, 'surum-3.yaml'), yol);
    expect((await yukleyici.yukle('izleyici')).durum).toBe('esleme_bekliyor');
    expect(yukleyici.bekleyenOnay()).toBeNull();
  });
});
