import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as bekle } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HesapDurumuSemasi,
  KosuOlayiSemasi,
  KosuSonucuSemasi,
  type KosuOlayi,
  type KosuTanimi,
} from '@ofis/contracts';
import { AgyAdaptor, AGY_KAPALI_KOMUTLAR } from '../../../src/adapters/agy/index.js';

const SAHTE_AGY = fileURLToPath(new URL('../../../../../tools/sahte-cli/bin/agy', import.meta.url));
const FIXTURE_DIZINI = fileURLToPath(new URL('../../../../../fixtures/providers/agy/', import.meta.url));
const UZUN_SURER = fileURLToPath(new URL('../../../../../tools/sahte-cli/senaryolar/uzun-surer.jsonl', import.meta.url));
const SIR = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ';

let dizin: string;
let projeDizini: string;
let ayarDizini: string;
let kosularDizini: string;

beforeEach(async () => {
  dizin = await mkdtemp(join(tmpdir(), 'agy-adaptor-test-'));
  projeDizini = join(dizin, 'proje');
  ayarDizini = join(dizin, 'ayarlar');
  kosularDizini = join(dizin, 'kosular');
  await mkdir(projeDizini, { recursive: true });
});

afterEach(async () => {
  await rm(dizin, { recursive: true, force: true });
});

/** Gerçek S3 fixture'ını sahte-cli JSONL senaryosuna dönüştürür. */
async function fixtureSenaryosuYaz(fixtureAdi: string, cikisKodu = 0, stdinOku = true): Promise<string> {
  const icerik = await readFile(join(FIXTURE_DIZINI, fixtureAdi), 'utf8');
  const adimlar: string[] = [];
  if (stdinOku) adimlar.push(JSON.stringify({ t: 'stdinOku' }));
  for (const satir of icerik.split('\n')) {
    if (satir.trim().length > 0) adimlar.push(JSON.stringify({ t: 'stdout', veri: satir }));
  }
  adimlar.push(JSON.stringify({ t: 'cikis', kod: cikisKodu }));
  const yol = join(dizin, `senaryo-${fixtureAdi}`);
  await writeFile(yol, `${adimlar.join('\n')}\n`);
  return yol;
}

function kosuTanimi(ek: Partial<KosuTanimi> = {}): KosuTanimi {
  return {
    runId: 'run-agy-e2e',
    calisanId: 'c-agy',
    hesapId: 'agy-ana',
    cwd: projeDizini,
    ekDizinler: [],
    model: 'gemini-4-hydrogen-low',
    erisim: 'tam',
    kalkan: true,
    prompt: 'topla.mjs düzelt ve test et',
    ekTalimat: 'Ofis kuralları burada.',
    tavan: { maxTurns: 8, zamanAsimiDk: 2 },
    ...ek,
  };
}

function grupCanliMi(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

describe('AgyAdaptor (sahte-cli agy ikilisiyle)', () => {
  it('araçsız isteği ikili çözülmeden ve kayıt açılmadan reddeder', async () => {
    const adaptor = new AgyAdaptor({ runtime: { binler: {} }, ayarDizini, kosularDizini });
    const olaylar: KosuOlayi[] = [];
    expect(await adaptor.baslat(kosuTanimi({ erisim: 'aracsiz' }), o => olaylar.push(o)).bitti)
      .toMatchObject({ durum: 'hata', hata: expect.stringContaining('araçsız') });
    expect(olaylar).toMatchObject([{ type: 'error', mesaj: expect.stringContaining('araçsız') }]);
    expect(await readdir(dizin)).toEqual(['proje']);
  });
  it('e2e akışı: --settings oluşur/silinir, CLAUDE.md gömülür, ortam temizdir, raw.jsonl yazılır', async () => {
    await writeFile(join(projeDizini, 'CLAUDE.md'), 'PROJE-CLAUDE-KURALI\n');
    await writeFile(join(projeDizini, 'AGENTS.md'), 'PROJE-AGENTS-OTOMATIK\n');

    const senaryo = await fixtureSenaryosuYaz('e2e.jsonl');
    const argvDosyasi = join(dizin, 'argv.json');
    const stdinDosyasi = join(dizin, 'stdin.jsonl');
    const envDosyasi = join(dizin, 'env.json');

    const adaptor = new AgyAdaptor({
      runtime: { binler: { agy: SAHTE_AGY } },
      ayarDizini,
      kosularDizini,
      kosuOrtami: t => ({
        kanca: { OFIS_RUN_ID: t.runId, OFIS_SOCK: '/ofis.sock', OFIS_KANCA_TOKEN: 'sahte', gitKancaDizini: '/git-kanca' },
      }),
      kaynakOrtam: {
        PATH: process.env['PATH'],
        GEMINI_API_KEY: 'gizli-gemini',
        GOOGLE_API_KEY: 'gizli-google',
        ANTHROPIC_API_KEY: 'gizli-anthropic',
      },
      ortam: {
        ek: {
          SAHTE_SENARYO: senaryo,
          SAHTE_ARGV_DOSYASI: argvDosyasi,
          SAHTE_STDIN_DOSYASI: stdinDosyasi,
          SAHTE_ENV_DOSYASI: envDosyasi,
        },
      },
    });

    expect(adaptor.id).toBe('agy');
    expect(adaptor.yetenekler.kapaliKomutlar).toEqual(AGY_KAPALI_KOMUTLAR);

    const olaylar: KosuOlayi[] = [];
    const tutamac = adaptor.baslat(kosuTanimi(), o => olaylar.push(o));
    tutamac.onayCoz('yok', true); // no-op güvenli
    const sonuc = await tutamac.bitti;

    expect(KosuSonucuSemasi.safeParse(sonuc).success).toBe(true);
    expect(sonuc).toMatchObject({
      durum: 'tamam',
      cikisKodu: 0,
      sessionId: '552b3e22-30ec-4e81-8317-2defffb1437b',
      reddedilenler: [],
      kullanim: { in: 21170, out: 761, cache: 36710 },
    });
    expect(sonuc.rapor).toContain('4260c80');

    for (const o of olaylar) {
      expect(KosuOlayiSemasi.safeParse(o).success).toBe(true);
      expect(o.provider).toBe('agy');
    }

    // Argümanlar ve stdin denetimi
    const argv = JSON.parse(await readFile(argvDosyasi, 'utf8')) as string[];
    expect(argv.slice(0, 6)).toEqual(['-p', '', '--output-format', 'stream-json', '--input-format', 'stream-json']);
    expect(argv).toContain('--settings');
    expect(argv.join(' ')).not.toContain('PROJE-CLAUDE-KURALI');

    const stdinHam = await readFile(stdinDosyasi, 'utf8');
    const stdinObj = JSON.parse(stdinHam.trim()) as { event: string; message: { content: string } };
    expect(stdinObj.event).toBe('user');
    expect(stdinObj.message.content).toContain('PROJE-CLAUDE-KURALI');
    expect(stdinObj.message.content).not.toContain('PROJE-AGENTS-OTOMATIK');
    expect(stdinObj.message.content).toContain(projeDizini);
    expect(stdinObj.message.content).toContain('topla.mjs düzelt ve test et');

    // Ortam temizliği: API anahtarları sızmadı
    const envAdlari = JSON.parse(await readFile(envDosyasi, 'utf8')) as string[];
    expect(envAdlari).toEqual(expect.arrayContaining(['OFIS_RUN_ID', 'OFIS_SOCK', 'OFIS_KANCA_TOKEN', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']));
    for (const yasak of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY']) {
      expect(envAdlari).not.toContain(yasak);
    }

    // Koşu bittiğinde oturumluk --settings dosyası temizlenmiş olmalı.
    expect(await readdir(ayarDizini)).toEqual([]);

    // Ham kayıt yazılmış olmalı.
    const ham = await readFile(join(kosularDizini, 'run-agy-e2e', 'raw.jsonl'), 'utf8');
    expect(ham.trim().split('\n').length).toBeGreaterThan(10);
  });

  it('kalkan kapalı tam erişimde MCP iznini --settings ile geçirir ve dosyayı siler', async () => {
    const senaryo = await fixtureSenaryosuYaz('ag.jsonl');
    const argvDosyasi = join(dizin, 'argv-kalkansiz.json');
    let ayarYolu: string | undefined;
    let icerik: unknown;
    const adaptor = new AgyAdaptor({
      runtime: { binler: { agy: SAHTE_AGY } },
      ayarDizini,
      kaynakOrtam: { PATH: process.env['PATH'] },
      ortam: { ek: { SAHTE_SENARYO: senaryo, SAHTE_ARGV_DOSYASI: argvDosyasi } },
      onBasla: () => {
        const [dosya] = readdirSync(ayarDizini);
        if (dosya !== undefined) {
          ayarYolu = join(ayarDizini, dosya);
          icerik = JSON.parse(readFileSync(ayarYolu, 'utf8'));
        }
      },
    });
    const sonuc = await adaptor.baslat(kosuTanimi({ kalkan: false }), () => undefined).bitti;
    expect(sonuc.durum).toBe('tamam');
    const argv = JSON.parse(await readFile(argvDosyasi, 'utf8')) as string[];
    expect(argv).toContain('--settings');
    expect(argv[argv.indexOf('--settings') + 1]).toBe(ayarYolu);
    expect(icerik).toEqual({ permissions: { allow: ['mcp(*)'], ask: [] } });
    expect(await readdir(ayarDizini)).toEqual([]);
  });

  it('kalkan kapalı salt-okunur erişimde --settings geçmez', async () => {
    const senaryo = await fixtureSenaryosuYaz('ag.jsonl');
    const argvDosyasi = join(dizin, 'argv-kalkansiz.json');
    const adaptor = new AgyAdaptor({
      runtime: { binler: { agy: SAHTE_AGY } },
      kaynakOrtam: { PATH: process.env['PATH'] },
      ortam: { ek: { SAHTE_SENARYO: senaryo, SAHTE_ARGV_DOSYASI: argvDosyasi } },
    });
    const sonuc = await adaptor.baslat(kosuTanimi({ kalkan: false, erisim: 'salt-okunur' }), () => undefined).bitti;
    expect(sonuc.durum).toBe('tamam');
    const argv = JSON.parse(await readFile(argvDosyasi, 'utf8')) as string[];
    expect(argv).not.toContain('--settings');
  });

  it('S3 ret denetimi: çıkış 0 + SUCCESS olsa da denied_actions varsa durum hata ve reddedilenler dolu', async () => {
    const senaryo = await fixtureSenaryosuYaz('mix.jsonl', 0);
    const adaptor = new AgyAdaptor({
      runtime: { binler: { agy: SAHTE_AGY } },
      kaynakOrtam: { PATH: process.env['PATH'] },
      ortam: { ek: { SAHTE_SENARYO: senaryo } },
    });
    const olaylar: KosuOlayi[] = [];
    const sonuc = await adaptor.baslat(kosuTanimi({ runId: 'run-mix' }), o => olaylar.push(o)).bitti;

    expect(KosuSonucuSemasi.safeParse(sonuc).success).toBe(true);
    expect(sonuc.cikisKodu).toBe(0);
    expect(sonuc.durum).toBe('hata');
    expect(sonuc.reddedilenler).toContain('run_command:date');
    expect(sonuc.reddedilenler).toContain('run_command:echo SELAM');
    expect(sonuc.reddedilenler).toContain('command:Bash');

    const retOlayiIdx = olaylar.findIndex(o => o.type === 'error' && o.kod === 'izin_reddedildi');
    const doneIdx = olaylar.findIndex(o => o.type === 'done');
    expect(retOlayiIdx).toBeGreaterThan(-1);
    expect(doneIdx).toBeGreaterThan(retOlayiIdx);
  });

  it('print_timeout (çıkış 3) durum: zamanAsimi döner', async () => {
    const senaryo = await fixtureSenaryosuYaz('to.jsonl', 3);
    const adaptor = new AgyAdaptor({
      runtime: { binler: { agy: SAHTE_AGY } },
      kaynakOrtam: { PATH: process.env['PATH'] },
      ortam: { ek: { SAHTE_SENARYO: senaryo } },
    });
    const sonuc = await adaptor.baslat(kosuTanimi({ runId: 'run-to' }), () => undefined).bitti;
    expect(sonuc.durum).toBe('zamanAsimi');
    expect(sonuc.cikisKodu).toBe(3);
  });

  it('resume: --conversation ile devam eder ve cont.jsonl akışını tamamlar', async () => {
    const senaryo = await fixtureSenaryosuYaz('cont.jsonl');
    const argvDosyasi = join(dizin, 'argv-resume.json');
    const adaptor = new AgyAdaptor({
      runtime: { binler: { agy: SAHTE_AGY } },
      kaynakOrtam: { PATH: process.env['PATH'] },
      ortam: { ek: { SAHTE_SENARYO: senaryo, SAHTE_ARGV_DOSYASI: argvDosyasi } },
    });
    const sonuc = await adaptor.baslat(
      kosuTanimi({ runId: 'run-cont', resumeSessionId: '3e3e280b-a2c4-4add-827e-8c5f40d7ea90' }),
      () => undefined,
    ).bitti;
    expect(sonuc).toMatchObject({
      durum: 'tamam',
      sessionId: '3e3e280b-a2c4-4add-827e-8c5f40d7ea90',
    });
    expect(sonuc.rapor).toContain('git commit -am topla');
    const argv = JSON.parse(await readFile(argvDosyasi, 'utf8')) as string[];
    expect(argv).toContain('--conversation');
    expect(argv[argv.indexOf('--conversation') + 1]).toBe('3e3e280b-a2c4-4add-827e-8c5f40d7ea90');
  });

  it('iptal: çalışan süreç grubunu sonlandırır, artık süreç ve ayar dosyası bırakmaz', async () => {
    let baslayanPid: number | undefined;
    const adaptor = new AgyAdaptor({
      runtime: { binler: { agy: SAHTE_AGY } },
      ayarDizini,
      kaynakOrtam: { PATH: process.env['PATH'] },
      ortam: { ek: { SAHTE_SENARYO: UZUN_SURER } },
      onBasla: k => { baslayanPid = k.pid; },
    });
    const tutamac = adaptor.baslat(kosuTanimi({ runId: 'run-iptal' }), () => undefined);
    for (let i = 0; i < 80 && baslayanPid === undefined; i++) await bekle(25);
    expect(baslayanPid).toBeGreaterThan(0);

    await tutamac.iptal();
    const sonuc = await tutamac.bitti;
    expect(sonuc.durum).toBe('iptal');
    await tutamac.iptal(); // ikinci çağrı güvenli

    for (let i = 0; i < 40 && grupCanliMi(baslayanPid!); i++) {
      await bekle(50);
    }
    expect(grupCanliMi(baslayanPid!)).toBe(false);
    expect(await readdir(ayarDizini)).toEqual([]);
  });

  it('akışta geçen sırlar olaylardan, rapordan ve raw.jsonl kaydından redakte edilir', async () => {
    const senaryo = join(dizin, 'sir.jsonl');
    const satirlar = [
      JSON.stringify({ t: 'stdout', veri: JSON.stringify({ event: 'init', conversation_id: 'c-sir', init: {} }) }),
      JSON.stringify({
        t: 'stdout',
        veri: JSON.stringify({
          event: 'result',
          result: { conversation_id: 'c-sir', status: 'SUCCESS', response: `anahtar: ${SIR}` },
        }),
      }),
      JSON.stringify({ t: 'cikis', kod: 0 }),
    ];
    await writeFile(senaryo, `${satirlar.join('\n')}\n`);

    const adaptor = new AgyAdaptor({
      runtime: { binler: { agy: SAHTE_AGY } },
      kosularDizini,
      kaynakOrtam: { PATH: process.env['PATH'] },
      ortam: { ek: { SAHTE_SENARYO: senaryo } },
    });
    const olaylar: KosuOlayi[] = [];
    const sonuc = await adaptor.baslat(kosuTanimi({ runId: 'run-sir' }), o => olaylar.push(o)).bitti;
    expect(sonuc.durum).toBe('tamam');
    expect(sonuc.rapor).not.toContain(SIR);
    expect(JSON.stringify(olaylar)).not.toContain(SIR);
    const ham = await readFile(join(kosularDizini, 'run-sir', 'raw.jsonl'), 'utf8');
    expect(ham).not.toContain(SIR);
  });

  it('yokla() tokensız çalışır: hazir/oturumYok/kurulumYok; /usage yanıtı yoksa kota bilinmiyor', async () => {
    const hazirSenaryo = join(dizin, 'yokla-hazir.jsonl');
    await writeFile(
      hazirSenaryo,
      [
        JSON.stringify({ t: 'stdout', veri: 'agy 1.5.14' }),
        JSON.stringify({ t: 'stdout', veri: 'gemini-4-hydrogen-low' }),
        JSON.stringify({ t: 'stdout', veri: 'gemini-4-neon-high' }),
        JSON.stringify({ t: 'cikis', kod: 0 }),
      ].join('\n'),
    );

    const hazir = await new AgyAdaptor({
      runtime: { binler: { agy: SAHTE_AGY } },
      kaynakOrtam: { PATH: process.env['PATH'] },
      ortam: { ek: { SAHTE_SENARYO: hazirSenaryo } },
    }).yokla('agy-ana');
    expect(HesapDurumuSemasi.safeParse(hazir).success).toBe(true);
    expect(hazir).toMatchObject({ hesapId: 'agy-ana', durum: 'hazir', surum: '1.5.14' });
    expect(hazir.kotaYuzdesi).toBeUndefined();
    expect(hazir.not).toContain('kota: bilinmiyor');
    // models + /usage + /credits aynı argv dosyasına paralel yazar; çağrı kümesi agy/kota.test.ts'te doğrulanır.

    const oturumYokSenaryo = join(dizin, 'yokla-oturum.jsonl');
    await writeFile(
      oturumYokSenaryo,
      [JSON.stringify({ t: 'stderr', veri: 'Error: not logged in' }), JSON.stringify({ t: 'cikis', kod: 1 })].join('\n'),
    );
    const oturumYok = await new AgyAdaptor({
      runtime: { binler: { agy: SAHTE_AGY } },
      kaynakOrtam: { PATH: process.env['PATH'] },
      ortam: { ek: { SAHTE_SENARYO: oturumYokSenaryo } },
    }).yokla('agy-ana');
    expect(oturumYok.durum).toBe('oturumYok');
    expect(oturumYok.kotaYuzdesi).toBeUndefined();

    const kurulumYok = await new AgyAdaptor({ runtime: { binler: { agy: null } } }).yokla('agy-ana');
    expect(kurulumYok.durum).toBe('kurulumYok');
    expect(kurulumYok.kotaYuzdesi).toBeUndefined();
  });
});
