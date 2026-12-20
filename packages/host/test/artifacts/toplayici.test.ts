import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { ArtifactToplayici, mimeKokla, type ToplamaGirdisi } from '../../src/artifacts/index.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { kosuEkle, testDb } from '../yetenek/yardimci.js';

function png(w: number, h: number, ek = 16): Buffer {
  const b = Buffer.alloc(33 + ek);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b.fill(7, 33);
  return b;
}
function jpeg(w: number, h: number): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46]),
    Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x01, 0x01, 0x11, 0x00]),
    Buffer.alloc(20, 1),
  ]);
}
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

let kok: string;
let uretim: string; // sağlayıcı çıktı kökü (örn. generated_images)
let ciktilar: string;
let db: Db;
let t: ArtifactToplayici;
let sayac = 0;

beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'ofis-art-'));
  uretim = join(kok, 'uretim');
  ciktilar = join(kok, 'ciktilar');
  await mkdir(uretim);
  db = testDb();
  kosuEkle(db);
  sayac = 0;
  t = new ArtifactToplayici({ db, ciktilarDizini: ciktilar, id: () => `art${++sayac}`, saat: () => 5000 });
});
afterEach(async () => {
  db.kapat();
  await rm(kok, { recursive: true, force: true });
});

const girdi = (ek: Partial<ToplamaGirdisi> = {}): ToplamaGirdisi => ({
  runId: 'run1', taskId: 'task1', provider: 'codex', requestedModel: 'gpt-x', izinliKokler: [uretim], tara: true, ...ek,
});

describe('MIME koklama (uzantıya değil içeriğe bakar)', () => {
  it('PNG/JPEG/GIF/WebP/PDF/SVG/OOXML tanır; boyutları okur; bilinmeyeni reddeder', () => {
    expect(mimeKokla(png(256, 128))).toMatchObject({ mime: 'image/png', kind: 'image', uzanti: 'png', width: 256, height: 128 });
    expect(mimeKokla(jpeg(640, 480))).toMatchObject({ mime: 'image/jpeg', uzanti: 'jpg', width: 640, height: 480 });
    const gif = Buffer.alloc(16);
    gif.write('GIF89a', 0, 'ascii');
    gif.writeUInt16LE(30, 6);
    gif.writeUInt16LE(20, 8);
    expect(mimeKokla(gif)).toMatchObject({ mime: 'image/gif', width: 30, height: 20 });
    const webp = Buffer.alloc(40);
    webp.write('RIFF', 0, 'ascii');
    webp.write('WEBP', 8, 'ascii');
    webp.write('VP8X', 12, 'ascii');
    webp.writeUIntLE(99, 24, 3);
    webp.writeUIntLE(49, 27, 3);
    expect(mimeKokla(webp)).toMatchObject({ mime: 'image/webp', width: 100, height: 50 });
    expect(mimeKokla(Buffer.from('%PDF-1.7\n'))).toMatchObject({ mime: 'application/pdf', kind: 'document' });
    expect(mimeKokla(Buffer.from('  <?xml version="1.0"?><svg xmlns="x"/>'))).toMatchObject({ mime: 'image/svg+xml', kind: 'svg' });
    expect(mimeKokla(Buffer.from('merhaba dunya'))).toBeNull();
    expect(mimeKokla(Buffer.from('<html><svg/></html>'))).toBeNull();
    const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from('[Content_Types].xml word/document.xml')]);
    expect(mimeKokla(docx)).toMatchObject({ kind: 'document', uzanti: 'docx' });
  });
});

describe('M3 kabul 16: resim dosyası MIME/hash/boyutla toplanır', () => {
  it('çıktı dizinini tarar: hash, MIME, boyut, genişlik/yükseklik, sağlayıcı ve istenen model kaydı', async () => {
    const veri = png(256, 256, 100);
    await writeFile(join(uretim, 'daire.png'), veri);
    await mkdir(join(uretim, 'alt'));
    await writeFile(join(uretim, 'alt', 'foto.dat'), jpeg(10, 20)); // uzantı yanıltıcı
    const s = await t.topla(girdi({ projectId: 'ekin' }));
    expect(s.hatalar).toEqual([]);
    expect(s.toplanan).toHaveLength(2);
    const a = s.toplanan.find((x) => x.mime === 'image/png');
    expect(a).toMatchObject({
      id: expect.stringMatching(/^art/), runId: 'run1', projectId: 'ekin', kind: 'image', size: veri.length,
      hash: sha(veri), width: 256, height: 256, producerProvider: 'codex', requestedModel: 'gpt-x',
      effectiveModel: null, createdAt: 5000,
    });
    // Uzantı MIME'tan; kaynak adı değil.
    const jpg = s.toplanan.find((x) => x.mime === 'image/jpeg');
    expect(jpg?.localPath.endsWith('.jpg')).toBe(true);
    expect(jpg).toMatchObject({ width: 10, height: 20 });
    // Kopya host çıktı dizininde, aynı baytlar, 0600.
    expect(a?.localPath).toBe(join(await realp(ciktilar), 'task1', 'assets', `${a?.id}.png`));
    expect(sha(await readFile(a?.localPath ?? ''))).toBe(sha(veri));
    expect((await stat(a?.localPath ?? '')).mode & 0o777).toBe(0o600);
    // Satır DB'de.
    expect(t.depo.liste('run1')).toHaveLength(2);
    expect(t.depo.getir('art1' === a?.id ? 'art1' : (a?.id ?? ''))?.hash).toBe(sha(veri));
  });

  it('adaptör dosya olayından gelen aday yol kabul edilir; kaynak dosya değişmez ve silinmez', async () => {
    const yol = join(uretim, 'x.png');
    await writeFile(yol, png(8, 8));
    const once = await readFile(yol);
    const s = await t.topla(girdi({ tara: false, adaylar: [yol] }));
    expect(s.toplanan).toHaveLength(1);
    expect(await readFile(yol)).toEqual(once);
    expect(s.toplanan[0]?.sourcePath).toBe(await realp(yol));
  });

  it('aynı koşuda aynı içerik iki kez toplanmaz (idempotent)', async () => {
    await writeFile(join(uretim, 'a.png'), png(8, 8));
    await writeFile(join(uretim, 'kopya.png'), png(8, 8));
    const s1 = await t.topla(girdi());
    expect(s1.toplanan).toHaveLength(1);
    expect(s1.tekrar).toBe(1);
    const s2 = await t.topla(girdi());
    expect(s2.toplanan).toHaveLength(0);
    expect(t.depo.liste('run1')).toHaveLength(1);
    expect(await readdir(join(await realp(ciktilar), 'task1', 'assets'))).toHaveLength(1);
  });
});

describe('güvenlik: yalnız koşunun çıktısı', () => {
  it('0 bayt, bozuk/tanınmayan, çok büyük dosya hata kartı olur; başarı sayılmaz', async () => {
    await writeFile(join(uretim, 'bos.png'), '');
    await writeFile(join(uretim, 'metin.png'), 'bu bir resim degil');
    await writeFile(join(uretim, 'buyuk.png'), png(8, 8, 5000));
    const t2 = new ArtifactToplayici({ db, ciktilarDizini: ciktilar, enCokBayt: 1000 });
    const s = await t2.topla(girdi());
    expect(s.toplanan).toEqual([]);
    expect(s.hatalar.map((h) => `${h.ad}:${h.kod}`).sort()).toEqual(['bos.png:bos', 'buyuk.png:cok_buyuk', 'metin.png:mime_taninmadi']);
    expect(t.depo.liste()).toEqual([]);
  });

  it('izinli kök dışındaki aday, ../ kaçışı ve göreli yol reddedilir', async () => {
    const dis = join(kok, 'dis.png');
    await writeFile(dis, png(8, 8));
    const s = await t.topla(girdi({ tara: false, adaylar: [dis, `${uretim}/../dis.png`, 'goreli.png', join(uretim, 'yok.png')] }));
    expect(s.toplanan).toEqual([]);
    expect(s.hatalar.map((h) => h.kod).sort()).toEqual(['kok_disi', 'kok_disi', 'yok', 'yol_mutlak_degil']);
  });

  it('symlink ile kök dışına kaçış: aday reddedilir, tarama symlink izlemez', async () => {
    const dis = join(kok, 'gizli.png');
    await writeFile(dis, png(9, 9));
    await symlink(dis, join(uretim, 'baglanti.png'));
    await symlink(kok, join(uretim, 'dizin-baglanti'));
    const taramaS = await t.topla(girdi());
    expect(taramaS.toplanan).toEqual([]);
    const adayS = await t.topla(girdi({ tara: false, adaylar: [join(uretim, 'baglanti.png')] }));
    expect(adayS.toplanan).toEqual([]);
    expect(adayS.hatalar[0]?.kod).toBe('kok_disi');
  });

  it('host çıktı dizini kök olarak verilirse yok sayılır (kendi kopyasını yeniden toplamaz)', async () => {
    await mkdir(join(ciktilar, 'task9', 'assets'), { recursive: true });
    await writeFile(join(ciktilar, 'task9', 'assets', 'a.png'), png(8, 8));
    const s = await t.topla(girdi({ izinliKokler: [ciktilar] }));
    expect(s.toplanan).toEqual([]);
  });

  it('koşu penceresi dışında değişen dosya koşunun çıktısı sayılmaz', async () => {
    const eski = join(uretim, 'eski.png');
    const yeni = join(uretim, 'yeni.png');
    await writeFile(eski, png(8, 8, 1));
    await writeFile(yeni, png(9, 9, 2));
    await utimes(eski, new Date(1_000_000), new Date(1_000_000));
    await utimes(yeni, new Date(5_000_000), new Date(5_000_000));
    const s = await t.topla(girdi({ pencere: { baslangicMs: 4_000_000, bitisMs: 6_000_000 } }));
    expect(s.toplanan.map((x) => x.width)).toEqual([9]);
    expect(s.hatalar).toEqual([{ kod: 'pencere_disi', ad: 'eski.png' }]);
  });

  it('geçersiz taskId (yol gezintisi) ve kayıtsız koşu fırlatır', async () => {
    await expect(t.topla(girdi({ taskId: '../kacis' }))).rejects.toThrow(/taskId/);
    await expect(t.topla(girdi({ runId: 'yok' }))).rejects.toThrow(/Koşu/);
    expect(await readdir(kok)).not.toContain('kacis');
  });

  it('hata mesajı ve olay tam yol sızdırmaz; sağlayıcı kök dizinine yazılmaz', async () => {
    await writeFile(join(uretim, 'x.png'), png(8, 8));
    const once = await readdir(uretim);
    const yaz = vi.fn();
    const t2 = new ArtifactToplayici({ db, ciktilarDizini: ciktilar, yayinci: { yaz } });
    await t2.topla(girdi());
    expect(await readdir(uretim)).toEqual(once);
    expect(JSON.stringify(yaz.mock.calls)).not.toContain(kok);
  });
});

describe('dış eylem otomatik oluşmaz', () => {
  it('toplama onay, öneri, outbox ve olay-dışı hiçbir iş kaydı yaratmaz', async () => {
    await writeFile(join(uretim, 'a.png'), png(8, 8));
    const sayilar = (): number[] =>
      ['approval', 'proposal', 'notification_outbox', 'task', 'step'].map(
        (tablo) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${tablo}`)?.n ?? -1,
      );
    const once = sayilar();
    const s = await t.topla(girdi());
    expect(s.toplanan).toHaveLength(1);
    expect(sayilar()).toEqual(once);
  });

  it('artifact.created olayı gerçek OlayYazici tarafından kabul edilir ve yol içermez', async () => {
    const yazici = new OlayYazici(db, { araMs: 5 });
    const t2 = new ArtifactToplayici({ db, ciktilarDizini: ciktilar, yayinci: yazici });
    await writeFile(join(uretim, 'a.png'), png(8, 8));
    await t2.topla(girdi());
    yazici.kapat();
    const satir = db.get<{ payload: string }>("SELECT payload FROM event WHERE type = 'artifact.created'");
    expect(satir).toBeDefined();
    expect(satir?.payload).not.toContain(kok);
    expect(JSON.parse(satir?.payload ?? '{}')).toMatchObject({ type: 'artifact.created', kind: 'image', mime: 'image/png' });
  });
});

async function realp(yol: string): Promise<string> {
  const { realpath } = await import('node:fs/promises');
  return realpath(yol).catch(() => yol);
}
