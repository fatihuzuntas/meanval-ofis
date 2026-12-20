// M3 kabul 5 (düz + husky kopya; atıflı push reddi) ve 12 (push kapıda durur → kart; onayla geçer,
// yerel bare remote'a). Uzak yalnız yerel bare depo; gerçek dış push yok.
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KosuTanimi } from '@ofis/contracts';
import { kosuKancaOrtami } from '../../src/adapters/ortak/kancaOrtami.js';
import { kosuSonrasiTara } from '../../src/git/atif.js';
import { gitCalistir } from '../../src/git/calistir.js';
import { kosuKancasiKur, type KosuKancasi } from '../../src/git/kanca.js';
import { KANCA_ADLARI } from '../../src/git/kancaBetikleri.js';
import { KancaOnayKapisi, kancaOnayMetoduKaydet } from '../../src/git/kancaOnay.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { surecOrtami } from '../../src/surec/ortam.js';
import { bareKur, betikYaz, commitAt, depoKur, git, kumKur, temelOrtam } from './yardimci.js';

// Gerçek git + kanca alt süreçleri; paralel dosyalar altında yavaşlayabilir.
vi.setConfig({ testTimeout: 60_000 });

const kum = kumKur('ofis-kanca-');
const soketYolu = join(kum.kok, 's', 'h.sock');
const sunucu = new IpcSunucusu({ soketYolu, token: 'cd'.repeat(32), hostVersion: '0.0.0-test' });
const kapi = new KancaOnayKapisi({ kartAc: () => undefined });
kancaOnayMetoduKaydet(sunucu, kapi);
const env = temelOrtam(kum);
let kosu: KosuKancasi;
let ajan: NodeJS.ProcessEnv;

/** Ajan koşusunun gördüğü ortam: `surecOrtami` + koşu kancası (+ testte sahte global config). */
function ajanOrtami(k: KosuKancasi): NodeJS.ProcessEnv {
  return { ...surecOrtami(process.env, { kanca: k.kanca }), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: kum.globalConfig };
}
const iz = (): string[] => readFileSync(kum.iz, 'utf8').trim().split('\n');
const izSifirla = (): void => writeFileSync(kum.iz, '');
const mesaj = (depo: string): string => git(depo, ['log', '-1', '--format=%B'], env).trim();
const push = (depo: string, ortam = ajan) => gitCalistir(['-C', depo, 'push', 'origin', 'main'], { env: ortam });
const uzakHead = async (bare: string): Promise<string | null> => {
  const c = await gitCalistir(['-C', bare, 'rev-parse', '--verify', '--quiet', 'refs/heads/main'], { env });
  return c.kod === 0 ? c.stdout.trim() : null;
};

beforeAll(async () => {
  await sunucu.dinle();
  kosu = await kosuKancasiKur({ sunucu, soketYolu, kokDizin: join(kum.kok, 'git-kanca'), runId: 'kosu-1', tokenSureMs: 600_000 });
  ajan = ajanOrtami(kosu);
});
afterAll(async () => {
  kapi.kapat();
  await sunucu.kapat();
  rmSync(kum.kok, { recursive: true, force: true });
});
beforeEach(() => izSifirla());

describe('kanca dizini', () => {
  it('her standart kanca adı 0700 dağıtıcı; adaptör doğrulaması (tam erişim) geçer', () => {
    const dizin = kosu.kanca.gitKancaDizini ?? '';
    expect((statSync(dizin).mode & 0o777)).toBe(0o700);
    for (const ad of KANCA_ADLARI) expect(statSync(join(dizin, ad)).mode & 0o777).toBe(0o700);
    const t = { runId: 'kosu-1', erisim: 'tam', kalkan: true } as KosuTanimi;
    expect(kosuKancaOrtami(t, kosu.kanca, true)).toEqual({ kanca: kosu.kanca });
    expect(ajan).toMatchObject({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: dizin, OFIS_RUN_ID: 'kosu-1' });
  });
});

describe('kabul 5 — koşunun commit\'inde AI atfı yok', () => {
  it('düz depo: global commit-msg atfı siler, .git/hooks bir kez zincirlenir', async () => {
    const depo = depoKur(kum, 'duz-commit', env);
    betikYaz(join(depo, '.git', 'hooks', 'commit-msg'), `echo yerel-commit-msg >> "${kum.iz}"`);
    commitAt(depo, 'a.txt', 'feat: ilk', env);
    izSifirla();
    const preHead = git(depo, ['rev-parse', 'HEAD'], env).trim();
    commitAt(depo, 'b.txt', 'feat: koşu işi\n\nCo-Authored-By: Claude <noreply@anthropic.com>', ajan);
    expect(mesaj(depo)).toBe('feat: koşu işi');
    expect(iz()).toEqual(['global-commit-msg', 'yerel-commit-msg']);
    expect(await kosuSonrasiTara(depo, preHead)).toEqual({ sayi: 1, atifli: [] });
  });

  it('husky depo: dağıtıcısız atıf sızar; dağıtıcıyla global + husky çalışır, atıf silinir', async () => {
    const depo = depoKur(kum, 'husky-commit', env);
    git(depo, ['config', 'core.hooksPath', '.husky'], env);
    betikYaz(join(depo, '.husky', 'commit-msg'), `echo husky-commit-msg >> "${kum.iz}"`);
    commitAt(depo, 'a.txt', 'feat: elle\n\nCo-Authored-By: Claude <noreply@anthropic.com>', env);
    expect(mesaj(depo)).toContain('Co-Authored-By: Claude');
    expect(iz()).toEqual(['husky-commit-msg']);
    izSifirla();
    const preHead = git(depo, ['rev-parse', 'HEAD'], env).trim();
    commitAt(depo, 'b.txt', 'feat: koşu\n\nCo-Authored-By: Claude <noreply@anthropic.com>', ajan);
    expect(mesaj(depo)).toBe('feat: koşu');
    expect(iz()).toEqual(['global-commit-msg', 'husky-commit-msg']);
    expect((await kosuSonrasiTara(depo, preHead)).atifli).toEqual([]);
  });

  for (const tur of ['duz', 'husky'] as const) {
    it(`${tur} depo: global kancanın silmediği atıf (Gemini) push'ta kart açılmadan reddedilir`, async () => {
      const depo = depoKur(kum, `${tur}-atifli-push`, env);
      if (tur === 'husky') {
        git(depo, ['config', 'core.hooksPath', '.husky'], env);
        betikYaz(join(depo, '.husky', 'pre-push'), `echo husky-pre-push >> "${kum.iz}"`);
      }
      const bare = bareKur(kum, `${tur}-atifli.git`);
      git(depo, ['remote', 'add', 'origin', bare], env);
      const preHead = commitAt(depo, 'a.txt', 'feat: ilk', env);
      commitAt(depo, 'b.txt', 'feat: x\n\nCo-Authored-By: Gemini <noreply@google.com>', ajan);
      expect((await kosuSonrasiTara(depo, preHead)).atifli).toHaveLength(1);
      const c = await push(depo);
      expect(c.kod).not.toBe(0);
      expect(c.stderr).toContain('AI atıflı commit push edilemez');
      expect(c.stderr).toContain('trailer-ai');
      expect(kapi.bekleyenler).toEqual([]);
      expect(await uzakHead(bare)).toBeNull();
    });
  }
});

describe('kabul 12 — push kapıda durur → kart; onayla geçer', () => {
  it('düz depo: global pre-push (yereli zincirler) → kart → onay → yerel bare\'e gider', async () => {
    const depo = depoKur(kum, 'duz-push', env);
    betikYaz(join(depo, '.git', 'hooks', 'pre-push'), `cat > /dev/null; echo yerel-pre-push >> "${kum.iz}"`);
    const bare = bareKur(kum, 'duz-push.git');
    git(depo, ['remote', 'add', 'origin', bare], env);
    const head = commitAt(depo, 'a.txt', 'feat: hazır', ajan);
    izSifirla();
    const p = push(depo);
    await vi.waitFor(() => expect(kapi.bekleyenler).toHaveLength(1), { timeout: 15_000 });
    const [kart] = kapi.bekleyenler;
    expect(kart?.runId).toBe('kosu-1');
    expect(kart?.istek).toMatchObject({
      runId: 'kosu-1', kanca: 'pre-push', uzak: 'origin', url: bare, commitSayisi: 1, silme: false,
      refler: [{ yerelRef: 'refs/heads/main', yerelSha: head, uzakRef: 'refs/heads/main' }],
    });
    expect(await uzakHead(bare)).toBeNull();
    expect(iz()).toEqual(['global-pre-push', 'yerel-pre-push']);
    expect(kapi.karar(kart?.onayId ?? '', true)).toBe(true);
    const c = await p;
    expect(c.kod, c.stderr).toBe(0);
    expect(c.stderr).toContain('push onaylandı');
    expect(await uzakHead(bare)).toBe(head);
  }, 60_000);

  it('husky depo: sıra global → husky → ofis adımı; ret → push olmaz, ofis-oneri yönlendirmesi', async () => {
    const depo = depoKur(kum, 'husky-push', env);
    git(depo, ['config', 'core.hooksPath', '.husky'], env);
    betikYaz(join(depo, '.husky', 'pre-push'), `cat > /dev/null; echo husky-pre-push >> "${kum.iz}"`);
    const bare = bareKur(kum, 'husky-push.git');
    git(depo, ['remote', 'add', 'origin', bare], env);
    const head = commitAt(depo, 'a.txt', 'feat: hazır', ajan);
    izSifirla();
    const red = push(depo);
    await vi.waitFor(() => expect(kapi.bekleyenler).toHaveLength(1), { timeout: 15_000 });
    expect(iz()).toEqual(['global-pre-push', 'husky-pre-push']);
    kapi.karar(kapi.bekleyenler[0]?.onayId ?? '', false);
    const c = await red;
    expect(c.kod).not.toBe(0);
    expect(c.stderr).toContain('ofis-oneri');
    expect(await uzakHead(bare)).toBeNull();

    const onay = push(depo);
    await vi.waitFor(() => expect(kapi.bekleyenler).toHaveLength(1), { timeout: 15_000 });
    kapi.karar(kapi.bekleyenler[0]?.onayId ?? '', true);
    expect((await onay).kod).toBe(0);
    expect(await uzakHead(bare)).toBe(head);
  }, 60_000);

  it('bekleyen kart sürerken koşu token\'ı iptal edilirse bağlantı kopar, kart düşer, push olmaz', async () => {
    const depo = depoKur(kum, 'kopan', env);
    const bare = bareKur(kum, 'kopan.git');
    git(depo, ['remote', 'add', 'origin', bare], env);
    commitAt(depo, 'a.txt', 'feat: x', ajan);
    const p = push(depo);
    await vi.waitFor(() => expect(kapi.bekleyenler).toHaveLength(1), { timeout: 15_000 });
    kosu.temizle();
    expect((await p).kod).not.toBe(0);
    await vi.waitFor(() => expect(kapi.bekleyenler).toEqual([]));
    expect(await uzakHead(bare)).toBeNull();
  }, 60_000);

  it('koşu bitince (token iptal) artakalan push kartsız reddedilir; kanca token\'ı olmayan ortam da', async () => {
    const depo = depoKur(kum, 'bitmis', env);
    const bare = bareKur(kum, 'bitmis.git');
    git(depo, ['remote', 'add', 'origin', bare], env);
    commitAt(depo, 'a.txt', 'feat: x', ajan);
    kosu.temizle();
    const c = await push(depo);
    expect(c.kod).not.toBe(0);
    expect(c.stderr).toContain('ofis-oneri');
    const tokensiz = { ...ajan, OFIS_KANCA_TOKEN: '' };
    expect((await push(depo, tokensiz)).kod).not.toBe(0);
    const soketsiz = { ...ajan, OFIS_SOCK: join(kum.kok, 'yok.sock') };
    expect((await push(depo, soketsiz)).kod).not.toBe(0);
    expect(kapi.bekleyenler).toEqual([]);
    expect(await uzakHead(bare)).toBeNull();
  }, 60_000);
});
