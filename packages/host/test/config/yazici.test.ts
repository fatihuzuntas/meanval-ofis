import { cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { BellekOnayliDepo } from '../../src/config/onayliDepo.js';
import { ConfigYazici, ConfigYazimHatasi, icerikOzetiHesapla } from '../../src/config/yazici.js';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { kurulumOnayla } from './kurulum.js';

const BU_DIZIN = dirname(fileURLToPath(import.meta.url));
const GECERLI_FIXTURE = join(BU_DIZIN, '..', 'fixtures', 'config', 'gecerli-v4.yaml');

const geciciDizinler: string[] = [];

async function geciciDosyaHazirla(): Promise<{ dizin: string; yol: string }> {
  const dizin = await mkdtemp(join(tmpdir(), 'ofis-yazici-'));
  geciciDizinler.push(dizin);
  const yol = join(dizin, 'ofis.yaml');
  await cp(GECERLI_FIXTURE, yol);
  return { dizin, yol };
}

afterEach(async () => {
  await Promise.all(geciciDizinler.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('ConfigYazici', () => {
  it('proje durumu değiştirirken yorumları, sırayı ve 0600 dosya modunu korur', async () => {
    const { dizin, yol } = await geciciDosyaHazirla();
    const yazici = new ConfigYazici();

    const sonuc = await yazici.projeDurumuDegistir(yol, 'ark-sso', 'beklemede');
    expect(sonuc.veri.projeler?.['ark-sso']?.durum).toBe('beklemede');

    const bilgi = await stat(yol);
    expect(bilgi.mode & 0o777).toBe(0o600);

    const diskIcerik = await readFile(yol, 'utf8');
    expect(diskIcerik).toContain('# Meanval Ofis ana yapılandırma dosyası (v4)');
    expect(diskIcerik).toContain('# ana tabela adı');
    expect(diskIcerik).toContain('# Kurumlar sırası = 3B kanat sırası');
    expect(diskIcerik).toContain('# Proje kayıtları (yorumlar yazım sonrası korunmalıdır)');
    expect(diskIcerik).toContain('durum: beklemede # satır içi durum yorumu');
    expect(diskIcerik.indexOf('crm-vitrin:')).toBeLessThan(diskIcerik.indexOf('ark-sso:'));

    const dosyalar = await readdir(dizin);
    expect(dosyalar).toEqual(['ofis.yaml']);
  });

  it('YAML takma adı (alias) düğümlü alanda güncelleme yaparken yorumu korur', async () => {
    const { yol } = await geciciDosyaHazirla();
    const icerik = await readFile(yol, 'utf8');
    const takmaAdli = icerik
      .replace('durum: aktif # ana CRM projesi', 'durum: &ortakDurum aktif # ana CRM projesi')
      .replace('durum: aktif # satır içi durum yorumu', 'durum: *ortakDurum # takma ad satır içi yorumu');
    await writeFile(yol, takmaAdli, 'utf8');

    const yazici = new ConfigYazici();
    await yazici.projeDurumuDegistir(yol, 'ark-sso', 'beklemede');

    const guncel = await readFile(yol, 'utf8');
    expect(guncel).toContain('durum: beklemede # takma ad satır içi yorumu');
  });

  it('eşzamanlı yazımları dosya başına Promise kuyruğu (mutex) ile sıraya alır', async () => {
    const { yol } = await geciciDosyaHazirla();
    const yazici = new ConfigYazici();

    await Promise.all([
      yazici.projeDurumuDegistir(yol, 'crm-vitrin', 'beklemede'),
      yazici.projeDurumuDegistir(yol, 'ark-sso', 'arsiv'),
    ]);

    const yukleyici = new ConfigYukleyici(yol, { onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);
    expect(yukleyici.etkinYapilandirma()?.projeler?.['crm-vitrin']?.durum).toBe('beklemede');
    expect(yukleyici.etkinYapilandirma()?.projeler?.['ark-sso']?.durum).toBe('arsiv');
  });

  it('diskte bekleyen dış düzenleme varsa yazımı dis_duzenleme_bekliyor ile reddeder ve aklamaz', async () => {
    const { yol } = await geciciDosyaHazirla();
    const yazici = new ConfigYazici();
    const yukleyici = new ConfigYukleyici(yol, { yazici, onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);

    // Dış düzenleme: kalkanı kapat
    const disDuzenli = (await readFile(yol, 'utf8')).replace('varsayilan: acik', 'varsayilan: kapali');
    await writeFile(yol, disDuzenli, 'utf8');
    expect((await yukleyici.yukle('izleyici')).durum).toBe('onay_bekliyor');

    // UI üzerinden zararsız proje durumu yazımı reddedilmelidir
    let yakalanan: unknown = null;
    try {
      await yazici.projeDurumuDegistir(yol, 'ark-sso', 'beklemede');
    } catch (hata) {
      yakalanan = hata;
    }
    expect(yakalanan).toBeInstanceOf(ConfigYazimHatasi);
    expect((yakalanan as ConfigYazimHatasi).kod).toBe('dis_duzenleme_bekliyor');

    // Sonraki yüklemede bekleyen kalkan değişikliği aklanmamış olmalı
    const yeniden = await yukleyici.yukle('izleyici');
    expect(yeniden.durum).toBe('onay_bekliyor');
    expect(yukleyici.etkinYapilandirma()?.kalkan?.varsayilan).toBe('acik');
  });

  it('son yazım özetini eşleşmede tüketir ve eski özeti tekrar kabul etmez', async () => {
    const { yol } = await geciciDosyaHazirla();
    const yazici = new ConfigYazici();
    const yukleyici = new ConfigYukleyici(yol, { yazici, onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);

    // 1. İç yazım (H1): kalkanı kapat
    const y1 = await yazici.belgeGuncelle(yol, (doc) => {
      doc.setIn(['kalkan', 'varsayilan'], 'kapali');
    });
    expect(yazici.sonYazimOzeti()).toBe(y1.ozet);
    expect((await yukleyici.yukle('izleyici')).durum).toBe('hazir');
    expect(yazici.sonYazimOzeti()).toBeNull(); // yüklemede tüketildi

    // 2. İç yazım (H2): kalkanı tekrar aç
    await yazici.belgeGuncelle(yol, (doc) => {
      doc.setIn(['kalkan', 'varsayilan'], 'acik');
    });
    expect((await yukleyici.yukle('izleyici')).durum).toBe('hazir');

    // Dış süreç dosyayı H1 baytlarına geri çevirirse artık kendi yazımı sayılmaz!
    await writeFile(yol, y1.icerik, 'utf8');
    const geriDonus = await yukleyici.yukle('izleyici');
    expect(geriDonus.durum).toBe('onay_bekliyor');
    expect(yukleyici.etkinYapilandirma()?.kalkan?.varsayilan).toBe('acik');
  });

  it('izleyici önceki yazımı geç okusa bile en son iç yazımın onayı korunur', async () => {
    const { yol } = await geciciDosyaHazirla();
    const yazici = new ConfigYazici();
    const yukleyici = new ConfigYukleyici(yol, { yazici, onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);
    const onceki = await yazici.projeDurumuDegistir(yol, 'ark-sso', 'beklemede');
    const son = await yazici.projeEkle(yol, 'yeni', {
      kurum: 'ark', sorumlu: { saglayici: 'agy', hesap: 'agy-ana', erisim: 'tam' },
    });
    expect(yazici.ozetTuket(onceki.ozet)).toBe(false);
    expect(yazici.sonYazimOzeti()).toBe(son.ozet);
    yukleyici.iceriktenYukle(onceki.icerik);
    expect((await yukleyici.yukle()).durum).toBe('hazir');
    expect(yukleyici.etkinYapilandirma()?.projeler?.yeni?.sorumlu?.erisim).toBe('tam');
  });

  it('reddedilen alanı maskeleyip iç yazımı uygular, yorum ve serbest düzenlemeyi korur', async () => {
    const { yol } = await geciciDosyaHazirla();
    const yazici = new ConfigYazici();
    const yukleyici = new ConfigYukleyici(yol, { yazici, onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);
    const disIcerik = (await readFile(yol, 'utf8'))
      .replace('  etkin: false', '  etkin: true # kanal yorumu')
      .replace('"Meanval Ofis"', '"Yeni Ofis"');
    await writeFile(yol, disIcerik);
    expect((await yukleyici.yukle()).durum).toBe('onay_bekliyor');
    expect(yukleyici.bekleyenOnayiReddet()).toBe(true);
    expect(await readFile(yol, 'utf8')).toBe(disIcerik);

    const yeniDisIcerik = disIcerik.replace('varsayilan: acik', 'varsayilan: kapali');
    await writeFile(yol, yeniDisIcerik);
    await expect(yazici.projeDurumuDegistir(yol, 'ark-sso', 'beklemede', {
      beklenenOzet: icerikOzetiHesapla(yeniDisIcerik),
    })).rejects.toMatchObject({ kod: 'dis_duzenleme_bekliyor' });
    expect(await readFile(yol, 'utf8')).toBe(yeniDisIcerik);
    await writeFile(yol, disIcerik);

    await yazici.projeDurumuDegistir(yol, 'ark-sso', 'beklemede');
    expect(await readFile(yol, 'utf8')).toContain('etkin: false # kanal yorumu');
    expect((await yukleyici.yukle()).durum).toBe('hazir');
    expect(yukleyici.etkinYapilandirma()).toMatchObject({
      ofis: { ad: 'Yeni Ofis' }, telegram: { etkin: false }, projeler: { 'ark-sso': { durum: 'beklemede' } },
    });
    expect(yukleyici.bantDurumu()).toEqual({ tur: 'yok' });
  });

  it('reddedilen alanın çapasına bağlı serbest değeri ve yorumunu korur', async () => {
    const { yol } = await geciciDosyaHazirla();
    const yazici = new ConfigYazici();
    const yukleyici = new ConfigYukleyici(yol, { yazici, onayliDepo: new BellekOnayliDepo() });
    await kurulumOnayla(yukleyici);
    const disIcerik = (await readFile(yol, 'utf8'))
      .replace('  etkin: false', '  etkin: &ayar true # kanal yorumu') + '\ngm:\n  planOnayi: *ayar # plan yorumu\n';
    await writeFile(yol, disIcerik);
    expect((await yukleyici.yukle()).durum).toBe('onay_bekliyor');
    expect(yukleyici.bekleyenOnayiReddet()).toBe(true);

    const sonuc = await yazici.projeDurumuDegistir(yol, 'ark-sso', 'beklemede');
    expect(sonuc.veri).toMatchObject({ telegram: { etkin: false }, gm: { planOnayi: true } });
    expect(sonuc.icerik).toContain('planOnayi: true # plan yorumu');
    expect(sonuc.icerik).toContain('false # kanal yorumu');
  });

  it('projeEkle ve kurumEkle yorumları korur, şema hatasında ve sözdizimi hatasında sır sızdırmaz', async () => {
    const { dizin, yol } = await geciciDosyaHazirla();
    const yazici = new ConfigYazici();

    await yazici.kurumEkle(yol, 'ortak', { ad: 'Ortak Proje', takmaAd: 'Kurum E', renk: '#112233' });
    const projeSonuc = await yazici.projeEkle(yol, 'yeni-proje', {
      kurum: 'ortak',
      yol: '~/Projects/yeni-proje',
      durum: 'gecici',
      geciciBitis: '2026-12-06',
    });
    expect(projeSonuc.veri.kurumlar.ortak?.ad).toBe('Ortak Proje');
    expect(projeSonuc.veri.projeler?.['yeni-proje']?.kurum).toBe('ortak');

    // Şema hatasında diske yazmaz
    const onceki = await readFile(yol, 'utf8');
    await expect(
      yazici.projeEkle(yol, 'hatali-proje', { kurum: 'olmayan-kurum', durum: 'aktif' }),
    ).rejects.toBeInstanceOf(ConfigYazimHatasi);
    expect(await readFile(yol, 'utf8')).toBe(onceki);
    expect(await readdir(dizin)).toEqual(['ofis.yaml']);

    // Bozuk YAML'da kaynak satırdaki sır hata mesajına sızmaz
    const kanarya = 'KANARYA_SIR_TOKEN_987654';
    await writeFile(yol, `surum: 4\nofis: [ # ${kanarya}\n`, 'utf8');
    let hata: unknown = null;
    try {
      await yazici.projeDurumuDegistir(yol, 'ark-sso', 'beklemede');
    } catch (e) {
      hata = e;
    }
    expect(hata).toBeInstanceOf(ConfigYazimHatasi);
    const yazimHata = hata as ConfigYazimHatasi;
    expect(yazimHata.kod).toBe('sozdizimi_hatasi');
    expect(JSON.stringify(yazimHata.hatalar)).not.toContain(kanarya);
    expect(yazimHata.message).not.toContain(kanarya);
  });

  it('atomikYaz başarısız olursa önceden kaydedilen kendi-yazım özeti geri alınır', async () => {
    const { dizin, yol } = await geciciDosyaHazirla();
    const yazici = new ConfigYazici();
    // Dizin yazma iznini kaldırıp atomik geçici dosya açılışını başarısız kıl
    const { chmod } = await import('node:fs/promises');
    await chmod(dizin, 0o500);
    try {
      await expect(yazici.projeDurumuDegistir(yol, 'ark-sso', 'beklemede')).rejects.toThrow();
      expect(yazici.sonYazimOzeti()).toBeNull();
    } finally {
      await chmod(dizin, 0o700);
    }
  });

  // Canlı tur bulgu 13: 80 karakteri aşan dokunulmayan tek satırlık akış blokları ({...}) çok satıra açılıyordu.
  it('dokunulmayan tek satırlık akış bloklarını ve yorumları satırı satırına korur', async () => {
    const { yol } = await geciciDosyaHazirla();
    await cp(join(BU_DIZIN, '..', 'fixtures', 'config', 'plan-10-2.yaml'), yol);
    const once = await readFile(yol, 'utf8');
    expect(once.split('\n').some((satir) => satir.length > 80 && satir.includes('{'))).toBe(true);
    const yazici = new ConfigYazici();

    const sonuc = await yazici.projeDurumuDegistir(yol, 'acmeSite', 'beklemede');
    const beklenen = once.replace(/(\n {2}acmeSite:\n(?: {4}.*\n)*? {4}durum: )aktif/, '$1beklemede');
    expect(beklenen).not.toBe(once);
    expect(sonuc.icerik).toBe(beklenen);

    // Değişen uzun akış bloğu da tek satırda kalır; kaynak dolgusu korunur.
    const ikinci = await yazici.belgeGuncelle(yol, (doc) => {
      doc.setIn(['projeler', 'acmeSite', 'sorumlu', 'model'], 'gemini-3.8-flash-low');
    });
    expect(ikinci.icerik).toBe(beklenen.replace('model: gemini-3.8-flash-high, hesap: agy-ana', 'model: gemini-3.8-flash-low, hesap: agy-ana'));
  });
});
