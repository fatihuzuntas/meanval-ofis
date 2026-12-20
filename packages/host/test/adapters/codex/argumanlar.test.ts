import { describe, expect, it } from 'vitest';
import { headlessArgumanlari, resumeArgumanlari } from '../../../src/adapters/codex/argumanlar.js';
import { codexGirdisi } from '../../../src/adapters/codex/tablo.js';
import { tanim } from './yardimci.js';

const TAM_SANDBOX = [
  '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true',
  '-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
  '-c', 'sandbox_workspace_write.network_access=false',
];

describe('codex argv: ilk koşu', () => {
  it('tam: workspace-write, kalkan açıkken ağ ve /tmp kapalı, -C cwd, --add-dir, prompt stdin (-)', () => {
    expect(headlessArgumanlari(tanim())).toEqual([
      'exec', '--json', '--skip-git-repo-check', '--ignore-user-config', '-m', 'gpt-6.1-terra',
      '-s', 'workspace-write', ...TAM_SANDBOX, '-C', '/tmp/proje', '--add-dir', '/tmp/calisan', '-',
    ]);
  });

  it('prompt hiçbir zaman argv’ye girmez; danger-full-access ve bypass bayrakları yok', () => {
    const a = headlessArgumanlari(tanim({ prompt: 'GIZLI-PROMPT' }));
    expect(a.join(' ')).not.toContain('GIZLI-PROMPT');
    expect(a.join(' ')).not.toMatch(/danger|bypass|dangerously/);
    expect(a.at(-1)).toBe('-');
  });

  it('salt-okunur: read-only, ek dizin yazılabilir yapılmaz', () => {
    const a = headlessArgumanlari(tanim({ erisim: 'salt-okunur' }));
    expect(a).toContain('read-only');
    expect(a).not.toContain('--add-dir');
    expect(a).not.toContain('workspace-write');
  });

  it('aracsiz: read-only + --disable code_mode_host + şema; kalkan kapalı olsa da kullanıcı config yüklenmez', () => {
    const a = headlessArgumanlari(tanim({ erisim: 'aracsiz', kalkan: false, cwd: '/tmp/bos' }), { ciktiSemasi: '/tmp/sema.json' });
    expect(a).toEqual([
      'exec', '--json', '--skip-git-repo-check', '--ignore-user-config', '-m', 'gpt-6.1-terra',
      '-s', 'read-only', '--disable', 'code_mode_host', '--output-schema', '/tmp/sema.json', '-C', '/tmp/bos', '-',
    ]);
  });

  it('kalkan kapalı: --ignore-user-config kaldırılır; ek hesap: kimlik dosya deposu; effort', () => {
    const a = headlessArgumanlari(tanim({ kalkan: false, effort: 'high' }), { ekHesap: true });
    expect(a).not.toContain('--ignore-user-config');
    expect(a).toContain('sandbox_workspace_write.network_access=true');
    expect(a).toEqual(expect.arrayContaining(['-c', 'cli_auth_credentials_store="file"']));
    expect(a).toEqual(expect.arrayContaining(['-c', 'model_reasoning_effort="high"']));
  });

  it.each(['xhigh', 'max'] as const)('effort %s ilk koşuda ve devamda high ile sınırlanır', (effort) => {
    const t = tanim({ effort, resumeSessionId: 'oturum' });
    for (const args of [headlessArgumanlari(t), resumeArgumanlari(t)]) {
      expect(args.filter(a => a.startsWith('model_reasoning_effort='))).toEqual(['model_reasoning_effort="high"']);
    }
  });

  it('cwd ile aynı ve yinelenen ek dizinler tek kez eklenir', () => {
    const a = headlessArgumanlari(tanim({ ekDizinler: ['/tmp/proje', '/tmp/x', '/tmp/x'] }));
    expect(a.filter(x => x === '--add-dir')).toHaveLength(1);
  });

  it('görseller ilk exec ve resume çağrısında mutlak yolla -i olarak eklenir', () => {
    const ekler = ['/tmp/ofis-ekler/gorev/g1/1-abcd1234.png', '/tmp/ofis-ekler/gorev/g1/2-1234abcd.jpg'];
    expect(headlessArgumanlari(tanim({ ekler })).slice(-5)).toEqual(['-i', ekler[0], '-i', ekler[1], '-']);
    const resume = resumeArgumanlari(tanim({ ekler, resumeSessionId: 'oturum' }));
    expect(resume.slice(-5)).toEqual(['-i', ekler[0], '-i', ekler[1], '-']);
    expect(resumeArgumanlari(tanim({ resumeSessionId: 'oturum' }))).not.toContain('-i');
    expect(() => headlessArgumanlari(tanim({ ekler: ['gorsel.png'] }))).toThrow();
    expect(() => resumeArgumanlari(tanim({ ekler: ['gorsel.png'], resumeSessionId: 'oturum' }))).toThrow();
  });

  it('geçersiz model, göreli yol ve satır sonlu yol reddedilir', () => {
    expect(() => headlessArgumanlari(tanim({ model: '--json' }))).toThrow();
    expect(() => headlessArgumanlari(tanim({ cwd: 'proje' }))).toThrow();
    expect(() => headlessArgumanlari(tanim({ ekDizinler: ['/a\n/b'] }))).toThrow();
    expect(() => headlessArgumanlari(tanim({ erisim: 'aracsiz' }), { ciktiSemasi: 'sema.json' })).toThrow();
  });
});

describe('codex argv: resume (S2 düzeltmesi)', () => {
  it('tam: -s/-C/--add-dir yok; sandbox -c ile yeniden verilir, ek dizin writable_roots', () => {
    const a = resumeArgumanlari(tanim({ resumeSessionId: 'b11dfafc-898b-45fc-80e1-d0d917618192' }));
    expect(a).toEqual([
      'exec', 'resume', 'b11dfafc-898b-45fc-80e1-d0d917618192',
      '--json', '--skip-git-repo-check', '--ignore-user-config', '-m', 'gpt-6.1-terra',
      '-c', 'sandbox_mode="workspace-write"', ...TAM_SANDBOX,
      '-c', 'sandbox_workspace_write.writable_roots=["/tmp/calisan"]', '-',
    ]);
    for (const yasak of ['-s', '-C', '--add-dir', '--last']) expect(a).not.toContain(yasak);
  });

  it('salt-okunur ve aracsiz resume sandbox’ı read-only verir; aracsiz araçları yine kapatır', () => {
    const so = resumeArgumanlari(tanim({ erisim: 'salt-okunur', resumeSessionId: 'abc' }));
    expect(so).toEqual(expect.arrayContaining(['-c', 'sandbox_mode="read-only"']));
    const ar = resumeArgumanlari(tanim({ erisim: 'aracsiz', resumeSessionId: 'abc' }));
    expect(ar).toEqual(expect.arrayContaining(['-c', 'sandbox_mode="read-only"', '--disable', 'code_mode_host']));
  });

  it('thread_id yoksa ya da bayrak gibi görünüyorsa fırlatır (--last kullanılmaz)', () => {
    expect(() => resumeArgumanlari(tanim())).toThrow();
    expect(() => resumeArgumanlari(tanim({ resumeSessionId: '--last' }))).toThrow();
  });
});

describe('codex tablo girdisi', () => {
  it('tablo aynı kurucuları ve ayrıştırıcıyı kullanır', () => {
    expect(codexGirdisi.headlessArgs(tanim())).toEqual(headlessArgumanlari(tanim()));
    expect(codexGirdisi.resumeArgs(tanim({ resumeSessionId: 'abc' }))).toEqual(resumeArgumanlari(tanim({ resumeSessionId: 'abc' })));
    expect(codexGirdisi.parseEvent('{"type":"turn.started"}')).toEqual([]);
    expect(codexGirdisi.bin({ binler: { codex: '/opt/codex' } })).toBe('/opt/codex');
  });
});
