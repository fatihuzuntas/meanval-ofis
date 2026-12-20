import { chmod, mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dizinleriOlustur, ozelDizinHazirla, SOKET_YOLU_SINIRI, yollariBelirle } from '../src/yollar.js';

const dizinler: string[] = [];
afterEach(async () => {
  await Promise.all(dizinler.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
async function geciciKok(): Promise<string> {
  const kok = await mkdtemp(join(tmpdir(), 'yol-'));
  dizinler.push(kok);
  return kok;
}

describe('veri yolları (plan §10.1)', () => {
  it('üretim ve geliştirme adları planla aynı', () => {
    const uretim = yollariBelirle({ ev: '/ev', ortam: {} });
    const gelistirme = yollariBelirle({ ev: '/ev', ortam: {}, gelistirme: true });
    expect(uretim.veri).toBe('/ev/Library/Application Support/MeanvalOfis');
    expect(gelistirme.veri).toBe('/ev/Library/Application Support/MeanvalOfis-gelistirme');
    expect(uretim.ofisYaml).toBe('/ev/MeanvalOfis/ofis.yaml');
    expect(gelistirme.ofisYaml).toBe('/ev/MeanvalOfis-gelistirme/ofis.yaml');
    expect(uretim.hostSock).toBe(join(uretim.veri, 'host.sock'));
    expect(uretim.hostLock).toBe(join(uretim.veri, 'host.kilit'));
    expect(uretim.gelistirme).toBe(false);
    expect(gelistirme.gelistirme).toBe(true);
    expect(uretim.kisiselDb).toBe(join(uretim.veri, 'kisisel.db'));
  });

  it('OFIS_VERI_DIZINI ve OFIS_YAML geçersiz kılar; açık veri seçeneği ortamdan önce gelir', () => {
    const ortam = { OFIS_VERI_DIZINI: '/v', OFIS_YAML: '/y/ofis.yaml' };
    expect(yollariBelirle({ ev: '/ev', ortam })).toMatchObject({ veri: '/v', ofisYaml: '/y/ofis.yaml', ofisDb: '/v/ofis.db' });
    expect(yollariBelirle({ ev: '/ev', ortam, veri: '/acik' }).veri).toBe('/acik');
  });

  // Bulgu hostBaslatici.ts:98 / main.ts:115 — açık veri dizini verilse de geliştirme ad alanı korunur.
  it('--veri-dizini ile geliştirme: YAML yolu geliştirme ad alanından türer', () => {
    const y = yollariBelirle({ ev: '/ev', ortam: {}, veri: '/v', gelistirme: true });
    expect(y).toMatchObject({ veri: '/v', gelistirme: true, ofisYaml: '/ev/MeanvalOfis-gelistirme/ofis.yaml' });
  });

  it('soket yolu 104 bayta ulaşınca yedeğe düşer (en çok 103 bayt + NUL)', () => {
    const uzunluk = (n: number): string => `/${'a'.repeat(n - '/host.sock'.length - 1)}`;
    const sinirAlti = yollariBelirle({ veri: uzunluk(SOKET_YOLU_SINIRI - 1), uid: 7 });
    expect(Buffer.byteLength(sinirAlti.hostSock)).toBe(103);
    expect(sinirAlti.soketDizini).toBe(sinirAlti.veri);
    const tamSinir = yollariBelirle({ veri: uzunluk(SOKET_YOLU_SINIRI), uid: 7, geciciDizin: '/tmp' });
    expect(Buffer.byteLength(join(tamSinir.veri, 'host.sock'))).toBe(104);
    expect(tamSinir.soketDizini).toBe('/tmp/meanval-ofis-7');
    expect(Buffer.byteLength(tamSinir.hostSock)).toBeLessThan(SOKET_YOLU_SINIRI);
  });

  it('çok baytlı karakterler bayt olarak sayılır; farklı veri dizinleri yedek soketi paylaşmaz', () => {
    const a = yollariBelirle({ veri: `/${'ç'.repeat(60)}`, uid: 1, geciciDizin: '/tmp' });
    const b = yollariBelirle({ veri: `/${'ş'.repeat(60)}`, uid: 1, geciciDizin: '/tmp' });
    expect(a.soketDizini).toBe('/tmp/meanval-ofis-1');
    expect(a.hostSock).not.toBe(b.hostSock);
  });
});

describe('ozelDizinHazirla / dizinleriOlustur', () => {
  it('dizinleri 0700 kurar, gevşek var olanı 0700’e çeker', async () => {
    const kok = await geciciKok();
    const veri = join(kok, 'ç'.repeat(60));
    const yollar = yollariBelirle({ ev: '/ev', ortam: { OFIS_VERI_DIZINI: veri }, uid: 123, geciciDizin: kok });
    await mkdir(yollar.veri, { recursive: true });
    await chmod(yollar.veri, 0o755);
    await dizinleriOlustur(yollar);
    for (const dizin of [yollar.veri, yollar.soketDizini, yollar.loglar]) {
      expect((await stat(dizin)).mode & 0o777).toBe(0o700);
    }
  });

  it('öngörülebilir yedek dizin sembolik bağsa reddeder ve hedefin iznine dokunmaz', async () => {
    const kok = await geciciKok();
    const kurban = join(kok, 'kurban');
    await mkdir(kurban, { mode: 0o755 });
    await chmod(kurban, 0o755);
    await symlink(kurban, join(kok, 'meanval-ofis-123'));
    const yollar = yollariBelirle({ veri: join(kok, 'x'.repeat(110)), uid: 123, geciciDizin: kok });
    await expect(dizinleriOlustur(yollar)).rejects.toThrow(/sembolik|Dizin değil/);
    expect((await stat(kurban)).mode & 0o777).toBe(0o755);
  });

  it('dizin yerine dosya varsa reddeder', async () => {
    const kok = await geciciKok();
    await writeFile(join(kok, 'dosya'), 'x');
    await expect(ozelDizinHazirla(join(kok, 'dosya'))).rejects.toThrow();
  });
});
