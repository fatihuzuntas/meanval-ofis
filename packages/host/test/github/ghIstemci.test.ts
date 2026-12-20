import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GhIstemcisi,
  ghArgumanlariniDenetle,
  ghBaslikCoz,
  ghHataSinifla,
  sayfaliGhJsonCoz,
  type GhCalistirici,
} from '../../src/github/ghIstemci.js';

const FIXTURE_KOK = resolve(import.meta.dirname, '../../../../fixtures/gh');

function fixtureOku(ad: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(FIXTURE_KOK, ad), 'utf8')) as Record<string, unknown>;
}

describe('ghIstemci güvenlik ve ayrıştırıcılar', () => {
  it('gh auth token, --show-token ve yazma HTTP metotlarını reddeder', () => {
    expect(() => ghArgumanlariniDenetle(['auth', 'token'])).toThrow(/gh auth token/i);
    expect(() => ghArgumanlariniDenetle(['auth', 'status', '--show-token'])).toThrow(/--show-token/i);
    expect(() => ghArgumanlariniDenetle(['api', 'user/repos', '-X', 'POST'])).toThrow(/Yasak HTTP/i);
    expect(() => ghArgumanlariniDenetle(['api', 'repos/a/b', '--method', 'DELETE'])).toThrow(/Yasak HTTP/i);
    expect(() => ghArgumanlariniDenetle(['api', 'repos/a/b', '--method=PATCH'])).toThrow(/Yasak HTTP/i);

    // İzinli salt-okuma sorguları geçer
    expect(() => ghArgumanlariniDenetle(['auth', 'status'])).not.toThrow();
    expect(() => ghArgumanlariniDenetle(['api', 'user/repos?per_page=100', '--paginate', '--slurp'])).not.toThrow();
    expect(() => ghArgumanlariniDenetle(['api', 'graphql', '-f', 'query={ viewer { login } }'])).not.toThrow();
  });

  it('sayfaliGhJsonCoz: --slurp, tek dizi, tek nesne ve ham [...][...] akışını kayıpsız çözer', () => {
    const slurp = sayfaliGhJsonCoz(JSON.stringify([[{ id: 1 }, { id: 2 }], [{ id: 3 }]]));
    expect(slurp.kip).toBe('slurp');
    expect(slurp.sayfalar).toHaveLength(2);
    expect(slurp.ogeler).toHaveLength(3);

    const ham = sayfaliGhJsonCoz(JSON.stringify([{ id: 1 }, { id: 2 }]) + JSON.stringify([{ id: 3 }]));
    expect(ham.kip).toBe('concatenated_arrays');
    expect(ham.sayfalar).toHaveLength(2);
    expect(ham.ogeler).toHaveLength(3);

    const tek = sayfaliGhJsonCoz(JSON.stringify([{ id: 1 }]));
    expect(tek.kip).toBe('single_array');
    expect(tek.ogeler).toHaveLength(1);

    const bos = sayfaliGhJsonCoz('   ');
    expect(bos.kip).toBe('empty');
    expect(bos.ogeler).toEqual([]);

    expect(() => sayfaliGhJsonCoz('[{"id":1}')).toThrow(/kapanmamış/i);
  });

  it('ghBaslikCoz: SSO, HTTP durum ve rate-limit başlıklarını ayrıştırır', () => {
    const ham = [
      'HTTP/2.0 403 Forbidden',
      'X-GitHub-SSO: required; url=https://github.com/orgs/ornek/sso',
      'X-RateLimit-Remaining: 12',
      'X-RateLimit-Reset: 1795300000',
      '',
      '{"message":"Resource protected by organization SAML enforcement"}',
    ].join('\r\n');
    const b = ghBaslikCoz(ham);
    expect(b.httpDurum).toBe(403);
    expect(b.ssoGerekli).toBe(true);
    expect(b.hizSiniri).toEqual({ kalan: 12, sifirlamaMs: 1_795_300_000_000 });
    expect(b.govde).toContain('SAML');
  });

  it('ghHataSinifla: kota, SSO, izin, kimlik ve ağ hatalarını ayırır', () => {
    expect(ghHataSinifla('API rate limit exceeded', 403)).toBe('kota');
    expect(ghHataSinifla('HTTP 429 Too Many Requests', 429)).toBe('kota');
    expect(ghHataSinifla('Resource protected by SAML', 403, true)).toBe('sso');
    expect(ghHataSinifla('HTTP 403 Forbidden', 403)).toBe('izin');
    expect(ghHataSinifla('not logged into any GitHub hosts', 401)).toBe('kimlik');
    expect(ghHataSinifla('dial tcp: lookup api.github.com: ENOTFOUND', null)).toBe('ag');
  });

  it('fixtures/gh şekilleriyle enjekte çalıştırıcı üzerinden ağsız çalışır ve token sızdırmaz', async () => {
    const userRepos = fixtureOku('user-repos.sample.json');
    const authStatus = fixtureOku('auth-status.sample.json');
    const cagrilar: string[][] = [];

    const sahte: GhCalistirici = async (arg) => {
      cagrilar.push([...arg]);
      if (arg[0] === 'auth' && arg[1] === 'status') {
        const metin = String(authStatus['statusSample']).replace(
          'Token: <REDAKTE>',
          'Token: gho_1234567890abcdefghijklmnopqrstuvwxyz',
        );
        return { ok: true, kod: 0, stdout: metin, stderr: '' };
      }
      if (arg[0] === 'api' && arg[1]?.startsWith('user/repos')) {
        return { ok: true, kod: 0, stdout: JSON.stringify([userRepos['samples']]), stderr: '' };
      }
      return { ok: false, kod: 1, stdout: '', stderr: 'HTTP 404 Not Found' };
    };

    const istemci = new GhIstemcisi({ calistirici: sahte });
    const oturum = await istemci.oturumBilgisi();
    expect(oturum.ok).toBe(true);
    expect(oturum.hesap).toBe('<HESAP_ID>');
    expect(oturum.mesaj).not.toContain('gho_1234567890');

    const repolar = await istemci.apiSayfali('user/repos?affiliation=owner&visibility=all&per_page=100');
    expect(repolar.ok).toBe(true);
    if (repolar.ok) expect(repolar.ogeler).toHaveLength(2);
    expect(cagrilar.some((c) => c[0] === 'auth' && c[1] === 'token')).toBe(false);
  });
});
