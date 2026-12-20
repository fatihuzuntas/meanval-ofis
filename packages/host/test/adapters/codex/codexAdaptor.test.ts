import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as bekle } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KosuOlayi } from '@ofis/contracts';
import { CodexAdaptor, type CodexAdaptorSecenekleri } from '../../../src/adapters/codex/codexAdaptor.js';
import { fixtureSatirlari, SAHTE_CODEX, senaryoYaz, tanim } from './yardimci.js';

let dizin: string;
let proje: string;
let calisan: string;
let gitKancaDizini: string;
let gozlem: { argv: string; stdin: string; env: string };

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'codex-adaptor-'));
  proje = join(dizin, 'proje');
  calisan = join(dizin, 'calisan');
  await mkdir(proje);
  await mkdir(calisan);
  gitKancaDizini = join(dizin, 'git-kanca');
  await mkdir(gitKancaDizini);
  await writeFile(join(gitKancaDizini, 'pre-push'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  gozlem = { argv: join(dizin, 'argv.json'), stdin: join(dizin, 'stdin.txt'), env: join(dizin, 'env.json') };
});
afterEach(async () => { await rm(dizin, { recursive: true, force: true }); });

function adaptor(senaryo: string, ek: Partial<CodexAdaptorSecenekleri> = {}): CodexAdaptor {
  return new CodexAdaptor({
    bin: SAHTE_CODEX,
    kaynakOrtam: { PATH: process.env['PATH'], OPENAI_API_KEY: 'sk-sizmamali-1234567890' },
    ekOrtam: { SAHTE_SENARYO: senaryo, SAHTE_ARGV_DOSYASI: gozlem.argv, SAHTE_STDIN_DOSYASI: gozlem.stdin, SAHTE_ENV_DOSYASI: gozlem.env },
    iptalBeklemeMs: 1000,
    kosuOrtami: t => ({
      kanca: { OFIS_RUN_ID: t.runId, OFIS_SOCK: '/ofis.sock', OFIS_KANCA_TOKEN: 'sahte', gitKancaDizini },
    }),
    ...ek,
  });
}
async function json<T>(yol: string): Promise<T> {
  return JSON.parse(await readFile(yol, 'utf8')) as T;
}

describe('CodexAdaptor (sahte-cli codex)', () => {
  it('CLAUDE.md sembolik bağının hedefini gerçek stdin’e eklemez', async () => {
    const hedef = join(dizin, 'proje-disi');
    await writeFile(hedef, 'PROJE-DISI-KANARYA');
    await symlink(hedef, join(proje, 'CLAUDE.md'));
    const senaryo = await senaryoYaz(dizin, 'bag', await fixtureSatirlari('02-dosya-duzenleme-kabuk.jsonl'));
    expect(await adaptor(senaryo).baslat(tanim({ cwd: proje }), () => undefined).bitti).toMatchObject({ durum: 'tamam' });
    const stdin = await readFile(gozlem.stdin, 'utf8');
    expect(stdin).toContain('görev metni');
    expect(stdin).not.toContain('PROJE-DISI-KANARYA');
  });

  it('koşuya özel git kancası ortamı sahte CLI’a ulaşır', async () => {
    const senaryo = await senaryoYaz(dizin, 'kanca', await fixtureSatirlari('02-dosya-duzenleme-kabuk.jsonl'));
    const cli = adaptor(senaryo, { kosuOrtami: t => ({
      kanca: { OFIS_RUN_ID: t.runId, OFIS_SOCK: '/ofis.sock', OFIS_KANCA_TOKEN: 'sahte', gitKancaDizini },
    }) });
    for (const kalkan of [true, false]) {
      expect(await cli.baslat(tanim({ cwd: proje, kalkan }), () => undefined).bitti).toMatchObject({ durum: 'tamam' });
      const env = await json<string[]>(gozlem.env);
      for (const ad of ['OFIS_RUN_ID', 'OFIS_SOCK', 'OFIS_KANCA_TOKEN', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) {
        expect(env.includes(ad)).toBe(kalkan);
      }
    }
  });

  it.each([
    undefined,
    { OFIS_RUN_ID: 'run-codex-1', OFIS_SOCK: '/ofis.sock', OFIS_KANCA_TOKEN: 'sahte' },
    { OFIS_RUN_ID: 'baska-kosu', OFIS_SOCK: '/ofis.sock', OFIS_KANCA_TOKEN: 'sahte', gitKancaDizini: '/git-kanca' },
    { OFIS_RUN_ID: 'run-codex-1', OFIS_SOCK: '/ofis.sock', OFIS_KANCA_TOKEN: 'sahte', gitKancaDizini: '/git-kanca-yok' },
  ])('eksik veya yanlış koşu kancasıyla tam erişimli süreç başlamaz (%j)', async kanca => {
    const senaryo = await senaryoYaz(dizin, 'eksik-kanca', await fixtureSatirlari('02-dosya-duzenleme-kabuk.jsonl'));
    const cli = adaptor(senaryo, { kosuOrtami: () => kanca ? { kanca } : {} });
    expect(await cli.baslat(tanim({ cwd: proje }), () => undefined).bitti).toMatchObject({
      durum: 'hata', hata: expect.stringContaining('Git kancası'),
    });
    await expect(stat(gozlem.argv)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('koşu hazırlığında yakalanan hatadan sırrı redakte eder', async () => {
    const sir = 'sk-ant-sahte-anahtar-12345';
    const cli = adaptor('', { hesapHome: () => { throw new Error(`Hata ${sir}`); } });
    expect(await cli.baslat(tanim({ cwd: proje }), () => undefined).bitti)
      .toMatchObject({ durum: 'hata', hata: 'Hata [GİZLİ:anthropic]' });
  });
  it('tam profil: argv, stdin (talimat + CLAUDE.md + prompt), ortam, olaylar ve sonuç', async () => {
    await writeFile(join(proje, 'CLAUDE.md'), '# Proje kuralı\nTest kuralı.');
    const senaryo = await senaryoYaz(dizin, '02', await fixtureSatirlari('02-dosya-duzenleme-kabuk.jsonl'));
    const home = join(dizin, 'codex-home');
    const olaylar: KosuOlayi[] = [];
    const t = tanim({ cwd: proje, ekDizinler: [calisan], hesapId: 'codex-2', prompt: 'not.txt dosyasına satır ekle' });
    const tut = adaptor(senaryo, { hesapHome: id => (id === 'codex-2' ? home : null) }).baslat(t, o => olaylar.push(o));
    const s = await tut.bitti;

    expect(await json<string[]>(gozlem.argv)).toEqual([
      'exec', '--json', '--skip-git-repo-check', '--ignore-user-config', '-c', 'cli_auth_credentials_store="file"',
      '-m', 'gpt-6.1-terra', '-s', 'workspace-write',
      '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true',
      '-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
      '-c', 'sandbox_workspace_write.network_access=false',
      '-C', proje, '--add-dir', calisan, '-',
    ]);
    const stdin = await readFile(gozlem.stdin, 'utf8');
    expect(stdin).toBe('<ofis-talimati>\nofis kuralları\n</ofis-talimati>\n\n'
      + '<proje-kurallari kaynak="CLAUDE.md">\n# Proje kuralı\nTest kuralı.\n</proje-kurallari>\n\nnot.txt dosyasına satır ekle');
    const env = await json<string[]>(gozlem.env);
    expect(env).toContain('CODEX_HOME');
    expect(env).not.toContain('OPENAI_API_KEY');

    expect(olaylar.map(o => o.type)).toEqual(['started', 'text', 'tool_use', 'tool_use', 'text', 'usage', 'done']);
    expect(olaylar[0]).toMatchObject({ provider: 'codex', accountId: 'codex-2', runId: 'run-codex-1', sessionId: 'b11dfafc-898b-45fc-80e1-d0d917618192' });
    expect(olaylar[0]?.type === 'started' && olaylar[0].pid).toBeGreaterThan(0);
    expect(s).toMatchObject({ durum: 'tamam', rapor: 'Bitti.', cikisKodu: 0, reddedilenler: [], sessionId: 'b11dfafc-898b-45fc-80e1-d0d917618192' });
    expect(s.kullanim).toEqual({ in: 31620 - 28032, out: 142, cache: 28032 });
  });

  it('resume: exec resume <id>, sandbox -c ile, -s/-C yok; stdin yalnız prompt; oturum kimliği baştan taşınır', async () => {
    const senaryo = await senaryoYaz(dizin, '04', await fixtureSatirlari('04-resume-bagli-oturum.jsonl'));
    const olaylar: KosuOlayi[] = [];
    const id = 'b11dfafc-898b-45fc-80e1-d0d917618192';
    const s = await adaptor(senaryo).baslat(tanim({ cwd: proje, ekDizinler: [calisan], resumeSessionId: id, prompt: 'ne yapmıştın?' }), o => olaylar.push(o)).bitti;
    const argv = await json<string[]>(gozlem.argv);
    expect(argv.slice(0, 3)).toEqual(['exec', 'resume', id]);
    expect(argv).toEqual(expect.arrayContaining(['-c', 'sandbox_mode="workspace-write"', '-c', 'sandbox_workspace_write.exclude_slash_tmp=true']));
    expect(argv).toContain(`sandbox_workspace_write.writable_roots=${JSON.stringify([calisan])}`);
    for (const yasak of ['-s', '-C', '--add-dir']) expect(argv).not.toContain(yasak);
    expect(await readFile(gozlem.stdin, 'utf8')).toBe('ne yapmıştın?');
    expect(olaylar.every(o => o.sessionId === id)).toBe(true);
    expect(s.durum).toBe('tamam');
  });

  it('aracsiz: boş geçici dizinde read-only + code_mode_host kapalı; proje kuralı eklenmez; dizin silinir', async () => {
    await writeFile(join(proje, 'CLAUDE.md'), 'eklenmemeli');
    const senaryo = await senaryoYaz(dizin, '07', await fixtureSatirlari('07-output-schema-aracsiz.jsonl'));
    const s = await adaptor(senaryo, { ciktiSemasi: join(dizin, 'kabul.schema.json') })
      .baslat(tanim({ erisim: 'aracsiz', cwd: proje, ekDizinler: [calisan] }), () => undefined).bitti;
    const argv = await json<string[]>(gozlem.argv);
    expect(argv).toEqual(expect.arrayContaining(['-s', 'read-only', '--disable', 'code_mode_host', '--output-schema', join(dizin, 'kabul.schema.json')]));
    const gecici = argv[argv.indexOf('-C') + 1] ?? '';
    expect(gecici).not.toBe(proje);
    expect(gecici).toContain('ofis-codex-');
    await expect(stat(gecici)).rejects.toThrow();
    expect(argv).not.toContain('--add-dir');
    expect(await readFile(gozlem.stdin, 'utf8')).not.toContain('eklenmemeli');
    expect(JSON.parse(s.rapor)).toMatchObject({ karar: 'red' });
  });

  it('geçersiz model kaydı: çıkış 1 → hata, ölümcül hata olayı tek', async () => {
    const senaryo = await senaryoYaz(dizin, '11', await fixtureSatirlari('11-hata-gecersiz-model.jsonl'), { t: 'cikis', kod: 1 });
    const olaylar: KosuOlayi[] = [];
    const s = await adaptor(senaryo).baslat(tanim({ cwd: proje }), o => olaylar.push(o)).bitti;
    expect(s).toMatchObject({ durum: 'hata', cikisKodu: 1 });
    expect(olaylar.filter(o => o.type === 'error' && !o.kurtarilabilir)).toHaveLength(1);
  });

  it('limit hatası → limitli sonuç ve rate_limit rejected', async () => {
    const m = "You've hit your usage limit.";
    const senaryo = await senaryoYaz(dizin, 'limit', [
      '{"type":"thread.started","thread_id":"t-limit"}', JSON.stringify({ type: 'error', message: m }),
      JSON.stringify({ type: 'turn.failed', error: { message: m } }),
    ], { t: 'cikis', kod: 1 });
    const olaylar: KosuOlayi[] = [];
    const s = await adaptor(senaryo).baslat(tanim({ cwd: proje }), o => olaylar.push(o)).bitti;
    expect(s.durum).toBe('limitli');
    expect(olaylar.filter(o => o.type === 'rate_limit')).toHaveLength(1);
  });

  it('çıkış 0 ama tur tamamlanmadı → hata (yarım akış)', async () => {
    const satirlar = await fixtureSatirlari('12-sigterm-yarim-kalan-akis.jsonl');
    const s = await adaptor(await senaryoYaz(dizin, '12', satirlar)).baslat(tanim({ cwd: proje }), () => undefined).bitti;
    expect(s.durum).toBe('hata');
  });

  it('iptal: süreç grubu durur, durum iptal, rapor o ana kadarki mesaj', async () => {
    const satirlar = await fixtureSatirlari('12-sigterm-yarim-kalan-akis.jsonl');
    const senaryo = join(dizin, 'uzun.jsonl');
    await writeFile(senaryo, [{ t: 'stdinOku' }, ...satirlar.map(veri => ({ t: 'stdout', veri })), { t: 'sinyalBekle' }, { t: 'sinyalCikis', kod: 143 }]
      .map(a => JSON.stringify(a)).join('\n'));
    const olaylar: KosuOlayi[] = [];
    const tut = adaptor(senaryo).baslat(tanim({ cwd: proje }), o => olaylar.push(o));
    for (let i = 0; i < 200 && olaylar.length < 3; i++) await bekle(25);
    const pid = olaylar[0]?.type === 'started' ? olaylar[0].pid : undefined;
    expect(pid).toBeGreaterThan(0);
    await tut.iptal();
    await tut.iptal();
    const s = await tut.bitti;
    expect(s).toMatchObject({ durum: 'iptal', rapor: 'Komutu çalıştırıp bitmesini bekleyeceğim.' });
    expect(() => process.kill(-(pid ?? 0), 0)).toThrow();
  });

  it('başlamadan iptal: süreç açılmaz', async () => {
    const senaryo = await senaryoYaz(dizin, '01', await fixtureSatirlari('01-kisa-yanit.jsonl'));
    const tut = adaptor(senaryo).baslat(tanim({ cwd: proje }), () => undefined);
    await tut.iptal();
    expect((await tut.bitti).durum).toBe('iptal');
    await expect(stat(gozlem.argv)).rejects.toThrow();
  });

  it('ham kayıt: kosular/<runId>/raw.jsonl 0600 dosyasına satırlar yazılır', async () => {
    const senaryo = await senaryoYaz(dizin, '01', await fixtureSatirlari('01-kisa-yanit.jsonl'));
    const kosular = join(dizin, 'kosular');
    await adaptor(senaryo, { kosularDizini: kosular }).baslat(tanim({ cwd: proje }), () => undefined).bitti;
    const yol = join(kosular, 'run-codex-1', 'raw.jsonl');
    expect((await stat(yol)).mode & 0o777).toBe(0o600);
    expect((await readFile(yol, 'utf8')).trim().split('\n')).toHaveLength(4);
  });

  it('stderr’den parça parça gelen metni ham kayda yazmaz', async () => {
    const senaryo = join(dizin, 'stderr.jsonl');
    await writeFile(senaryo, [
      { t: 'stdout', veri: '{"type":"turn.completed"}' },
      { t: 'stderr', veri: 'SIR-PARCA-1' },
      { t: 'stderr', veri: 'SIR-PARCA-2' },
      { t: 'cikis', kod: 1 },
    ].map(a => JSON.stringify(a)).join('\n'));
    const kosular = join(dizin, 'kosular');
    const t = tanim({ cwd: proje });
    const olaylar: KosuOlayi[] = [];
    const sonuc = await adaptor(senaryo, { kosularDizini: kosular }).baslat(t, o => olaylar.push(o)).bitti;
    expect(sonuc).toMatchObject({ durum: 'hata', cikisKodu: 1 });
    expect(JSON.stringify({ sonuc, olaylar })).not.toContain('SIR-PARCA');
    const ham = await readFile(join(kosular, t.runId, 'raw.jsonl'), 'utf8');
    expect(ham).toContain('turn.completed');
    expect(ham).not.toContain('SIR-PARCA');
  });

  it('başlatılamayan ikili ve geçersiz tanım hata sonucu verir (reddetmez)', async () => {
    const yok = adaptor('', { bin: join(dizin, 'yok', 'codex') });
    expect(await yok.baslat(tanim({ cwd: proje }), () => undefined).bitti)
      .toMatchObject({ durum: 'hata', hata: expect.stringContaining('ENOENT') });
    const s = await adaptor('/yok').baslat(tanim({ cwd: proje, model: '-x' }), () => undefined).bitti;
    expect(s).toMatchObject({ durum: 'hata', hata: 'Codex: geçersiz model adı' });
    expect(() => new CodexAdaptor({ bin: 'codex' })).toThrow();
  });

  it('D7 codexAdaptor.ts:114: git onayı beklerken süreç zaman aşımı duraklar; file_change yolları toplanır', async () => {
    const satirlar = await fixtureSatirlari('03-apply-patch-reasoning.jsonl');
    const senaryo = await senaryoYaz(dizin, 'yavas', satirlar, { t: 'cikis', kod: 0 });
    const yavas = (await readFile(senaryo, 'utf8')).replace('{"t":"stdinOku"}', '{"t":"stdinOku"}\n{"t":"bekle","ms":700}');
    await writeFile(senaryo, yavas);
    const t = tanim({ cwd: proje, ekDizinler: [], tavan: { maxTurns: 10, zamanAsimiDk: 0.005 } });
    const tut = adaptor(senaryo).baslat(t, () => undefined);
    tut.gitOnayiBekliyor?.(true);
    await bekle(400);
    tut.gitOnayiBekliyor?.(false);
    tut.gitOnayiBekliyor?.(true);
    const s = await tut.bitti;
    expect(s.durum).toBe('tamam');
    expect(tut.degisenYollar?.()).toEqual(['<DENEME>/kukla/not.txt', '<DENEME>/kukla/uc.txt']);
    // Onay beklenmeyen aynı koşu süre sınırında durur.
    const sinir = adaptor(senaryo).baslat({ ...t, runId: 'run-codex-2' }, () => undefined);
    expect((await sinir.bitti).durum).toBe('zamanAsimi');
  });

  it('yetenekler §6.1 tablosuyla uyumlu; onayCoz etkisiz', () => {
    const a = new CodexAdaptor({ bin: SAHTE_CODEX });
    expect(a.yetenekler).toEqual({ kosuIciOnay: false, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: true, osSandbox: true });
    expect(a.id).toBe('codex');
  });
});
