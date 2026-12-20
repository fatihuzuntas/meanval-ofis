import { chmod, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runtimeKesfet, type Calistirici } from '../src/main/runtime.js';

const dizinler: string[] = [];
afterEach(async () => { await Promise.all(dizinler.splice(0).map((dizin) => rm(dizin, { recursive: true, force: true }))); });
async function dosyaYolu() {
  const dizin = await mkdtemp(join(tmpdir(), 'runtime-test-'));
  dizinler.push(dizin);
  return join(dizin, 'runtime.json');
}
function sahte(surum = '24.13.1', eksik: string[] = []): Calistirici {
  return async (dosya, args) => {
    if (args[1]?.includes('OFIS_PATH_BEGIN')) return 'karşılama\nOFIS_PATH_BEGIN\0/bin:/araclar\0OFIS_PATH_END\0';
    if (args[1]?.includes('command -v ')) {
      const ad = args[1].match(/command -v (\w+)/)?.[1] ?? ''; 
      if (eksik.includes(ad)) throw new Error('bulunamadı');
      return `karşılama\nOFIS_BIN_BEGIN\0/araclar/${ad}\0OFIS_BIN_END\0`;
    }
    return dosya.endsWith('/node') ? `v${surum}\n` : 'arac 1.2.3\n';
  };
}
describe('runtime keşfi', () => {
  it('ikili yollarını ve sürümlerini atomik ve özel dosyaya yazar, sırları yazmaz', async () => {
    const dosya = await dosyaYolu();
    const sonuc = await runtimeKesfet(dosya, sahte());
    expect(sonuc.ok).toBe(true);
    if (!sonuc.ok) throw new Error('runtime bekleniyordu');
    expect(Object.values(sonuc.runtime.binler)).toHaveLength(9);
    expect(Object.values(sonuc.runtime.binler).every(Boolean)).toBe(true);
    expect(sonuc.runtime.surumler.node).toBe('24.13.1');
    const icerik = await readFile(dosya, 'utf8');
    expect(icerik).not.toContain('TOKEN');
    expect(icerik).not.toContain('gizli-deger');
    expect((await stat(dosya)).mode & 0o777).toBe(0o600);
  });
  it('dizin izinlerini ozelDizinHazirla ile düzeltir, sembolik bağı ve dosya üst yolunu reddeder', async () => {
    const dosya = await dosyaYolu();
    await chmod(join(dosya, '..'), 0o755);
    await runtimeKesfet(dosya, sahte());
    expect((await stat(join(dosya, '..'))).mode & 0o777).toBe(0o700);
    const hedef = await dosyaYolu();
    const bag = join(dosya, '..', 'bag');
    await symlink(join(hedef, '..'), bag);
    await expect(runtimeKesfet(join(bag, 'runtime.json'), sahte())).rejects.toThrow();
    const duzDosya = join(dosya, '..', 'dosya');
    await writeFile(duzDosya, 'x');
    await expect(runtimeKesfet(join(duzDosya, 'runtime.json'), sahte())).rejects.toThrow();
  });
  it('sürüm sorgusuna HOME verir', async () => {
    const temel = sahte();
    let home: string | undefined;
    await runtimeKesfet(await dosyaYolu(), async (dosya, args, ortam) => {
      if (args[0] === '--version') home = ortam?.HOME;
      return temel(dosya, args, ortam);
    });
    expect(home).toBe(process.env.HOME);
  });
  it('çok satırlı PATH ve mutlak olmayan ikili yolunu reddeder', async () => {
    const temel = sahte();
    const sonuc = await runtimeKesfet(await dosyaYolu(), async (dosya, args, ortam) => {
      if (args[1]?.includes('OFIS_PATH_BEGIN')) return 'PATH=/sahte\nOFIS_PATH_BEGIN\0/satir\nPATH=/sahte\0OFIS_PATH_END\0';
      if (args[1]?.includes('command -v agy')) return 'OFIS_BIN_BEGIN\0goreli/yol\0OFIS_BIN_END\0';
      return temel(dosya, args, ortam);
    });
    expect(sonuc.ok && sonuc.runtime.path).toBe('');
    expect(sonuc.ok && sonuc.runtime.binler.agy).toBeNull();
  });
  it('eksik ikilileri null olarak kaydeder', async () => {
    const sonuc = await runtimeKesfet(await dosyaYolu(), sahte('24.0.0', ['agy', 'docker']));
    expect(sonuc.ok && sonuc.runtime.binler.agy).toBeNull();
    expect(sonuc.ok && sonuc.runtime.surumler.docker).toBeNull();
  });
  it('Node 22 sürümünü reddeder ve dosya yazmaz', async () => {
    const dosya = await dosyaYolu();
    expect(await runtimeKesfet(dosya, sahte('22.0.0'))).toEqual({ ok: false, neden: 'node_surumu' });
    await expect(stat(dosya)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('login kabuğundaki izinli geliştirici değişkenlerini runtime.json’a alır, sırları dışlar', async () => {
    const dosya = await dosyaYolu();
    const temel = sahte();
    const sonuc = await runtimeKesfet(dosya, async (yol, args, ortam) => {
      if (args[1]?.includes('OFIS_ENV_BEGIN')) {
        return [
          'OFIS_ENV_BEGIN',
          'NVM_DIR=/Users/k/.nvm',
          'PNPM_HOME=/Users/k/Library/pnpm',
          'JAVA_HOME=/Library/Java/Home',
          'HOMEBREW_PREFIX=/opt/homebrew',
          'SSH_AUTH_SOCK=/tmp/ssh.sock',
          'XDG_CONFIG_HOME=/Users/k/.config',
          'LC_CTYPE=UTF-8',
          'ANTHROPIC_API_KEY=sk-ant-gizli',
          'GITHUB_TOKEN=ghp_gizli',
          'OFIS_HOST_TOKEN=gizli',
          'TELEGRAM_BOT_TOKEN=gizli',
          'XDG_SECRET_TOKEN=gizli',
          'NODE_OPTIONS=--require x',
          'ELECTRON_RUN_AS_NODE=1',
          'GOPATH=/cok\nsatirli',
          'OFIS_ENV_END',
          '',
        ].join('\0');
      }
      return temel(yol, args, ortam);
    });
    expect(sonuc.ok).toBe(true);
    if (!sonuc.ok) throw new Error('runtime bekleniyordu');
    expect(sonuc.runtime.ortam).toEqual({
      NVM_DIR: '/Users/k/.nvm',
      PNPM_HOME: '/Users/k/Library/pnpm',
      JAVA_HOME: '/Library/Java/Home',
      HOMEBREW_PREFIX: '/opt/homebrew',
      SSH_AUTH_SOCK: '/tmp/ssh.sock',
      XDG_CONFIG_HOME: '/Users/k/.config',
      LC_CTYPE: 'UTF-8',
    });
    const icerik = await readFile(dosya, 'utf8');
    expect(icerik).not.toContain('sk-ant-gizli');
    expect(icerik).not.toContain('ghp_gizli');
    expect(icerik).not.toContain('OFIS_HOST_TOKEN');
    expect(icerik).not.toContain('NODE_OPTIONS');
  });
});
