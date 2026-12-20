import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { temizDepoyuSabitle, yerelCommit } from '../../src/git/yerelCommit.js';
import { betikYaz, commitAt, depoKur, git, kumKur, temelOrtam } from './yardimci.js';

vi.setConfig({ testTimeout: 60_000 });

const kum = kumKur('ofis-yerel-commit-');
const env = temelOrtam(kum);
beforeEach(() => {
  vi.stubEnv('GIT_CONFIG_GLOBAL', kum.globalConfig);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(kum.kok, { recursive: true, force: true }));

it('temiz başlangıçtan sonra yalnız koşu değişikliğini, rapor özeti ve commit kancasıyla kaydeder', async () => {
  const depo = realpathSync(depoKur(kum, 'temiz', env));
  commitAt(depo, 'README.md', 'İlk kayıt', env);
  const once = await temizDepoyuSabitle(depo);
  expect(once).not.toBeNull();
  writeFileSync(join(depo, 'yenilik.txt'), 'yerel deneme');
  expect(await yerelCommit(depo, once!, '## Sonuç\nGenerated with Codex\n- Yerel testi ekle', () => true, [join(depo, 'yenilik.txt')])).toBe(true);
  expect(git(depo, ['log', '-1', '--format=%s'], env).trim()).toBe('Yerel testi ekle');
  expect(git(depo, ['show', '--format=', '--name-only', 'HEAD'], env).trim()).toBe('yenilik.txt');
  expect(git(depo, ['status', '--porcelain'], env)).toBe('');
});

it('kirli başlangıcı ve sonradan hazırlanan kullanıcı değişikliğini korur', async () => {
  const depo = realpathSync(depoKur(kum, 'kirli', env));
  const head = commitAt(depo, 'README.md', 'İlk kayıt', env);
  const once = (await temizDepoyuSabitle(depo))!;
  writeFileSync(join(depo, 'yerel.txt'), 'yerel');
  expect(await temizDepoyuSabitle(depo)).toBeNull();
  git(depo, ['add', 'yerel.txt'], env);
  expect(await yerelCommit(depo, once, 'Özet', () => true, ['yerel.txt'])).toBe(false);
  expect(git(depo, ['rev-parse', 'HEAD'], env).trim()).toBe(head);
  expect(git(depo, ['diff', '--cached', '--name-only'], env).trim()).toBe('yerel.txt');
});

it('global commit-msg kancasının ret kararını uygular ve hazırladığı indeksi temizler', async () => {
  const depo = realpathSync(depoKur(kum, 'kanca-ret', env));
  const head = commitAt(depo, 'README.md', 'İlk kayıt', env);
  const once = (await temizDepoyuSabitle(depo))!;
  const guvenliKanca = join(kum.kok, 'ret');
  const config = join(kum.kok, 'ret.gitconfig');
  betikYaz(join(guvenliKanca, 'commit-msg'), 'exit 9');
  writeFileSync(config, `[core]\n\thooksPath = ${guvenliKanca}\n`);
  vi.stubEnv('GIT_CONFIG_GLOBAL', config);
  writeFileSync(join(depo, 'yerel.txt'), 'yerel');
  expect(await yerelCommit(depo, once, 'Özet', () => true, ['yerel.txt'])).toBe(false);
  expect(git(depo, ['rev-parse', 'HEAD'], env).trim()).toBe(head);
  expect(git(depo, ['status', '--porcelain'], env)).toBe('?? yerel.txt\n');
});

it('D7 yerelCommit.ts:110: koşu sırasında kullanıcının düzenlediği dosya varsa commit atılmaz', async () => {
  const depo = realpathSync(depoKur(kum, 'karisik', env));
  const head = commitAt(depo, 'README.md', 'İlk kayıt', env);
  const once = (await temizDepoyuSabitle(depo))!;
  writeFileSync(join(depo, 'kosu.txt'), 'codex');
  writeFileSync(join(depo, 'README.md'), 'kullanıcı düzenledi');
  expect(await yerelCommit(depo, once, 'Özet', () => true, [join(depo, 'kosu.txt')])).toBe(false);
  expect(await yerelCommit(depo, once, 'Özet', () => true, null)).toBe(false);
  expect(git(depo, ['rev-parse', 'HEAD'], env).trim()).toBe(head);
  // Yalnız koşunun bildirdiği değişiklik kaldıysa (göreli yol da olur) commit atılır.
  git(depo, ['restore', 'README.md'], env);
  expect(await yerelCommit(depo, once, 'Özet', () => true, ['kosu.txt'])).toBe(true);
  expect(git(depo, ['show', '--format=', '--name-only', 'HEAD'], env).trim()).toBe('kosu.txt');
});

it('anlık görüntüden sonra aynı dosyaya yazılan kullanıcı içeriğini çalışma ağacında bırakır', async () => {
  const depo = realpathSync(depoKur(kum, 'es-zamanli', env));
  commitAt(depo, 'README.md', 'İlk kayıt', env);
  const once = (await temizDepoyuSabitle(depo))!;
  const kosu = join(depo, '[kosu].txt');
  writeFileSync(kosu, 'koşu');
  let denetim = 0;
  const izin = () => {
    if (++denetim === 2) {
      writeFileSync(kosu, 'kullanıcının aynı dosyadaki değişikliği');
      writeFileSync(join(depo, 'k.txt'), 'kullanıcı');
    }
    return true;
  };
  expect(await yerelCommit(depo, once, 'Özet', izin, ['[kosu].txt'])).toBe(true);
  expect(git(depo, ['show', '--format=', '--name-only', 'HEAD'], env).trim()).toBe('[kosu].txt');
  expect(git(depo, ['show', 'HEAD:[kosu].txt'], env)).toBe('koşu');
  expect(git(depo, ['diff', '--cached', '--name-only'], env)).toBe('');
  expect(readFileSync(kosu, 'utf8')).toBe('kullanıcının aynı dosyadaki değişikliği');
  expect(git(depo, ['status', '--porcelain'], env)).toBe(' M [kosu].txt\n?? k.txt\n');
});

it('anlık görüntü taşımayı, ikili içeriği, çalıştırma modunu ve simgesel bağı korur', async () => {
  const depo = realpathSync(depoKur(kum, 'dosya-turleri', env));
  commitAt(depo, 'eski.txt', 'İlk kayıt', env);
  commitAt(depo, 'dizin', 'İkinci kayıt', env);
  const once = (await temizDepoyuSabitle(depo))!;
  renameSync(join(depo, 'eski.txt'), join(depo, 'yeni.txt'));
  rmSync(join(depo, 'dizin'));
  mkdirSync(join(depo, 'dizin'));
  writeFileSync(join(depo, 'dizin', 'cikti.txt'), 'dizin çıktısı');
  const ikili = Buffer.from([0, 255, 13, 10, 128]);
  const betik = join(depo, 'ikili');
  writeFileSync(betik, ikili);
  chmodSync(betik, 0o755);
  symlinkSync('yeni.txt', join(depo, 'bag'));

  expect(await yerelCommit(depo, once, 'Özet', () => true, ['eski.txt', 'yeni.txt', 'ikili', 'bag', 'dizin', 'dizin/cikti.txt'])).toBe(true);
  expect(git(depo, ['ls-tree', 'HEAD'], env)).not.toContain('eski.txt');
  expect(git(depo, ['show', 'HEAD:dizin/cikti.txt'], env)).toBe('dizin çıktısı');
  expect(git(depo, ['ls-tree', 'HEAD', 'ikili'], env)).toMatch(/^100755 blob /);
  expect(git(depo, ['rev-parse', 'HEAD:ikili'], env)).toBe(git(depo, ['hash-object', 'ikili'], env));
  expect(git(depo, ['ls-tree', 'HEAD', 'bag'], env)).toMatch(/^120000 blob /);
  expect(git(depo, ['show', 'HEAD:bag'], env)).toBe('yeni.txt');
  expect(git(depo, ['show', 'HEAD:yeni.txt'], env)).toBe(git(depo, ['show', `${once.head}:eski.txt`], env));
  expect(git(depo, ['status', '--porcelain'], env)).toBe('');
});
