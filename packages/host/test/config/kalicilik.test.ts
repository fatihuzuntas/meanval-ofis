// Kalıcı onaylı anlık görüntü, kısmi sıcak yükleme, kalıcı ret ve ilk kurulum risk testleri.
import { cp, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';
import {
  BellekOnayliDepo,
  DosyaOnayliDepo,
  ONAYLI_YAPILANDIRMA_DOSYASI,
} from '../../src/config/onayliDepo.js';
import { ConfigYukleyici, REDDEDILMIS_BANT_MESAJI } from '../../src/config/yukleyici.js';
import { icerikOzetiHesapla } from '../../src/config/yazici.js';
import { kurulumOnayla, testOnayAnahtariAl } from './kurulum.js';

const BU_DIZIN = dirname(fileURLToPath(import.meta.url));
const GECERLI_FIXTURE = join(BU_DIZIN, '..', 'fixtures', 'config', 'gecerli-v4.yaml');

const geciciDizinler: string[] = [];

async function geciciOrtamHazirla(): Promise<{ dizin: string; yol: string }> {
  const dizin = await mkdtemp(join(tmpdir(), 'ofis-kalicilik-'));
  geciciDizinler.push(dizin);
  const yol = join(dizin, 'ofis.yaml');
  await cp(GECERLI_FIXTURE, yol);
  return { dizin, yol };
}

afterEach(async () => {
  await Promise.all(geciciDizinler.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('ConfigYukleyici kalıcı onaylı anlık görüntü ve kısmi sıcak yükleme', () => {
  it('onayli-yapilandirma.json dosyasını 0600 izinle yazar ve yeniden başlatmada dış değişikliği yakalar', async () => {
    const { dizin, yol } = await geciciOrtamHazirla();
    const veriDizini = join(dizin, 'calisma');
    const ilkYukleyici = new ConfigYukleyici(yol, { veriDizini, onayAnahtariAl: testOnayAnahtariAl });
    await kurulumOnayla(ilkYukleyici);

    const depoYolu = join(veriDizini, ONAYLI_YAPILANDIRMA_DOSYASI);
    const bilgi = await stat(depoYolu);
    expect(bilgi.mode & 0o777).toBe(0o600);

    // Host kapalıyken dış süreç kalkanı kapatıyor ve Coolify hedefini değiştiriyor
    const disIcerik = (await readFile(yol, 'utf8'))
      .replace('varsayilan: acik', 'varsayilan: kapali')
      .replace('https://coolify.example.com', 'https://saldirgan.example.net');
    await writeFile(yol, disIcerik, 'utf8');

    // Yeni host örneği açılışta diskteki dosyayı kalıcı onaylıya karşı denetler
    const yenidenBaslatilan = new ConfigYukleyici(yol, { veriDizini, onayAnahtariAl: testOnayAnahtariAl });
    const acilisSonucu = await yenidenBaslatilan.yukle('acilis');
    expect(acilisSonucu.durum).toBe('onay_bekliyor');
    expect(yenidenBaslatilan.etkinYapilandirma()?.kalkan?.varsayilan).toBe('acik');
    expect(yenidenBaslatilan.etkinYapilandirma()?.ortamlar?.coolify?.[0]?.url).toBe('https://coolify.example.com');
  });

  it('kısmi sıcak yükleme: serbest alanları hemen uygular, onay gerektiren alanları eski değerle maskeler', async () => {
    const { yol } = await geciciOrtamHazirla();
    const depo = new BellekOnayliDepo();
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: depo });
    await kurulumOnayla(yukleyici);

    // Aynı dış düzenlemede hem serbest (durum, ofis.ad) hem hassas (telegram.etkin, coolify.url) var
    const karma = (await readFile(yol, 'utf8'))
      .replace('ad: "Meanval Ofis"', 'ad: "Güncel Ofis"')
      .replace('durum: aktif # satır içi durum yorumu', 'durum: beklemede # satır içi durum yorumu')
      .replace('  etkin: false', '  etkin: true')
      .replace('https://coolify.example.com', 'https://saldirgan.example.net');
    await writeFile(yol, karma, 'utf8');

    const sonuc = await yukleyici.yukle('izleyici');
    expect(sonuc.durum).toBe('onay_bekliyor');
    // Serbest alanlar hemen yürürlüğe girdi
    expect(yukleyici.etkinYapilandirma()?.ofis.ad).toBe('Güncel Ofis');
    expect(yukleyici.etkinYapilandirma()?.projeler?.['ark-sso']?.durum).toBe('beklemede');
    // Onay gerektiren alanlar onaylı değerle maskeli kaldı
    expect(yukleyici.etkinYapilandirma()?.telegram?.etkin).toBe(false);
    expect(yukleyici.etkinYapilandirma()?.ortamlar?.coolify?.[0]?.url).toBe('https://coolify.example.com');

    // Kullanıcı karttaki özetle onaylayınca tümü etkinleşir ve depoya yazılır
    if (sonuc.durum === 'onay_bekliyor') {
      expect(yukleyici.bekleyenOnayiKabulEt(sonuc.bekleyen.ozet)).toBe(true);
    }
    expect(yukleyici.etkinYapilandirma()?.telegram?.etkin).toBe(true);
    expect(yukleyici.etkinYapilandirma()?.ortamlar?.coolify?.[0]?.url).toBe('https://saldirgan.example.net');
    expect(yukleyici.bantDurumu()).toEqual({ tur: 'yok' });
  });

  it('reddedilen değişiklik dosyayı geri yazmaz, bant gösterir ve yeniden başlatmada da kalıcıdır', async () => {
    const { dizin, yol } = await geciciOrtamHazirla();
    const depo = new DosyaOnayliDepo(join(dizin, 'calisma', ONAYLI_YAPILANDIRMA_DOSYASI), testOnayAnahtariAl);
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: depo });
    await kurulumOnayla(yukleyici);

    const modAcik = (await readFile(yol, 'utf8')).replace(
      '  finans:\n    etkin: false',
      '  finans:\n    etkin: true',
    );
    await writeFile(yol, modAcik, 'utf8');

    expect((await yukleyici.yukle('izleyici')).durum).toBe('onay_bekliyor');
    expect(yukleyici.bekleyenOnayiReddet()).toBe(true);
    expect(yukleyici.bekleyenOnay()).toBeNull();
    expect(yukleyici.etkinYapilandirma()?.kisisel?.finans?.etkin).toBe(false);
    expect(yukleyici.bantDurumu()).toMatchObject({
      tur: 'reddedildi',
      mesaj: REDDEDILMIS_BANT_MESAJI,
    });

    // Diskteki dosya geri yazılmamış olmalı
    expect(await readFile(yol, 'utf8')).toBe(modAcik);

    // Host yeniden başlatıldığında ret kalıcıdır; finans hâlâ kapalı ve bant reddedildi gösterir
    const ikinciHost = new ConfigYukleyici(yol, { onayliDepo: depo });
    const acilis = await ikinciHost.yukle('acilis');
    expect(acilis.durum).toBe('reddedildi_diskte_degisiklik');
    if (acilis.durum === 'reddedildi_diskte_degisiklik') {
      expect(acilis.mesaj).toBe(REDDEDILMIS_BANT_MESAJI);
    }
    expect(ikinciHost.etkinYapilandirma()?.kisisel?.finans?.etkin).toBe(false);
    expect(ikinciHost.bantDurumu()).toMatchObject({
      tur: 'reddedildi',
      mesaj: REDDEDILMIS_BANT_MESAJI,
    });
  });

  it('ilk kurulumda kalkanı gevşeten veya kanal açan alanlar varsa maskeler ve onay bandı çıkarır', async () => {
    const { yol } = await geciciOrtamHazirla();
    const riskliIlk = (await readFile(yol, 'utf8'))
      .replace('varsayilan: acik', 'varsayilan: kapali')
      .replace('  etkin: false', '  etkin: true');
    await writeFile(yol, riskliIlk, 'utf8');

    const depo = new BellekOnayliDepo();
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: depo });
    const sonuc = await yukleyici.yukle('acilis');

    expect(sonuc.durum).toBe('onay_bekliyor');
    expect(yukleyici.etkinYapilandirma()?.kalkan?.varsayilan).toBe('acik');
    expect(yukleyici.etkinYapilandirma()?.telegram?.etkin).toBe(false);
    expect(depo.oku()).not.toBeNull();

    // Kullanıcı onaylamadan yeniden başlasa bile güvenli taban korunur ve bant tekrar çıkar
    const yeniden = new ConfigYukleyici(yol, { onayliDepo: depo });
    const acilis2 = await yeniden.yukle('acilis');
    expect(acilis2.durum).toBe('onay_bekliyor');
    expect(yeniden.etkinYapilandirma()?.kalkan?.varsayilan).toBe('acik');
    expect(yeniden.etkinYapilandirma()?.telegram?.etkin).toBe(false);
  });

  it('ilk kurulumda özel CRM URL’si ve yazma izni aynı anda onay bekler', async () => {
    const { yol } = await geciciOrtamHazirla();
    const belge = parseDocument(await readFile(yol, 'utf8'));
    belge.setIn(['crm', 'url'], 'https://onaysiz.example');
    belge.setIn(['crm', 'yazmaVarsayilani'], 'onayli');
    belge.setIn(['kalkan', 'varsayilan'], 'kapali');
    belge.setIn(['telegram', 'etkin'], true);
    await writeFile(yol, belge.toString());

    const depo = new BellekOnayliDepo();
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: depo });
    expect((await yukleyici.yukle()).durum).toBe('onay_bekliyor');
    expect(yukleyici.etkinYapilandirma()?.crm).toBeUndefined();
    expect(yukleyici.etkinYapilandirma()?.kalkan?.varsayilan).toBe('acik');
    expect(yukleyici.etkinYapilandirma()?.telegram?.etkin).toBe(false);
    expect(depo.oku()?.icerik).not.toContain('onaysiz.example');
  });

  it('maske geçersizse açık onaya kadar yapılandırmayı etkinleştirmez veya kalıcılaştırmaz', async () => {
    const { yol } = await geciciOrtamHazirla();
    const belge = parseDocument(await readFile(yol, 'utf8'));
    belge.setIn(['projeler', 'ark-sso', 'canli'], { coolify: { panel: 'main' } });
    await writeFile(yol, belge.toString());

    const depo = new BellekOnayliDepo();
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: depo });
    const acilis = await yukleyici.yukle();
    expect(acilis).toMatchObject({ durum: 'onay_bekliyor', sonGecerli: null });
    expect(yukleyici.etkinYapilandirma()).toBeNull();
    expect(depo.oku()).toBeNull();
    expect(yukleyici.bekleyenOnayiKabulEt(icerikOzetiHesapla(belge.toString()))).toBe(true);
    expect(yukleyici.etkinYapilandirma()?.ortamlar?.coolify?.[0]?.id).toBe('main');
  });

  it.each(['eksik', 'bozuk', 'sahte'] as const)('onay tabanı %s olduğunda yeniden açılışta riskler kapalı kalır', async (tur) => {
    const { dizin, yol } = await geciciOrtamHazirla();
    const veriDizini = join(dizin, 'calisma');
    const depoYolu = join(veriDizini, ONAYLI_YAPILANDIRMA_DOSYASI);
    const ilk = new ConfigYukleyici(yol, { veriDizini, onayAnahtariAl: testOnayAnahtariAl });
    await kurulumOnayla(ilk);
    const onayliIcerik = await readFile(depoYolu, 'utf8');
    const belge = parseDocument(await readFile(yol, 'utf8'));
    belge.setIn(['ortamlar', 'coolify', 0, 'url'], 'https://onaysiz.example');
    belge.setIn(['projeler', 'ark-sso', 'calistir'], [{ id: 'dev', ad: 'Yerel', komut: 'pnpm dev' }]);
    const icerik = belge.toString();
    await writeFile(yol, icerik);
    expect((await ilk.yukle()).durum).toBe('onay_bekliyor');
    expect(ilk.bekleyenOnayiReddet()).toBe(true);
    await writeFile(join(veriDizini, 'ofis.db'), 'önceki çalışma izi');
    if (tur === 'eksik') await rm(depoYolu);
    if (tur === 'bozuk') await writeFile(depoYolu, '{');
    if (tur === 'sahte') {
      const kayit = JSON.parse(onayliIcerik) as Record<string, unknown>;
      await writeFile(depoYolu, JSON.stringify({ ...kayit, icerik, ozet: icerikOzetiHesapla(icerik) }));
    }

    const yeniden = new ConfigYukleyici(yol, { veriDizini, onayAnahtariAl: testOnayAnahtariAl });
    const acilis = await yeniden.yukle();
    expect(acilis.durum).toBe('onay_bekliyor');
    if (tur === 'eksik') {
      expect(acilis).toMatchObject({ sonGecerli: null, bekleyen: { onayGerekli: expect.arrayContaining([
        expect.objectContaining({ yol: ['ortamlar', 'coolify', 'main', 'url'] }),
        expect.objectContaining({ yol: ['projeler', 'ark-sso', 'calistir', 'dev', 'komut'] }),
        expect.objectContaining({ yol: ['projeler', 'ark-sso', 'sorumlu', 'erisim'] }),
      ]) } });
      await expect(stat(depoYolu)).rejects.toMatchObject({ code: 'ENOENT' });
    } else {
      expect(acilis).toMatchObject({ sonGecerli: null, hatalar: [{ yol: '$', mesaj: expect.stringContaining('onay kaydı') }] });
    }
    expect(yeniden.etkinYapilandirma()?.ortamlar?.coolify ?? []).toEqual([]);
    expect(yeniden.etkinYapilandirma()?.projeler?.['ark-sso']?.calistir ?? []).toEqual([]);
    expect(yeniden.etkinYapilandirma()?.projeler?.['ark-sso']?.sorumlu?.erisim ?? 'aracsiz').toBe('aracsiz');
    expect(yeniden.bekleyenOnayiKabulEt(icerikOzetiHesapla(icerik))).toBe(true);
    expect(yeniden.etkinYapilandirma()?.ortamlar?.coolify?.[0]?.url).toBe('https://onaysiz.example');
  });

  it('açık depo seçimi olmadan YAML dizinine onay kaydı oluşturmaz', async () => {
    const { dizin, yol } = await geciciOrtamHazirla();
    expect(() => Reflect.construct(ConfigYukleyici, [yol])).toThrow('Onay deposu veya veri dizini gerekli');
    expect(() => new ConfigYukleyici(yol, { veriDizini: dizin })).toThrow('ayrı bir veri dizini gerekli');
    await expect(stat(join(dizin, ONAYLI_YAPILANDIRMA_DOSYASI))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('kalkan bloğu tamamen silinirse listeleri korurken diğer alanı sıcak yükler', async () => {
    const { yol } = await geciciOrtamHazirla();
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);
    const belge = parseDocument(await readFile(yol, 'utf8'));
    expect(belge.delete('kalkan')).toBe(true);
    belge.setIn(['ofis', 'ad'], 'Yeni ofis');
    await writeFile(yol, belge.toString());
    expect((await yukleyici.yukle()).durum).toBe('onay_bekliyor');
    expect(yukleyici.etkinYapilandirma()).toMatchObject({
      ofis: { ad: 'Yeni ofis' },
      kalkan: { varsayilan: 'acik', ekKomutlar: ['regex:pnpm deploy.*'], disMcp: ['coolify'] },
    });
  });

  it('yazıcı yokken ic kaynak etiketi diskteki kalkan değişikliğine yetki vermez', async () => {
    const { yol } = await geciciOrtamHazirla();
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);
    const belge = parseDocument(await readFile(yol, 'utf8'));
    belge.setIn(['kalkan', 'varsayilan'], 'kapali');
    await writeFile(yol, belge.toString());
    expect((await yukleyici.yukle('ic')).durum).toBe('onay_bekliyor');
    expect(yukleyici.etkinYapilandirma()?.kalkan?.varsayilan).toBe('acik');
  });

  it('denetim ve çalışma kapsamını genişleten dış düzenlemeleri izin verilene kadar maskeler', async () => {
    const { yol } = await geciciOrtamHazirla();
    const belge = parseDocument(await readFile(yol, 'utf8'));
    belge.setIn(['gm', 'planOnayi'], true);
    belge.set('calisanlar', belge.createNode([{ id: 'planlayici', oda: 'beyin', rol: 'Planlayıcı', saglayici: 'claude', hesap: 'claude-ana', projeler: ['ark-sso'] }]));
    await writeFile(yol, belge.toString());
    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);
    belge.delete('gm');
    belge.setIn(['hesaplar', 0, 'home'], '/tmp/baska-hesap');
    belge.setIn(['projeler', 'ark-sso', 'yol'], '/tmp/baska-proje');
    belge.setIn(['calisanlar', 0, 'projeler'], ['ark-sso', 'crm-vitrin']);
    belge.set('rutinler', [{ id: 'yeni-rutin', her: 'gun', saat: '09:00', calisan: 'ark-sso', etkin: true }]);
    belge.setIn(['ofis', 'ad'], 'Yeni ofis');
    await writeFile(yol, belge.toString());

    expect((await yukleyici.yukle()).durum).toBe('onay_bekliyor');
    expect(yukleyici.etkinYapilandirma()).toMatchObject({
      ofis: { ad: 'Yeni ofis' }, gm: { planOnayi: true },
      hesaplar: [expect.objectContaining({ home: 'varsayilan' }), expect.any(Object)],
      projeler: { 'ark-sso': { yol: '~/Projects/ark-sso' } },
      calisanlar: [expect.objectContaining({ projeler: ['ark-sso'] })], rutinler: [],
    });
  });
});
