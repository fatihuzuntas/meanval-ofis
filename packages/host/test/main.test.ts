import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ElSikismaYanitiSemasi, YanitSemasi } from '@ofis/contracts';
import { tokenOku } from '../src/ipc/token.js';
import { gelistirmeArgumani, hostBaslat, veriDiziniArgumani } from '../src/main.js';
import { BaskaHostCanliHatasi, CIKIS_BASKA_HOST, surecKilidiAl } from '../src/tekOrnek.js';
import { yollariBelirle } from '../src/yollar.js';
import { idIle, Istemci } from './yardimci/istemci.js';

let dizin: string;
beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'om-'));
});
afterEach(async () => {
  await rm(dizin, { recursive: true, force: true });
});

async function durumSor(soket: string, token: string): Promise<unknown> {
  const i = await Istemci.ac(soket);
  try {
    i.gonder({ protocolVersion: 1, token, rol: 'ui' });
    i.gonder({ v: 1, id: 'd', method: 'ofis.durum', params: {} });
    return await i.bul(idIle('d'));
  } finally {
    i.soket.destroy();
  }
}

describe('host girişi (main)', () => {
  it('--veri-dizini argümanı: yoksa undefined, bozuksa null', () => {
    expect(veriDiziniArgumani([])).toBeUndefined();
    expect(veriDiziniArgumani(['--veri-dizini'])).toBeNull();
    expect(veriDiziniArgumani(['--veri-dizini', '--baska'])).toBeNull();
    expect(veriDiziniArgumani(['--veri-dizini', '/a/b'])).toBe('/a/b');
    expect(veriDiziniArgumani(['--veri-dizini=/c'])).toBe('/c');
  });

  it('ikinci host 75 ile reddedilir, ilkinin token’ı ezilmez; ofis.durum çalışır; kapanış temizler', async () => {
    const veri = join(dizin, 'v');
    const host = await hostBaslat({ veri, hostVersion: '1.2.3' });
    const y = host.yollar;
    const token = await tokenOku(veri);
    await expect(hostBaslat({ veri, kilitButcesiMs: 100 })).rejects.toMatchObject({ cikisKodu: CIKIS_BASKA_HOST });
    await expect(hostBaslat({ veri, kilitButcesiMs: 100 })).rejects.toBeInstanceOf(BaskaHostCanliHatasi);
    expect(await tokenOku(veri)).toBe(token);
    expect((await stat(veri)).mode & 0o777).toBe(0o700);
    expect((await stat(y.ofisDb)).mode & 0o777).toBe(0o600);

    expect(YanitSemasi.parse(await durumSor(y.hostSock, token))).toEqual({
      id: 'd',
      ok: true,
      result: { hostVersion: '1.2.3', protocolVersion: 1, lastEventId: 0, kayitModu: false },
      modRev: 0,
    });

    await host.kapat();
    for (const yol of [y.hostSock, y.hostPid, y.hostToken]) {
      await expect(stat(yol)).rejects.toMatchObject({ code: 'ENOENT' });
    }
    // Kilit dosyası kalır ama tutulmaz.
    surecKilidiAl(y.hostLock).birak();
    const yeni = await hostBaslat({ veri });
    await yeni.kapat();
  });

  it('gerçek host: kanca token’ı yalnız kanca.onayIste’ye ulaşır; host.token ile kanca rolü alınamaz', async () => {
    const host = await hostBaslat({ veri: join(dizin, 'k') });
    try {
      const kanca = await Istemci.ac(host.yollar.hostSock);
      kanca.gonder({ protocolVersion: 1, token: host.sunucu.kancaTokenUret('kosu-1', 60_000), rol: 'kanca' });
      kanca.gonder({ v: 1, id: 'o', method: 'kanca.onayIste', params: {} });
      kanca.gonder({ v: 1, id: 'd', method: 'ofis.durum', params: {} });
      // L1: gerçek git kapısı bağlı; boş parametre işleyiciye ulaşır ve şemadan döner.
      expect(await kanca.bul(idIle('o'))).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
      expect(await kanca.bul(idIle('d'))).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
      kanca.soket.destroy();
      const sahte = await Istemci.ac(host.yollar.hostSock);
      sahte.gonder({ protocolVersion: 1, token: await tokenOku(host.yollar.veri), rol: 'kanca' });
      await sahte.kapanmayiBekle();
      expect(sahte.satirlar).toEqual([]);
    } finally {
      await host.kapat();
    }
  });

  it('uzun veri dizininde host, istemcinin hesapladığı yedek sokete bağlanır', async () => {
    const veri = join(dizin, 'u'.repeat(120));
    const geciciDizin = join(dizin, 'g');
    await mkdir(geciciDizin);
    const host = await hostBaslat({ veri, geciciDizin });
    const istemciYolu = yollariBelirle({ veri, geciciDizin }).hostSock;
    expect(host.yollar.hostSock).toBe(istemciYolu);
    expect(istemciYolu.startsWith(join(geciciDizin, 'meanval-ofis-'))).toBe(true);
    expect((await stat(join(geciciDizin, `meanval-ofis-${process.getuid?.() ?? 0}`))).mode & 0o777).toBe(0o700);
    expect(await durumSor(istemciYolu, await tokenOku(veri))).toMatchObject({ id: 'd', ok: true });
    await host.kapat();
    await expect(stat(istemciYolu)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('soket göründüğü anda diskteki token geçerlidir (token, kabulden önce ayarlanır ve yazılır)', async () => {
    const veri = join(dizin, 'yaris');
    await mkdir(veri, { mode: 0o700 });
    // Önceki host'tan kalmış eski token.
    await writeFile(join(veri, 'host.token'), `${'0'.repeat(64)}\n`, { mode: 0o600 });
    const soket = yollariBelirle({ veri }).hostSock;
    const baslatma = hostBaslat({ veri });
    while (!existsSync(soket)) await new Promise<void>((coz) => setImmediate(coz));
    const token = await tokenOku(veri);
    const i = await Istemci.ac(soket);
    i.gonder({ protocolVersion: 1, token, rol: 'ui' });
    const [ilk] = await i.bekle(1);
    i.soket.destroy();
    expect(ElSikismaYanitiSemasi.parse(ilk)).toMatchObject({ ok: true });
    await (await baslatma).kapat();
  });

  it('sembolik bağlı ofis.db reddedilir; bağın hedefi değişmez, kilit bırakılır', async () => {
    const veri = join(dizin, 'sb');
    await mkdir(veri, { mode: 0o700 });
    const hedef = join(dizin, 'hedef.db');
    await writeFile(hedef, 'baska dosya');
    await chmod(hedef, 0o644);
    await symlink(hedef, join(veri, 'ofis.db'));
    await expect(hostBaslat({ veri })).rejects.toThrow(/sembolik/);
    expect((await stat(hedef)).mode & 0o777).toBe(0o644);
    expect(await readFile(hedef, 'utf8')).toBe('baska dosya');
    surecKilidiAl(join(veri, 'host.kilit')).birak();
  });

  it('--gelistirme argümanı geliştirme ad alanını seçer', () => {
    expect(gelistirmeArgumani([])).toBe(false);
    expect(gelistirmeArgumani(['--veri-dizini', '/v', '--gelistirme'])).toBe(true);
  });

  // K1: kayıt modu kaldırıldı; RPC yok ve kayıtta açık olsa da yeniden başlayan host kapalı gelir.
  it('kayitModu.ayarla bilinmeyen metot; kayıtta açık mod olsa da yeniden başlayan host kapalı ve ileri revizyonla gelir', async () => {
    const veri = join(dizin, 'km');
    const ilk = await hostBaslat({ veri, takmaAdlar: () => ({}) });
    const i = await Istemci.ac(ilk.yollar.hostSock);
    i.gonder({ protocolVersion: 1, token: await tokenOku(veri), rol: 'ui' });
    i.gonder({ v: 1, id: 'm', method: 'kayitModu.ayarla', params: { acik: true } });
    expect(await i.bul(idIle('m'))).toMatchObject({ id: 'm', ok: false, hata: { kod: 'bilinmeyen_metod' } });
    // Eski sürümden kalan açık kayıt: doğrudan sınıf üzerinden kalıcılaştırılır.
    expect(ilk.sunucu.kayitModu.ayarla(true)).toEqual({ acik: true, rev: 1 });
    i.soket.destroy();
    await ilk.kapat();

    const ikinci = await hostBaslat({ veri });
    try {
      expect(ikinci.sunucu.kayitModu.anlik()).toEqual({ acik: false, rev: 2 });
      const durum = YanitSemasi.parse(await durumSor(ikinci.yollar.hostSock, await tokenOku(veri)));
      expect(durum).toMatchObject({ ok: true, result: { kayitModu: false }, modRev: 2 });
    } finally {
      await ikinci.kapat();
    }
  });
});
