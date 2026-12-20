// El sıkışma güvenlik testi: soket, üst dizin ve token doğrulanmadan token sokete gönderilmez.
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { elSikis } from '../src/main/elSikisma.js';

let dizin: string;
const sunucular: Server[] = [];

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'es-'));
});

afterEach(async () => {
  for (const s of sunucular.splice(0)) await new Promise<void>((coz) => s.close(() => coz()));
  await rm(dizin, { recursive: true, force: true });
});

async function dinleyiciKur(soketYolu: string, soketModu: number): Promise<{ gelenVeri: string[]; baglantiSayisi: () => number }> {
  const gelenVeri: string[] = [];
  let baglanti = 0;
  const sunucu = createServer((soket) => {
    baglanti++;
    soket.on('data', (parca) => {
      gelenVeri.push(parca.toString('utf8'));
      soket.write(`${JSON.stringify({ ok: true, protocolVersion: 1, hostVersion: '1.0.0' })}\n`);
    });
    soket.on('error', () => undefined);
  });
  await new Promise<void>((coz) => sunucu.listen(soketYolu, coz));
  await chmod(soketYolu, soketModu);
  sunucular.push(sunucu);
  return { gelenVeri, baglantiSayisi: () => baglanti };
}

describe('elSikis — soket, dizin ve token doğrulaması', () => {
  const gecerliToken = 'a1'.repeat(32);

  it('0700 dizin, 0600 soket ve 0600 token ile el sıkışır', async () => {
    const soketDizini = join(dizin, 'ozel');
    await mkdir(soketDizini, { mode: 0o700 });
    const soketYolu = join(soketDizini, 'host.sock');
    const tokenYolu = join(soketDizini, 'host.token');
    await writeFile(tokenYolu, `${gecerliToken}\n`, { mode: 0o600 });
    const dinleyici = await dinleyiciKur(soketYolu, 0o600);

    const sonuc = await elSikis(soketYolu, tokenYolu, 2000);
    expect(sonuc.tur).toBe('bagli');
    if (sonuc.tur === 'bagli') sonuc.soket.destroy();
    expect(dinleyici.baglantiSayisi()).toBe(1);
    expect(dinleyici.gelenVeri.join('')).toContain(gecerliToken);
  });

  it('üst dizin 0755 ise bağlanmaz ve token göndermez', async () => {
    const acikDizin = join(dizin, 'acik');
    await mkdir(acikDizin, { mode: 0o755 });
    await chmod(acikDizin, 0o755);
    const soketYolu = join(acikDizin, 'host.sock');
    const tokenYolu = join(dizin, 'host.token');
    await writeFile(tokenYolu, `${gecerliToken}\n`, { mode: 0o600 });
    const dinleyici = await dinleyiciKur(soketYolu, 0o600);

    const sonuc = await elSikis(soketYolu, tokenYolu, 2000);
    expect(sonuc).toEqual({ tur: 'reddedildi', neden: 'guvensiz_soket_dizini' });
    expect(dinleyici.baglantiSayisi()).toBe(0);
    expect(dinleyici.gelenVeri).toEqual([]);
  });

  it('soket izinleri 0666 ise bağlanmaz ve token göndermez', async () => {
    const soketDizini = join(dizin, 'ozel2');
    await mkdir(soketDizini, { mode: 0o700 });
    const soketYolu = join(soketDizini, 'host.sock');
    const tokenYolu = join(soketDizini, 'host.token');
    await writeFile(tokenYolu, `${gecerliToken}\n`, { mode: 0o600 });
    const dinleyici = await dinleyiciKur(soketYolu, 0o666);

    const sonuc = await elSikis(soketYolu, tokenYolu, 2000);
    expect(sonuc).toEqual({ tur: 'reddedildi', neden: 'guvensiz_soket' });
    expect(dinleyici.baglantiSayisi()).toBe(0);
    expect(dinleyici.gelenVeri).toEqual([]);
  });

  it('sembolik bağ soketi ve sembolik bağ dizinini token göndermeden reddeder', async () => {
    const gercekDizin = join(dizin, 'gercek');
    await mkdir(gercekDizin, { mode: 0o700 });
    const gercekSoket = join(gercekDizin, 'host.sock');
    const tokenYolu = join(gercekDizin, 'host.token');
    await writeFile(tokenYolu, `${gecerliToken}\n`, { mode: 0o600 });
    const dinleyici = await dinleyiciKur(gercekSoket, 0o600);

    const bagSoket = join(gercekDizin, 'sahte.sock');
    await symlink(gercekSoket, bagSoket);
    expect(await elSikis(bagSoket, tokenYolu, 2000)).toEqual({ tur: 'reddedildi', neden: 'guvensiz_soket' });

    const bagDizin = join(dizin, 'bag-dizin');
    await symlink(gercekDizin, bagDizin);
    expect(await elSikis(join(bagDizin, 'host.sock'), tokenYolu, 2000)).toEqual({
      tur: 'reddedildi',
      neden: 'guvensiz_soket_dizini',
    });

    expect(dinleyici.baglantiSayisi()).toBe(0);
    expect(dinleyici.gelenVeri).toEqual([]);
  });

  it('farklı kullanıcıya (UID uyuşmazlığı) ait dizin/soket reddedilir ve token sızmaz', async () => {
    const soketDizini = join(dizin, 'sahip');
    await mkdir(soketDizini, { mode: 0o700 });
    const soketYolu = join(soketDizini, 'host.sock');
    const tokenYolu = join(soketDizini, 'host.token');
    await writeFile(tokenYolu, `${gecerliToken}\n`, { mode: 0o600 });
    const dinleyici = await dinleyiciKur(soketYolu, 0o600);

    const baskaUid = (process.getuid?.() ?? 501) + 1;
    const sonuc = await elSikis(soketYolu, tokenYolu, 2000, { beklenenUid: baskaUid });
    expect(sonuc.tur).toBe('reddedildi');
    expect(dinleyici.baglantiSayisi()).toBe(0);
    expect(dinleyici.gelenVeri).toEqual([]);
  });

  it('0644 token dosyası veya sembolik bağ token reddedilir', async () => {
    const soketDizini = join(dizin, 'tok');
    await mkdir(soketDizini, { mode: 0o700 });
    const soketYolu = join(soketDizini, 'host.sock');
    const tokenYolu = join(soketDizini, 'host.token');
    await writeFile(tokenYolu, `${gecerliToken}\n`, { mode: 0o644 });
    await chmod(tokenYolu, 0o644);
    const dinleyici = await dinleyiciKur(soketYolu, 0o600);

    expect(await elSikis(soketYolu, tokenYolu, 2000)).toEqual({ tur: 'reddedildi', neden: 'guvensiz_token' });
    await chmod(tokenYolu, 0o600);
    const bagToken = join(soketDizini, 'bag.token');
    await symlink(tokenYolu, bagToken);
    expect(await elSikis(soketYolu, bagToken, 2000)).toEqual({ tur: 'reddedildi', neden: 'guvensiz_token' });
    expect(dinleyici.baglantiSayisi()).toBe(0);
  });
});
