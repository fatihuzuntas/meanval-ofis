import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, randomBytes, sign } from 'node:crypto';
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { YardimciCalistirCiktisiSemasi, YardimciDurumSemasi } from '../../src/yonetici/yardimci.js';

interface Istek {
  istekId: string;
  nonce: string;
  bitisMs: number;
  sureSn: number;
  cwd: string;
  komut: string;
}

interface Vektor {
  acik: string;
  gizliPkcs8: string;
  parmakIzi: string;
  istek: Istek & { makineId: string };
  imza: string;
}
const kaynak = fileURLToPath(new URL('../../../../tools/meanval-kok/', import.meta.url));
const vektor = JSON.parse(readFileSync(
  new URL('../../../mobil-protokol/test/vektorler/yonetici-onay.json', import.meta.url), 'utf8',
)) as Vektor;
const karakterVektoru = JSON.parse(readFileSync(
  new URL('../../../mobil-protokol/test/vektorler/yonetici-karakter.json', import.meta.url), 'utf8',
)) as Record<'yasakKodNoktalari' | 'gecerliKomutlar' | 'nfcOlmayanKomutlar' | 'gecerliCwd' | 'gecersizCwd', string[]>;
const { makineId, ...vektorIstegi } = vektor.istek;
const anahtar = createPrivateKey({ key: Buffer.from(vektor.gizliPkcs8, 'base64url'), format: 'der', type: 'pkcs8' });
const hesap = userInfo();
const sudoKullanicisi = hesap.uid === 0 ? { username: 'daemon', uid: 1 } : hesap;
const CLT = '/Library/Developer/CommandLineTools';
const derlemeOrtami = existsSync(CLT) ? { ...process.env, DEVELOPER_DIR: CLT } : process.env;
const swiftcVar = process.platform === 'darwin'
  && spawnSync('swiftc', ['--version'], { env: derlemeOrtami, timeout: 30_000 }).status === 0;

function derle(dizin: string, ikili: string): void {
  const mimari = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  const argumanlar = ['-Onone', '-D', 'OZ_TEST', '-target', `${mimari}-apple-macosx14.0`, '-module-cache-path', join(dizin, 'moduller')];
  const cltSwift = join(CLT, 'usr/include/swift');
  if (existsSync(join(cltSwift, 'module.modulemap')) && existsSync(join(cltSwift, 'bridging.modulemap'))) {
    const bos = join(dizin, 'bos.modulemap');
    const overlay = join(dizin, 'overlay.json');
    writeFileSync(bos, '');
    writeFileSync(overlay, JSON.stringify({
      version: 0, 'case-sensitive': 'false',
      roots: [{ type: 'directory', name: cltSwift, contents: [{ type: 'file', name: 'bridging.modulemap', 'external-contents': bos }] }],
    }));
    argumanlar.push('-vfsoverlay', overlay);
  }
  argumanlar.push(...['main.swift', 'Dogrulama.swift', 'Durum.swift', 'Surec.swift'].map((ad) => join(kaynak, ad)), '-o', ikili);
  execFileSync('swiftc', argumanlar, { env: derlemeOrtami, timeout: 280_000 }); // tam koşu yükünde derleme uzun sürer
}

function imzala(istek: Istek): string {
  const sha256 = (metin: string) => createHash('sha256').update(metin, 'utf8').digest('hex');
  const metin = ['meanval-kok/v1/onay', makineId, istek.istekId, istek.nonce, istek.bitisMs, istek.sureSn,
    sha256(istek.cwd), sha256(istek.komut)].join('\n');
  return sign(null, Buffer.from(metin, 'utf8'), anahtar).toString('base64url');
}

describe.skipIf(!swiftcVar)('meanval-kok', () => {
  let derleme: string;
  let ikili: string;
  let testDizini: string;
  let durum: string;
  beforeAll(() => {
    derleme = realpathSync(mkdtempSync(join(tmpdir(), 'meanval-kok-test-')));
    ikili = join(derleme, 'meanval-kok');
    derle(derleme, ikili);
  }, 300_000);
  afterAll(() => rmSync(derleme, { force: true, recursive: true }));
  afterEach(() => rmSync(testDizini, { force: true, recursive: true }));

  function ortam(): NodeJS.ProcessEnv {
    return {
      ...process.env, MEANVAL_KOK_TEST_DIZIN: testDizini, SUDO_USER: sudoKullanicisi.username,
      SUDO_UID: String(sudoKullanicisi.uid), KOK_TEST_GIZLI: 'ortama-sizmamali',
    };
  }
  function yardimci(argumanlar: string[], girdi = '', yol = ikili, ekOrtam: NodeJS.ProcessEnv = {}) {
    const sonuc = spawnSync(yol, argumanlar, {
      input: girdi, encoding: 'utf8', timeout: 12_000, maxBuffer: 4 * 1024 * 1024,
      env: { ...ortam(), ...ekOrtam },
    });
    expect(sonuc.error).toBeUndefined();
    return sonuc;
  }
  function asenkronYardimci(argumanlar: string[], yol = ikili) {
    const { promise: sonuc, resolve, reject } = Promise.withResolvers<string>();
    const { stdin, stdout } = execFile(yol, argumanlar, { env: ortam(), timeout: 12_000 }, (hata, cikti) => {
      if (hata) reject(hata);
      else resolve(cikti);
    });
    if (!stdin || !stdout) throw new Error('Yardımcı boruları açılamadı');
    stdin.once('error', reject);
    return { stdin, stdout, sonuc };
  }
  function basariliCagri(argumanlar: string[], girdi = '', yol = ikili): string {
    const sonuc = yardimci(argumanlar, girdi, yol);
    expect(sonuc.status, sonuc.stderr).toBe(0);
    return sonuc.stdout;
  }
  function durumOku() {
    return YardimciDurumSemasi.parse(JSON.parse(basariliCagri(['durum'])) as unknown);
  }
  function yeniIstek(alanlar: Partial<Istek> = {}): Istek {
    return {
      ...vektorIstegi, nonce: randomBytes(24).toString('base64url'), bitisMs: Date.now() + 60_000,
      sureSn: 10, cwd: testDizini, komut: 'printf ok', ...alanlar,
    };
  }
  function calistir(istek: Istek, imza = imzala(istek)) {
    const cikti = basariliCagri(['calistir'], JSON.stringify({ ...istek, imza }));
    return calistirCiktisiniOku(cikti);
  }
  function calistirCiktisiniOku(cikti: string) {
    return YardimciCalistirCiktisiSemasi.parse(JSON.parse(cikti) as unknown);
  }

  beforeEach(() => {
    testDizini = mkdtempSync(join(derleme, 'kosu-'));
    durum = join(testDizini, 'durum');
    const pub = join(testDizini, 'telefon.pub');
    writeFileSync(pub, `${vektor.acik}\n`);
    expect(basariliCagri(['kur', pub], 'evet\n')).toContain(vektor.parmakIzi);
    const uretilen = readFileSync(join(durum, 'makine'), 'utf8');
    expect(uretilen).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(uretilen, 'base64url')).toHaveLength(32);
    writeFileSync(join(durum, 'makine'), makineId);
  });

  it('kurulu anahtarı raporlar ve imzalanan komutu çalıştırır', () => {
    expect(durumOku()).toEqual({ kurulu: true, iptal: false, parmakIzi: vektor.parmakIzi, makineId });
    expect(readFileSync(join(durum, 'nonce'), 'utf8')).toBe('{}');
    const istek = yeniIstek();
    expect(calistir(istek)).toEqual({ durum: 'tamam', cikisKodu: 0, cikti: 'ok', kesildi: false });
    const kayit: unknown = JSON.parse(readFileSync(join(durum, 'gunluk'), 'utf8'));
    expect(kayit).toEqual({
      zaman: expect.any(Number), istekId: istek.istekId, sonuc: 'tamam', sureMs: expect.any(Number), cikisKodu: 0,
      komutSha256: createHash('sha256').update(istek.komut).digest('hex').slice(0, 12),
    });
  });
  // Vektörün gerçek komutu yalnız geçerlilik penceresi dışındayken gönderilir.
  it('sabit Ed25519 vektörünü doğrular', ({ skip }) => {
    const kalanMs = vektorIstegi.bitisMs - Date.now();
    if (kalanMs > 0 && kalanMs <= 125_000) return skip();
    expect(calistir(vektorIstegi, vektor.imza)).toEqual({ durum: 'red', kod: 'suresi_doldu' });
  });
  it('bozuk imzayı ve imzadan sonra değiştirilmiş komutu reddeder', () => {
    const istek = yeniIstek();
    expect(calistir(istek, Buffer.alloc(64).toString('base64url'))).toEqual({ durum: 'red', kod: 'imza' });
    expect(calistir({ ...istek, komut: 'printf degisti' }, imzala(istek))).toEqual({ durum: 'red', kod: 'imza' });
  });
  it('süresi geçmiş veya 120 saniyeden uzun onayı reddeder', () => {
    expect(calistir(yeniIstek({ bitisMs: Date.now() - 1000 }))).toEqual({ durum: 'red', kod: 'suresi_doldu' });
    expect(calistir(yeniIstek({ bitisMs: Date.now() + 130_000 }))).toEqual({ durum: 'red', kod: 'suresi_doldu' });
  });
  it('aynı nonce değerini reddeder ve eski kayıtları budar', () => {
    writeFileSync(join(durum, 'nonce'), JSON.stringify({ eskiNonce: Date.now() - 86_500_000 }));
    const istek = yeniIstek();
    expect(calistir(istek).durum).toBe('tamam');
    expect(calistir(istek)).toEqual({ durum: 'red', kod: 'tekrar' });
    expect(JSON.parse(readFileSync(join(durum, 'nonce'), 'utf8'))).toEqual({ [istek.nonce]: expect.any(Number) });
  });

  it('eşzamanlı iki çağrıdan yalnız biri aynı nonce ile çalışır', async () => {
    const istek = yeniIstek({ komut: 'printf x >> calisma-sayisi' });
    const girdi = JSON.stringify({ ...istek, imza: imzala(istek) });
    const cagri = [asenkronYardimci(['calistir']), asenkronYardimci(['calistir'])];
    cagri.forEach(({ stdin }) => stdin.end(girdi));
    const sonuclar = (await Promise.all(cagri.map(({ sonuc }) => sonuc))).map(calistirCiktisiniOku);
    expect(sonuclar).toContainEqual({ durum: 'tamam', cikisKodu: 0, cikti: '', kesildi: false });
    expect(sonuclar).toContainEqual({ durum: 'red', kod: 'tekrar' });
    expect(readFileSync(join(testDizini, 'calisma-sayisi'), 'utf8')).toBe('x');
  });
  it('bozuk ve eksik nonce defterinde geçerli imzayı reddeder', () => {
    const defter = join(durum, 'nonce');
    const istek = yeniIstek();
    expect(calistir(istek).durum).toBe('tamam');
    writeFileSync(defter, '{"yarim":');
    expect(calistir(istek)).toEqual({ durum: 'red', kod: 'durum_bozuk' });
    rmSync(defter);
    expect(calistir(istek)).toEqual({ durum: 'red', kod: 'durum_bozuk' });
    expect(existsSync(defter)).toBe(false);
    const kuruluIkili = join(testDizini, 'PrivilegedHelperTools', 'meanval-kok');
    basariliCagri(['kur', join(testDizini, 'telefon.pub')], 'evet\n', kuruluIkili);
    expect(durumOku().makineId).not.toBe(makineId);
    expect(readFileSync(defter, 'utf8')).toBe('{}');
    expect(calistir(istek)).toEqual({ durum: 'red', kod: 'imza' });
  });
  it.each([['anahtar.pub', 'anahtar_yok'], ['makine', 'imza'], ['nonce', 'durum_bozuk']])(
    '%s için sembolik bağ ve grup/diğer yazma iznini reddeder', (dosya, kod) => {
      const yol = join(durum, dosya);
      const asil = `${yol}.asil`;
      renameSync(yol, asil);
      symlinkSync(asil, yol);
      expect(calistir(yeniIstek())).toEqual({ durum: 'red', kod });
      rmSync(yol);
      renameSync(asil, yol);
      for (const kip of [0o620, 0o602]) {
        chmodSync(yol, kip);
        expect(calistir(yeniIstek())).toEqual({ durum: 'red', kod });
      }
    },
  );

  it('yasak karakterleri imzadan önce reddeder', () => {
    for (const nokta of karakterVektoru.yasakKodNoktalari) {
      const karakter = String.fromCodePoint(Number.parseInt(nokta.slice(2), 16));
      expect(calistir(yeniIstek({ komut: `printf a${karakter}b` }), 'bozuk'), `komut ${nokta}`)
        .toEqual({ durum: 'red', kod: 'yasak_karakter' });
      expect(calistir(yeniIstek({ cwd: `${testDizini}/a${karakter}b` }), 'bozuk'), `cwd ${nokta}`)
        .toEqual({ durum: 'red', kod: 'yasak_karakter' });
    }
    for (const komut of karakterVektoru.nfcOlmayanKomutlar) {
      expect(calistir(yeniIstek({ komut }), 'bozuk')).toEqual({ durum: 'red', kod: 'yasak_karakter' });
    }
    for (const cwd of karakterVektoru.gecersizCwd) {
      const sonuc = calistir(yeniIstek({ cwd }), 'bozuk');
      expect(sonuc.durum).toBe('red');
      expect(['yasak_karakter', 'cwd']).toContain(sonuc.kod);
    }
  }, 25_000);
  it('imzalı geçerli Unicode vektörlerini ve skalar sınırlarını kabul eder', () => {
    // Süre reddi, komutu çalıştırmadan karakter ve imza denetimlerinin geçtiğini gösterir.
    for (const komut of karakterVektoru.gecerliKomutlar) {
      expect(calistir(yeniIstek({ komut, sureSn: 0 }))).toEqual({ durum: 'red', kod: 'sure' });
    }
    for (const cwd of karakterVektoru.gecerliCwd) {
      expect(calistir(yeniIstek({ cwd, sureSn: 0 }))).toEqual({ durum: 'red', kod: 'sure' });
    }
    const komut = `: #${'🙂'.repeat(3997)}`;
    const cwd = `/${'🙂'.repeat(1023)}`;
    expect(calistir(yeniIstek({ komut, cwd, sureSn: 0 }))).toEqual({ durum: 'red', kod: 'sure' });
    expect(calistir(yeniIstek({ komut: `${komut}🙂` }))).toEqual({ durum: 'red', kod: 'yasak_karakter' });
    expect(calistir(yeniIstek({ cwd: `${cwd}🙂` }))).toEqual({ durum: 'red', kod: 'yasak_karakter' });
    const nfcDizin = join(testDizini, 'Kişisel');
    mkdirSync(nfcDizin);
    expect(calistir(yeniIstek({ cwd: nfcDizin, komut: "printf 'şğüöçıİ'" })).cikti).toBe('şğüöçıİ');
  });

  it('son ve ara cwd bileşenindeki sembolik bağı reddeder', () => {
    const altDizin = join(testDizini, 'asil', 'alt');
    const bag = join(testDizini, 'bag');
    mkdirSync(altDizin, { recursive: true });
    symlinkSync(join(testDizini, 'asil'), bag);
    for (const cwd of [bag, join(bag, 'alt')]) {
      expect(calistir(yeniIstek({ cwd }))).toEqual({ durum: 'red', kod: 'cwd' });
    }
    expect(calistir(yeniIstek({ cwd: `${altDizin}//../alt`, komut: 'pwd -P' })).cikti?.trim()).toBe(altDizin);
  });
  it('64 KiB girdiyi kabul eder ve bir bayt fazlasını reddeder', () => {
    const istek = yeniIstek();
    const json = JSON.stringify({ ...istek, imza: imzala(istek) });
    const girdi = json.padEnd(json.length + 64 * 1024 - Buffer.byteLength(json), ' ');
    expect(calistirCiktisiniOku(basariliCagri(['calistir'], `${girdi} `))).toEqual({ durum: 'red', kod: 'girdi' });
    expect(calistirCiktisiniOku(basariliCagri(['calistir'], girdi)).durum).toBe('tamam');
  });
  it('stdin açık kaldığında parçalar gelse bile toplam beş saniyede reddeder', async () => {
    const baslangic = performance.now();
    const { stdin, sonuc } = asenkronYardimci(['calistir']);
    stdin.write('{');
    const zamanlayici = setTimeout(() => { stdin.write('"parca":'); }, 2500);
    try {
      expect(calistirCiktisiniOku(await sonuc)).toEqual({ durum: 'red', kod: 'girdi' });
      expect(performance.now() - baslangic).toBeGreaterThanOrEqual(4900);
      expect(performance.now() - baslangic).toBeLessThan(7000);
    } finally {
      clearTimeout(zamanlayici);
    }
  }, 13_000);
  it('günlük MiB sınırında döner, komut sözcüğü ve çıktı günlüğe yazılmaz', () => {
    const gunluk = join(durum, 'gunluk');
    const onceki = Buffer.alloc(1024 * 1024, 'x');
    writeFileSync(`${gunluk}.1`, 'daha eski günlük');
    writeFileSync(gunluk, onceki);
    const komut = 'GIZLI_ORNEK=deger printf gorunmemeli; exit 3';
    expect(calistir(yeniIstek({ komut }))).toMatchObject({ cikisKodu: 3, cikti: 'gorunmemeli' });
    const icerik = readFileSync(gunluk, 'utf8');
    expect(icerik).not.toMatch(/GIZLI_ORNEK|gorunmemeli|ilkSozcuk/);
    expect(JSON.parse(icerik)).toMatchObject({ sonuc: 'hata', cikisKodu: 3 });
    expect(readFileSync(`${gunluk}.1`).equals(onceki)).toBe(true);
  });
  it('çalışma süresini denetler ve cwd yanlış olsa da geçerli nonce değerini tüketir', () => {
    expect(calistir(yeniIstek({ sureSn: 901 }))).toEqual({ durum: 'red', kod: 'sure' });
    const istek = yeniIstek({ cwd: join(testDizini, 'telefon.pub') });
    expect(calistir(istek)).toEqual({ durum: 'red', kod: 'cwd' });
    expect(calistir(istek)).toEqual({ durum: 'red', kod: 'tekrar' });
  });

  it('kabuk ortamına yalnız izin verilen değişkenleri aktarır ve stdin kapalıdır', () => {
    const izinli = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: '/var/root', LANG: 'en_US.UTF-8' };
    // /bin/sh PWD gibi kendi değişkenlerini temiz ortamda da ekleyebilir.
    const temiz = execFileSync('/bin/sh', ['-c', 'env'], { cwd: testDizini, env: izinli, encoding: 'utf8' });
    const sonuc = calistir(yeniIstek({ komut: 'env' }));
    expect(sonuc.durum).toBe('tamam');
    expect(sonuc.cikti?.trim().split('\n').sort()).toEqual(temiz.trim().split('\n').sort());
    expect(sonuc.cikti).not.toContain('KOK_TEST_GIZLI');
    expect(calistir(yeniIstek({ komut: 'read satir || printf kapali' })).cikti).toBe('kapali');
  });
  it('stdout ve stderr akışlarını birleştirir ve toplam çıktıyı 1 MiB ile sınırlar', () => {
    expect(calistir(yeniIstek({ komut: 'printf a; printf b >&2; exit 7' })))
      .toEqual({ durum: 'hata', cikisKodu: 7, cikti: 'ab', kesildi: false });
    const sonuc = calistir(yeniIstek({
      komut: "dd if=/dev/zero bs=1048576 count=1 2>/dev/null | tr '\\000' a; printf b >&2",
    }));
    expect(sonuc).toMatchObject({ durum: 'tamam', cikti: 'a'.repeat(1024 * 1024), kesildi: true });
  });
  it('TERM sinyaline direnen süreç grubunu beş saniye sonra durdurur', () => {
    const sonuc = calistir(yeniIstek({ komut: "trap '' TERM; sleep 10 & printf hazir; wait", sureSn: 1 }));
    expect(sonuc).toMatchObject({ durum: 'hata', kod: 'zaman_asimi', cikti: 'hazir' });
  }, 13_000);
  it.each(['sleep 300 &', "trap '' TERM; sleep 300 >/dev/null 2>&1 &"])(
    'kabuk başarılı çıkınca arka plan sürecini temizler (%s)', (komut) => {
      const sonuc = calistir(yeniIstek({ komut: `${komut} printf '%s' "$!"` }));
      expect(sonuc).toMatchObject({ durum: 'tamam', cikisKodu: 0 });
      expect(sonuc.cikti).toMatch(/^\d+$/);
      const pid = Number(sonuc.cikti);
      try {
        expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
      } finally {
        try { process.kill(pid, 'SIGKILL'); } catch { /* Süreç zaten kapanmıştır. */ }
      }
    },
  );

  it('parmak izi onayı beklerken ikili yolu değişse de gösterilen baytları kurar', async () => {
    const kaynakIkili = join(testDizini, 'kaynak-ikili');
    const kuruluIkili = join(testDizini, 'PrivilegedHelperTools', 'meanval-kok');
    const beklenen = readFileSync(ikili);
    const ozet = createHash('sha256').update(beklenen).digest('hex');
    copyFileSync(ikili, kaynakIkili);
    const { stdin, stdout, sonuc } = asenkronYardimci(['kur', join(testDizini, 'telefon.pub')], kaynakIkili);
    const onaySorusu = Promise.withResolvers<string>();
    let metin = '';
    stdout.on('data', (parca: string) => {
      metin += parca;
      if (metin.includes('(evet yazın)')) onaySorusu.resolve(metin);
    });
    const onayMetni = await Promise.race([onaySorusu.promise, sonuc.then(() => { throw new Error('Onay sorusu yok'); })]);
    expect(onayMetni).toContain(`Yardımcı ikili SHA-256: ${ozet}`);
    const yeniKaynak = `${kaynakIkili}.yeni`;
    writeFileSync(yeniKaynak, 'farklı baytlar');
    renameSync(yeniKaynak, kaynakIkili);
    stdin.end('evet\n');
    await sonuc;
    expect(readFileSync(kuruluIkili).equals(beklenen)).toBe(true);
  });
  it('sudo kullanıcı adıyla eşleşmeyen ve sıfır UID değerini reddeder', () => {
    for (const uid of [undefined, '0', String(sudoKullanicisi.uid + 1)]) {
      const sonuc = yardimci(['kur', join(testDizini, 'telefon.pub')], 'evet\n', ikili, { SUDO_UID: uid });
      expect(sonuc.status).toBe(1);
      expect(sonuc.stderr).toContain('SUDO_UID');
    }
  });

  it('kurulum kiplerini ve dar sudoers kuralını yazar, kaldırınca dosyaları siler', () => {
    const sudoers = join(testDizini, 'sudoers.d', 'meanval-kok');
    const kuruluIkili = join(testDizini, 'PrivilegedHelperTools', 'meanval-kok');
    const kilit = join(durum, 'kilit');
    const kilitInodu = statSync(kilit).ino;
    const ikiliInodu = statSync(kuruluIkili).ino;
    expect(statSync(durum).mode & 0o777).toBe(0o700);
    expect(statSync(kilit).mode & 0o777).toBe(0o600);
    expect(statSync(join(durum, 'anahtar.pub')).mode & 0o777).toBe(0o600);
    expect(statSync(sudoers).mode & 0o777).toBe(0o440);
    expect(statSync(kuruluIkili).mode & 0o777).toBe(0o755);
    expect(readFileSync(sudoers, 'utf8')).toBe(
      `${sudoKullanicisi.username} ALL=(root) NOPASSWD: ${kuruluIkili} calistir, ${kuruluIkili} durum, ${kuruluIkili} iptal\n`,
    );
    const bozuk = join(testDizini, 'bozuk.pub');
    writeFileSync(bozuk, `${vektor.acik}\n\n`);
    expect(yardimci(['kur', bozuk], 'evet\n').status).not.toBe(0);
    expect(yardimci(['kur', join(testDizini, 'telefon.pub')], 'hayir\n').status).not.toBe(0);
    const istek = yeniIstek();
    expect(calistir(istek).durum).toBe('tamam');
    basariliCagri(['iptal'], '', kuruluIkili);
    expect(existsSync(join(durum, 'anahtar.pub'))).toBe(false);
    expect(durumOku()).toEqual({ kurulu: false, iptal: true, makineId });
    expect(calistir(yeniIstek())).toEqual({ durum: 'red', kod: 'iptal' });
    basariliCagri(['kur', join(testDizini, 'telefon.pub')], 'evet\n', kuruluIkili);
    expect(statSync(kuruluIkili).ino).toBe(ikiliInodu);
    expect(calistir(istek)).toEqual({ durum: 'red', kod: 'tekrar' });
    basariliCagri(['kaldir'], '', kuruluIkili);
    expect([sudoers, kuruluIkili, ...['anahtar.pub', 'makine', 'nonce', 'gunluk'].map((dosya) => join(durum, dosya))]
      .some(existsSync)).toBe(false);
    expect(statSync(kilit).ino).toBe(kilitInodu);
    expect(durumOku()).toEqual({ kurulu: false, iptal: false });
    expect(calistir(yeniIstek())).toEqual({ durum: 'red', kod: 'anahtar_yok' });
  });
});
