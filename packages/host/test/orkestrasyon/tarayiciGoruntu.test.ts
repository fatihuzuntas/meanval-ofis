import { mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TARAYICI_GORUNTU_BAYT } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GorevDeposu } from '../../src/orkestrasyon/depo.js';
import { tarayiciGoruntuDeposuKur } from '../../src/orkestrasyon/tarayiciGoruntu.js';
import { geciciDizin, testDb } from './yardimci.js';

const PNG = { mime: 'image/png', b64: 'iVBORw0KGgo=' };
const JPEG = { mime: 'image/jpeg', b64: '/9j/4AAQ' };
const WEBP = { mime: 'image/webp', b64: 'UklGRg==' };
const BOS = { goruntu: null };

let dizin: string;
let kosular: string;
let kayitModuAcik: boolean;
let db: ReturnType<typeof testDb>;
let gorevler: GorevDeposu;
let depo: ReturnType<typeof tarayiciGoruntuDeposuKur>;

function kosuEkle(id: string, deneme = 1, adimId = 'adim'): void {
  gorevler.kosuEkle({
    id, adimId, deneme, saglayici: 'claude', hesapId: 'hesap', model: 'sonnet', cwd: dizin,
    configHash: 'profil', yetenekProfili: '{}', kurumId: null, oturumId: null,
  });
}

beforeEach(async () => {
  dizin = await geciciDizin();
  kosular = join(dizin, 'kosular');
  kayitModuAcik = false;
  db = testDb();
  gorevler = new GorevDeposu(db);
  gorevler.gorevEkle('gorev', 'İş', 'calisan', 0);
  gorevler.adimEkle('adim', 'gorev', 'calisan', null, 'İş');
  kosuEkle('kosu-1');
  depo = tarayiciGoruntuDeposuKur({ db, kosularDizini: kosular, kayitModuAcik: () => kayitModuAcik });
});

afterEach(async () => {
  vi.useRealTimers();
  if (db.acik) db.kapat();
  await rm(dizin, { recursive: true, force: true });
});

describe('tarayıcı görüntüsü deposu', () => {
  it('görüntüyü 0600 ile yazar, dosyanın mtime değeriyle döndürür', async () => {
    depo.yaz('kosu-1', PNG);
    const bilgi = await stat(join(kosular, 'kosu-1', 'tarayici-son.png'));
    expect(bilgi.mode & 0o777).toBe(0o600);
    expect(await depo.oku('gorev')).toEqual({ goruntu: { runId: 'kosu-1', ...PNG, ts: bilgi.mtimeMs } });
  });

  it('en son görüntülü koşuyu bulur ve görüntüsüz yeni koşuyu atlar', async () => {
    kosuEkle('kosu-2', 2);
    gorevler.adimEkle('adim-2', 'gorev', 'calisan', null, 'İş', 1);
    kosuEkle('kosu-3', 1, 'adim-2');
    depo.yaz('kosu-2', JPEG);
    depo.yaz('kosu-1', PNG);
    expect(await depo.oku('gorev')).toMatchObject({ goruntu: { runId: 'kosu-2', ...JPEG } });
  });

  it('kayıt modunda yeni görüntüyü yazmaz ve eski görüntüyü göstermez', async () => {
    depo.yaz('kosu-1', PNG);
    kosuEkle('kosu-2', 2);
    kayitModuAcik = true;
    depo.yaz('kosu-2', JPEG);
    expect(await depo.oku('gorev')).toEqual(BOS);
    expect(await readdir(kosular)).toEqual(['kosu-1']);
  });

  it.each(['ozel', 'finans'])('%s görevde görüntüyü yazmaz ve göstermez', async hassasiyet => {
    depo.yaz('kosu-1', PNG);
    db.run('UPDATE task SET sensitivity = ? WHERE id = ?', hassasiyet, 'gorev');
    kosuEkle('kosu-2', 2);
    depo.yaz('kosu-2', JPEG);
    expect(await depo.oku('gorev')).toEqual(BOS);
    expect(await readdir(kosular)).toEqual(['kosu-1']);
  });

  it('boş, bozuk, büyük veya izinsiz MIME görüntüsünü atar', async () => {
    depo.yaz('kosu-1', { ...PNG, b64: '' });
    depo.yaz('kosu-1', { ...PNG, b64: 'AA!===' });
    depo.yaz('kosu-1', { ...PNG, b64: Buffer.alloc(TARAYICI_GORUNTU_BAYT + 1).toString('base64') });
    depo.yaz('kosu-1', { ...PNG, mime: 'image/svg+xml' });
    await expect(stat(kosular)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await depo.oku('gorev')).toEqual(BOS);

    const b64 = Buffer.alloc(TARAYICI_GORUNTU_BAYT).toString('base64');
    depo.yaz('kosu-1', { ...PNG, b64 });
    expect((await depo.oku('gorev')).goruntu?.b64 === b64).toBe(true);
  });

  it('okurken boyutu aşan son dosyayı göstermez', async () => {
    kosuEkle('kosu-2', 2);
    depo.yaz('kosu-1', PNG);
    depo.yaz('kosu-2', PNG);
    await writeFile(join(kosular, 'kosu-2', 'tarayici-son.png'), Buffer.alloc(TARAYICI_GORUNTU_BAYT + 1));
    expect(await depo.oku('gorev')).toEqual(BOS);
  });

  it('aynı saniyedeki son görüntüyü sırası gelince yazar ve eski uzantıyı siler', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const kosuDizini = join(kosular, 'kosu-1');
    depo.yaz('kosu-1', PNG);
    depo.yaz('kosu-1', JPEG);
    depo.yaz('kosu-1', WEBP);
    await vi.advanceTimersByTimeAsync(999);
    expect(await readdir(kosuDizini)).toEqual(['tarayici-son.png']);
    await vi.advanceTimersByTimeAsync(1);
    expect(await readdir(kosuDizini)).toEqual(['tarayici-son.webp']);
    expect(await depo.oku('gorev')).toMatchObject({ goruntu: WEBP });
  });

  it('bekleyen yazımdan önce kayıt modu açılırsa görüntüyü diske yazmaz', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    depo.yaz('kosu-1', PNG);
    depo.yaz('kosu-1', WEBP);
    kayitModuAcik = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await readdir(join(kosular, 'kosu-1'))).toEqual(['tarayici-son.png']);
  });

  it('görüntü yolundaki sembolik bağ hedefini okumaz veya değiştirmez', async () => {
    const hedef = join(dizin, 'hedef');
    const kosuDizini = join(kosular, 'kosu-1');
    await writeFile(hedef, 'korunan');
    await mkdir(kosuDizini, { recursive: true });
    await symlink(hedef, join(kosuDizini, 'tarayici-son.png'));
    expect(await depo.oku('gorev')).toEqual(BOS);
    depo.yaz('kosu-1', PNG);
    expect(await readFile(hedef, 'utf8')).toBe('korunan');
    expect(await depo.oku('gorev')).toMatchObject({ goruntu: PNG });
  });

  it('sembolik bağ koşu dizinini ve geçersiz koşu kimliğini atlar', async () => {
    const disarida = join(dizin, 'disarida');
    await mkdir(disarida);
    await mkdir(kosular);
    await symlink(disarida, join(kosular, 'kosu-1'));
    kosuEkle('../disarida', 2);
    depo.yaz('kosu-1', PNG);
    depo.yaz('../disarida', JPEG);
    expect(await readdir(disarida)).toEqual([]);
    expect(await depo.oku('gorev')).toEqual(BOS);
  });

  it('veritabanı kapalıyken yazmaz ve görüntü vermez', async () => {
    db.kapat();
    expect(() => depo.yaz('kosu-1', PNG)).not.toThrow();
    expect(await depo.oku('gorev')).toEqual(BOS);
    await expect(stat(kosular)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
