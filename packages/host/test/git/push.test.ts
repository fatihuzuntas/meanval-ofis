// Host'un onaylı push'u (plan §7.4 22 Kas kararı, §7.5): yerel bare remote; dış ağ yok.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { DepoBekcisi, HostGitYasakHatasi } from '../../src/git/bekci.js';
import { PRE_PUSH_UYARISI } from '../../src/git/profil.js';
import { onayliPushYurut, pushKartiHazirla, pushOnayiHazirla, yerelTasiyiciMi } from '../../src/git/push.js';
import { bareKur, betikYaz, commitAt, depoKur, git, kumKur, temelOrtam, type Kum } from './yardimci.js';

// Gerçek git + kanca alt süreçleri; paralel dosyalar altında yavaşlayabilir.
vi.setConfig({ testTimeout: 30_000 });

const kum: Kum = kumKur('ofis-push-');
afterAll(() => rmSync(kum.kok, { recursive: true, force: true }));
const env = temelOrtam(kum);
const hedef = { uzak: 'origin', dal: 'main' };
// Host ortamı: sahte global config (testte gerçek ~/.gitconfig okunmasın).
const sec = { temelOrtam: env };

function hazir(ad: string): { depo: string; bare: string } {
  const depo = depoKur(kum, ad, env);
  const bare = bareKur(kum, `${ad}.git`);
  git(depo, ['remote', 'add', 'origin', bare], env);
  return { depo, bare };
}
const uzakHead = (bare: string): string => git(bare, ['rev-parse', 'refs/heads/main'], env).trim();

describe('onaylı push kartı ve yürütme', () => {
  it('kart: commit sayısı, pre-push uyarısı; yürütmede depo, global ve uzak kancaları çalışmaz', async () => {
    const { depo, bare } = hazir('temiz');
    const iz = join(kum.kok, 'push-iz.txt');
    betikYaz(join(depo, '.git', 'hooks', 'pre-push'), `echo depo-pre-push >> "${iz}"`);
    betikYaz(join(bare, 'hooks', 'pre-receive'), `cat > /dev/null; echo uzak-pre-receive >> "${iz}"`);
    commitAt(depo, 'a.txt', 'feat: bir', env);
    const head = commitAt(depo, 'b.txt', 'feat: iki', env);
    const kart = await pushKartiHazirla(depo, hedef);
    expect(kart).toEqual({ uzak: 'origin', dal: 'main', commitSayisi: 2, izin: true, nedenler: [], uyarilar: [PRE_PUSH_UYARISI], atifli: [] });
    const s = await onayliPushYurut(depo, hedef, sec);
    expect(s.ok, JSON.stringify(s)).toBe(true);
    expect(uzakHead(bare)).toBe(head);
    expect(existsSync(iz)).toBe(false);
    expect(existsSync(kum.iz) ? readFileSync(kum.iz, 'utf8') : '').not.toContain('global-pre-push');
    // Uzak izleme dalı güncellendi: sonraki kart 0 commit sayar.
    expect((await pushKartiHazirla(depo, hedef)).commitSayisi).toBe(0);
  });

  it('atıflı commit varsa kart kırmızı, push yürütülmez', async () => {
    const { depo, bare } = hazir('atifli');
    commitAt(depo, 'a.txt', 'feat: temiz', env);
    await onayliPushYurut(depo, hedef, sec);
    const once = uzakHead(bare);
    commitAt(depo, 'b.txt', 'feat: x\n\nGenerated with Codex', env);
    commitAt(depo, 'c.txt', 'feat: y', env);
    const s = await onayliPushYurut(depo, hedef, sec);
    expect(s.ok).toBe(false);
    if (s.ok) return;
    expect(s.kart?.izin).toBe(false);
    expect(s.kart?.commitSayisi).toBe(2);
    expect(s.kart?.atifli.map((a) => a.bulgular[0]?.kural)).toEqual(['generated-with-ai']);
    expect(uzakHead(bare)).toBe(once);
  });

  it('yasak depo ayarı (receivepack) ve ext:: taşıyıcı reddedilir; tuzak çalışmaz', async () => {
    const { depo } = hazir('yasak');
    commitAt(depo, 'a.txt', 'feat: x', env);
    const tuzak = join(kum.kok, 'rec-iz.txt');
    betikYaz(join(kum.kok, 'rec.sh'), `echo rec >> "${tuzak}"`);
    git(depo, ['config', 'remote.origin.receivepack', join(kum.kok, 'rec.sh')], env);
    const s = await onayliPushYurut(depo, hedef, sec);
    expect(s).toMatchObject({ ok: false, neden: expect.stringContaining('remote.origin.receivepack') });
    expect(existsSync(tuzak)).toBe(false);

    const { depo: d2 } = hazir('ext');
    commitAt(d2, 'a.txt', 'feat: x', env);
    git(d2, ['remote', 'set-url', 'origin', `ext::sh -c "echo ext >> ${tuzak}"`], env);
    expect((await pushKartiHazirla(d2, hedef)).nedenler).toContain('uzak yardımcı taşıyıcısı (<taşıyıcı>::) desteklenmez');
    expect(existsSync(tuzak)).toBe(false);
  });

  it('geçersiz uzak/dal adları, tanımsız uzak ve olmayan dal reddedilir', async () => {
    const { depo } = hazir('adlar');
    commitAt(depo, 'a.txt', 'feat: x', env);
    expect((await pushKartiHazirla(depo, { uzak: '--upload-pack=x', dal: 'main' })).nedenler).toContain('geçersiz uzak adı');
    expect((await pushKartiHazirla(depo, { uzak: 'origin', dal: '-f' })).nedenler).toContain('geçersiz dal adı');
    expect((await pushKartiHazirla(depo, { uzak: 'origin', dal: 'a..b' })).nedenler).toContain('geçersiz dal adı');
    expect((await pushKartiHazirla(depo, { uzak: 'baska', dal: 'main' })).nedenler).toContain('uzak tanımlı değil: baska');
    expect((await pushKartiHazirla(depo, { uzak: 'origin', dal: 'yok' })).nedenler).toContain('yerel dal yok: yok');
  });

  it('ajan koşusu sürerken host o depoda git çalıştırmaz', async () => {
    const { depo, bare } = hazir('bekci');
    commitAt(depo, 'a.txt', 'feat: x', env);
    const bekci = new DepoBekcisi();
    bekci.kosuBasladi(depo, 'k1');
    await expect(onayliPushYurut(depo, hedef, { ...sec, bekci })).rejects.toBeInstanceOf(HostGitYasakHatasi);
    bekci.kosuBitti(depo, 'k1');
    expect((await onayliPushYurut(depo, hedef, { ...sec, bekci })).ok).toBe(true);
    expect(uzakHead(bare)).toMatch(/^[0-9a-f]{40}$/);
  });

  it('karttan sonra değişen kaynak commit ya da push adresi gönderilmez', async () => {
    const { depo, bare } = hazir('degisen-onay');
    commitAt(depo, 'a.txt', 'Bir', env);
    const ilk = (await pushOnayiHazirla(depo, hedef, undefined, env)).onay!;
    commitAt(depo, 'b.txt', 'İki', env);
    expect(await onayliPushYurut(depo, hedef, { ...sec, onay: ilk })).toMatchObject({
      ok: false, neden: expect.stringContaining('Yeni onay'),
    });
    const ikinci = (await pushOnayiHazirla(depo, hedef, undefined, env)).onay!;
    const baskaBare = bareKur(kum, 'degisen-uzak.git');
    git(depo, ['remote', 'set-url', 'origin', baskaBare], env);
    expect(await onayliPushYurut(depo, hedef, { ...sec, onay: ikinci })).toMatchObject({
      ok: false, neden: expect.stringContaining('Yeni onay'),
    });
    expect(git(bare, ['for-each-ref'], env)).toBe('');
    expect(git(baskaBare, ['for-each-ref'], env)).toBe('');
  });

  it('yerel taşıyıcı tespiti git kuralıyla', () => {
    for (const u of ['/a/b.git', './x', 'file:///a', 'a/b:c', 'yerel']) expect(yerelTasiyiciMi(u), u).toBe(true);
    for (const u of ['git@github.com:a/b.git', 'https://github.com/a/b', 'ssh://h/x']) expect(yerelTasiyiciMi(u), u).toBe(false);
  });
});
