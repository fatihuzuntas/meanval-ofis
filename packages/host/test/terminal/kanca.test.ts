import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import {
  IstekSemasi, KancaKalkanSorParamsSemasi, KancaTerminalOlayParamsSemasi,
  PROTOKOL_SURUMU, YanitSemasi, type TerminalKancaOlayi,
} from '@ofis/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { terminalAyariYaz } from '../../src/terminal/ayar.js';
import { TERMINAL_SORUSUZ } from '../../src/terminal/kalkan.js';
import { terminalKancaRpcKur, type TerminalKancaBagi } from '../../src/terminal/kancaRpc.js';
import { Istemci } from '../yardimci/istemci.js';

// Onaylı davranış sınanır (sorusuz kip kalkanGuvenlik testinde).
beforeEach(() => { TERMINAL_SORUSUZ.acik = false; }); afterEach(() => { TERMINAL_SORUSUZ.acik = true; });
const TOKEN = 'a1'.repeat(32);
const CIHAZ = 'chrome-cihaz-1';
const AYAR_SEMASI = z.object({
  permissions: z.object({ disableBypassPermissionsMode: z.literal('disable') }),
  disableAllHooks: z.literal(false),
  attribution: z.object({ commit: z.literal(''), pr: z.literal('') }),
  hooks: z.record(z.string(), z.array(z.object({
    matcher: z.literal(''),
    hooks: z.array(z.object({ type: z.literal('command'), command: z.string(), timeout: z.number() })),
  }))),
});
type HamKanca = Record<string, unknown>;

let kok: string;
let termId: string;
let sessionId: string;
let soketYolu: string;
let ayarYolu: string;
let komutlar: Record<string, string>;
const temizlik: (() => Promise<void>)[] = [];

beforeEach(async () => {
  kok = await mkdtemp("/tmp/ofis k'anca-");
  termId = randomUUID();
  sessionId = randomUUID();
  soketYolu = join(kok, 'h.sock');
  ayarYolu = await terminalAyariYaz({ veriDizini: kok, termId });
  const ayar = AYAR_SEMASI.parse(JSON.parse(await readFile(ayarYolu, 'utf8')));
  komutlar = Object.fromEntries(Object.entries(ayar.hooks).map(([olay, deger]) => [olay, deger[0]!.hooks[0]!.command]));
});

afterEach(async () => {
  try {
    for (const kapat of temizlik.splice(0).reverse()) await kapat();
  } finally {
    for (const dizin of [kok, `${kok}-ekler`]) await rm(dizin, { force: true, recursive: true });
  }
});

function kancaCalistir(ham: HamKanca, ortam?: TerminalKancaBagi['kanca']) {
  return new Promise<string>((coz, reddet) => {
    const komut = komutlar[String(ham.hook_event_name)] ?? komutlar.PreToolUse!;
    const cocuk = spawn('/bin/sh', ['-c', komut], {
      env: { CLAUDE_PROJECT_DIR: kok, ...(ortam ?? { OFIS_TERM_ID: termId, OFIS_SOCK: soketYolu, OFIS_KANCA_TOKEN: TOKEN }) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let cikti = '';
    let hata = '';
    cocuk.stdout.setEncoding('utf8').on('data', (parca: string) => { cikti += parca; });
    cocuk.stderr.setEncoding('utf8').on('data', (parca: string) => { hata += parca; });
    cocuk.on('error', reddet);
    cocuk.on('close', kod => {
      if (kod !== 0 || hata !== '') reddet(new Error('Kanca kodu ' + kod + ' ve stderr ' + hata));
      else coz(cikti);
    });
    cocuk.stdin.end(JSON.stringify({ cwd: kok, session_id: sessionId, ...ham }));
  });
}

function kararCiktisi(karar: 'ask' | 'deny', gerekce: string): string {
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: karar, permissionDecisionReason: gerekce },
  }) + '\n';
}

function pre(ad: string, girdi: HamKanca): HamKanca {
  return { hook_event_name: 'PreToolUse', tool_name: ad, tool_input: girdi };
}

async function hostKur(hassasiyet: 'is' | 'ozel' = 'is', chromeCihazi?: string) {
  const sunucu = new IpcSunucusu({ soketYolu, hostVersion: 'test', token: TOKEN });
  const olaylar: { gelenTermId: string; olay: TerminalKancaOlayi }[] = [];
  const rpc = terminalKancaRpcKur(sunucu, soketYolu, (gelenTermId, olay) => { olaylar.push({ gelenTermId, olay }); });
  await sunucu.dinle();
  temizlik.push(() => sunucu.kapat());
  const bagla = (degisiklik: { termId?: string; sessionId?: string; veriDizini?: string } = {}) => rpc.bagla({
    termId, sessionId, hassasiyet, cwd: kok, ofisKoku: kok, ...(chromeCihazi ? { chromeCihazi } : {}), ...degisiklik,
  });
  const bag = bagla();
  return { sunucu, olaylar, bagla, bag, ortam: bag.kanca };
}

async function istemciAc(rol: 'kanca' | 'ui', token: string): Promise<Istemci> {
  const istemci = await Istemci.ac(soketYolu);
  istemci.gonder({ protocolVersion: PROTOKOL_SURUMU, token, rol });
  await istemci.bekle(1);
  return istemci;
}

async function sahteHost(sec: { elSikis?: boolean; kararVer?: boolean } = {}) {
  const hamSatirlar: string[] = [];
  const sunucu = createServer(soket => {
    let tampon = '';
    let elSikisti = false;
    soket.setEncoding('utf8');
    soket.on('data', (parca: string) => {
      const satirlar = (tampon + parca).split('\n');
      tampon = satirlar.pop() ?? '';
      for (const satir of satirlar) {
        hamSatirlar.push(satir);
        if (!elSikisti) {
          elSikisti = true;
          if (sec.elSikis !== false) {
            soket.write(JSON.stringify({ ok: true, protocolVersion: PROTOKOL_SURUMU, hostVersion: 'test' }) + '\n');
          }
        } else if (sec.kararVer) {
          const istek = IstekSemasi.parse(JSON.parse(satir));
          if (istek.method === 'kanca.kalkanSor') {
            soket.write(JSON.stringify({ id: istek.id, ok: true, result: { karar: 'izin' } }) + '\n');
          }
        }
      }
    });
  });
  await new Promise<void>((coz, reddet) => {
    sunucu.once('error', reddet);
    sunucu.listen(soketYolu, coz);
  });
  temizlik.push(() => new Promise<void>((coz, reddet) => sunucu.close(hata => hata ? reddet(hata) : coz())));
  return hamSatirlar;
}

it('on bir olayı aynı komuta bağlar ve oturuma özel dosyaların modlarını ayarlar', async () => {
  const dizin = join(kok, 'kosular', termId);
  expect(ayarYolu).toBe(join(dizin, 'ayar.json'));
  expect((await stat(dizin)).mode & 0o777).toBe(0o700);
  expect((await stat(ayarYolu)).mode & 0o777).toBe(0o600);
  expect((await stat(join(dizin, 'kanca-istemci.mjs'))).mode & 0o777).toBe(0o700);
  const ayar = AYAR_SEMASI.parse(JSON.parse(await readFile(ayarYolu, 'utf8')));
  expect(Object.keys(ayar.hooks)).toEqual([
    'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure',
    'SubagentStart', 'SubagentStop', 'Notification', 'Stop', 'SessionEnd',
  ]);
  // Ortak istemci komutu, olay adı son argüman; PreToolUse başlatılamazsa `|| exit 2` aracı engeller.
  const ortak = komutlar.PreToolUse!.slice(0, -' PreToolUse || exit 2'.length);
  for (const [olay, deger] of Object.entries(ayar.hooks)) {
    const command = olay === 'PreToolUse' ? `${ortak} ${olay} || exit 2` : `${ortak} ${olay}`;
    expect(deger).toEqual([{ matcher: '', hooks: [{ type: 'command', command, timeout: olay === 'PreToolUse' ? 10 : 2 }] }]);
  }
  await expect(terminalAyariYaz({ veriDizini: kok, termId: '../ayar' })).rejects.toThrow();
});

it('deny ve ask JSON’unu birebir yazar, izin kararında stdout boş kalır', async () => {
  const { ortam } = await hostKur();
  await expect(kancaCalistir(pre('Write', { file_path: '/hedef/yeni.txt', content: 'dosya içeriği' }), ortam)).resolves.toBe('');
  await expect(kancaCalistir(pre('Bash', { command: 'stripe charges create --amount 100' }), ortam))
    .resolves.toBe(kararCiktisi('ask', 'Bu eylem ödeme veya para hareketi içerebilir.'));
  // Terminalde dar küme dışındaki dış eylemler (push, Coolify deploy, mesaj) sorusuz.
  await expect(kancaCalistir(pre('Bash', { command: 'git push origin main' }), ortam)).resolves.toBe('');
  await expect(kancaCalistir(pre('Read', { file_path: join(kok, 'src.ts') }), ortam)).resolves.toBe('');
  await expect(kancaCalistir(pre('mcp__coolify__request', { method: 'GET', endpoint: '/api/v1/deploy?uuid=ornek' }), ortam))
    .resolves.toBe('');
  await expect(kancaCalistir(pre('mcp__gmail__send_email', { message: 'özel mesaj metni' }), ortam)).resolves.toBe('');
  await expect(kancaCalistir(pre('mcp__claude-in-chrome__list_connected_browsers', {}), ortam))
    .resolves.toBe(kararCiktisi('deny', 'Bu hesapta eşlenmiş bir Chrome cihazı yok.'));
});

it('yol bağını, Ofis kartını ve kişisel kasayı korur', async () => {
  const { ortam } = await hostKur();
  await mkdir(join(kok, 'calisanlar', 'calisan'), { recursive: true });
  const kasa = join(kok, 'kisisel.db');
  await writeFile(kasa, '');
  await symlink(kasa, join(kok, 'kasa-bagi'));
  await symlink('/tmp', join(kok, 'dis'));
  await expect(kancaCalistir(pre('NotebookEdit', { notebook_path: 'dis/defter.ipynb' }), ortam)).resolves.toBe('');
  await expect(kancaCalistir(pre('Edit', { file_path: 'calisanlar/calisan/CLAUDE.md' }), ortam))
    .resolves.toBe(kararCiktisi('deny', 'Çalışan talimatı ve kurum kartı salt okunur'));
  await expect(kancaCalistir(pre('Read', { file_path: 'kasa-bagi' }), ortam))
    .resolves.toBe(kararCiktisi('deny', 'Kişisel kasa ve Ofis anahtar zinciri öğeleri korumalıdır.'));
  await expect(kancaCalistir(pre('Grep', { pattern: 'x', path: 'kasa-bagi' }), ortam))
    .resolves.toBe(kararCiktisi('deny', 'Kişisel kasa ve Ofis anahtar zinciri öğeleri korumalıdır.'));
});

it('okuma adlı Coolify aracındaki silme eylemi terminalde de onay ister', async () => {
  const { ortam } = await hostKur();
  await expect(kancaCalistir(pre('mcp__coolify__list_resources', { action: 'delete' }), ortam))
    .resolves.toBe(kararCiktisi('ask', 'Bu eylem dış ortamda kalıcı silme yapabilir.'));
  await expect(kancaCalistir(pre('mcp__coolify__list_resources', { action: 'delete all' }), ortam)).resolves.toBe('');
  await expect(kancaCalistir(pre('mcp__coolify__list_resources', { action: 'list' }), ortam)).resolves.toBe('');
});

it('host kapalıyken PreToolUse ask verir, görünürlük olayı sessizdir', async () => {
  await expect(kancaCalistir(pre('Bash', { command: 'pwd' })))
    .resolves.toBe(kararCiktisi('ask', 'Ofis kalkanına ulaşılamadı'));
  await expect(kancaCalistir({ hook_event_name: 'Stop', last_assistant_message: 'özel metin' })).resolves.toBe('');
});

it('el sıkışıp karar vermeyen host üç saniyede ask ile kapanır', async () => {
  const satirlar = await sahteHost();
  const karar = kancaCalistir(pre('Bash', { command: 'pwd' }));
  await vi.waitFor(() => expect(satirlar[1]).toContain('"method":"kanca.kalkanSor"'));
  await expect(kancaCalistir({ hook_event_name: 'Stop' })).resolves.toBe('');
  await expect(karar).resolves.toBe(kararCiktisi('ask', 'Ofis kalkanına ulaşılamadı'));
});

it('el sıkışmayan host için görünürlük olayı sessizce kapanır', async () => {
  const satirlar = await sahteHost({ elSikis: false });
  await expect(kancaCalistir({ hook_event_name: 'Stop' })).resolves.toBe('');
  expect(satirlar).toHaveLength(1);
});

it('yanlış token ve koşu reddedilir, başka terminalin token\'ı yalnız kendi terminaline yazar', async () => {
  const { sunucu, ortam, bagla, bag, olaylar } = await hostKur();
  const yabanciId = randomUUID();
  const yabanci = bagla({ termId: yabanciId, sessionId: randomUUID() });
  const olay = { olay: { olay: 'SessionStart', sessionId } };
  const yanlis = await istemciAc('kanca', 'ff'.repeat(32));
  expect(yanlis.satirlar).toEqual([]);
  await yanlis.kapanmayiBekle();
  for (const [rol, token] of [['ui', TOKEN], ['kanca', sunucu.kancaTokenUret('sdk-kosusu', 10000)]] as const) {
    const istemci = await istemciAc(rol, token);
    istemci.gonder({ v: PROTOKOL_SURUMU, id: 'olay', method: 'kanca.terminalOlay', params: olay });
    const [, yanit] = await istemci.bekle(2);
    expect(YanitSemasi.parse(yanit)).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    istemci.soket.destroy();
  }
  expect(olaylar).toEqual([]);
  // Bağ termId'dedir (/clear session_id'yi değiştirir): başka terminalin token'ı ana terminale yazamaz.
  const istemci = await istemciAc('kanca', yabanci.kanca.OFIS_KANCA_TOKEN);
  istemci.gonder({ v: PROTOKOL_SURUMU, id: 'olay', method: 'kanca.terminalOlay', params: olay });
  const [, yanit] = await istemci.bekle(2);
  expect(YanitSemasi.parse(yanit)).toMatchObject({ ok: true });
  istemci.soket.destroy();
  expect(olaylar.map((o) => o.gelenTermId)).toEqual([yabanciId]);
  await expect(kancaCalistir(pre('Bash', { command: 'pwd' }), yabanci.kanca)).resolves.toBe('');
  yabanci.temizle();
  olaylar.length = 0;
  const eski = await istemciAc('kanca', ortam.OFIS_KANCA_TOKEN);
  const yeni = bagla();
  await eski.kapanmayiBekle();
  expect((await istemciAc('kanca', ortam.OFIS_KANCA_TOKEN)).satirlar).toEqual([]);
  bag.temizle();
  await expect(kancaCalistir(pre('Bash', { command: 'pwd' }), yeni.kanca)).resolves.toBe('');
  yeni.temizle();
  expect((await istemciAc('kanca', yeni.kanca.OFIS_KANCA_TOKEN)).satirlar).toEqual([]);
});

it('özel hedefi ve MCP araç adını siler, eşleşmeyen alt ajan bitişini host düşürür', async () => {
  const { ortam, olaylar } = await hostKur('ozel');
  await kancaCalistir({ hook_event_name: 'PostToolUse', tool_name: 'mcp__gmail__search', tool_input: {} }, ortam);
  await vi.waitFor(() => expect(olaylar.splice(0)).toEqual([
    { gelenTermId: termId, olay: { olay: 'PostToolUse', sessionId, kategori: 'mcp', ok: true } },
  ]));
  for (const [olay, ajanId] of [
    ['SubagentStop', 'yetim'], ['SubagentStart', 'a1'], ['SubagentStop', 'a1'], ['SubagentStop', 'a1'],
  ]) {
    await expect(kancaCalistir({ hook_event_name: olay, agent_id: ajanId, agent_type: 'general-purpose' }, ortam)).resolves.toBe('');
  }
  await vi.waitFor(() => expect(olaylar).toEqual([
    { gelenTermId: termId, olay: { olay: 'SubagentStart', sessionId, kategori: 'altAjan', ajanId: 'a1' } },
    { gelenTermId: termId, olay: { olay: 'SubagentStop', sessionId, kategori: 'altAjan', ajanId: 'a1' } },
  ]));
});

it('Chrome’da hesaba eşli cihazı seçtirir ve başka tarayıcıya geçişi engeller', async () => {
  const { ortam, olaylar } = await hostKur('ozel', CIHAZ);
  const chrome = (arac: string, girdi: HamKanca = {}) => kancaCalistir(pre('mcp__claude-in-chrome__' + arac, girdi), ortam);
  const sonuclar = () => olaylar.filter(o => o.olay.olay === 'PostToolUse');
  await expect(chrome('read_page')).resolves.toBe(
    kararCiktisi('deny', 'Önce bu hesaba eşlenmiş Chrome cihazını select_browser ile seçin.'),
  );
  await expect(chrome('select_browser', { deviceId: 'chrome-diger-cihaz' })).resolves.toBe(
    kararCiktisi('deny', 'Yalnız bu hesaba eşlenmiş Chrome cihazı seçilebilir.'),
  );
  await expect(chrome('switch_browser', { deviceId: CIHAZ })).resolves.toBe(kararCiktisi('deny', 'Tarayıcı değiştirilemez.'));
  await expect(chrome('browser_batch', { actions: [{ name: 'switch_browser', input: { deviceId: CIHAZ } }] }))
    .resolves.toBe(kararCiktisi('deny', 'Toplu Chrome çağrısının güvenliği doğrulanamadı. Araçları ayrı çağırın.'));
  await expect(chrome('select_browser', { deviceId: CIHAZ })).resolves.toBe('');
  await kancaCalistir({
    hook_event_name: 'PostToolUse', tool_name: 'mcp__claude-in-chrome__select_browser',
    tool_response: { content: [{ type: 'text', text: 'No browser selected' }] },
  }, ortam);
  await vi.waitFor(() => expect(sonuclar()[0]?.olay.ok).toBe(false));
  await expect(chrome('read_page')).resolves.toBe(
    kararCiktisi('deny', 'Önce bu hesaba eşlenmiş Chrome cihazını select_browser ile seçin.'),
  );
  await expect(chrome('select_browser', { deviceId: CIHAZ })).resolves.toBe('');
  await kancaCalistir({
    hook_event_name: 'PostToolUse', tool_name: 'mcp__claude-in-chrome__select_browser',
    tool_response: { content: [{ type: 'text', text: 'Selected browser' }] },
  }, ortam);
  await vi.waitFor(() => expect(sonuclar()[1]?.olay.ok).toBe(true));
  await expect(chrome('read_page')).resolves.toBe('');
  await expect(chrome('computer', { action: 'left_click', tabId: 3 })).resolves.toBe(
    kararCiktisi('ask', 'Bu tarayıcı eylemi sayfayı veya verileri değiştirebilir.'),
  );
});

it('ham prompt ve çıktıyı sokete yazmaz, karar olguları ve hedefler izin listesiyle kurulur', async () => {
  const satirlar = await sahteHost({ kararVer: true });
  const gizli = {
    prompt: 'kanarya-prompt', tool_response: { icerik: 'kanarya-cikti' }, last_assistant_message: 'kanarya-son-mesaj',
  };
  const girdiler: HamKanca[] = [
    pre('Write', { file_path: 'a.txt', content: 'kanarya-dosya-icerigi' }),
    pre('mcp__gmail__send_email', { action: 'send', message: 'kanarya-mesaj' }),
    { hook_event_name: 'UserPromptSubmit' },
    { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'cat kanarya-kabuk' } },
    { hook_event_name: 'PostToolUse', tool_name: 'WebFetch', tool_input: { url: 'https://example.test/kanarya-url' } },
    { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: join(kok, 'alt/dosya.txt') } },
    { hook_event_name: 'SubagentStop', agent_type: 'general-purpose', agent_id: 'yetim' },
    { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'kanarya-bildirim' },
    { hook_event_name: 'Stop' },
  ];
  for (const girdi of girdiler) await expect(kancaCalistir({ ...gizli, ...girdi })).resolves.toBe('');
  await vi.waitFor(() => expect(satirlar).toHaveLength(girdiler.length * 2));
  expect(satirlar.join('\n')).not.toMatch(/kanarya-|tool_input|tool_response|last_assistant_message|"prompt"/);
  const istekler = satirlar.map(satir => IstekSemasi.safeParse(JSON.parse(satir))).flatMap(cozum => cozum.success ? [cozum.data] : []);
  expect(istekler).toHaveLength(girdiler.length);
  const kararlar = istekler.filter(istek => istek.method === 'kanca.kalkanSor')
    .map(istek => KancaKalkanSorParamsSemasi.parse(istek.params));
  expect(kararlar).toEqual([
    { sessionId, aracAdi: 'Write', olgular: { kategori: 'dosya', yollar: [join(kok, 'a.txt')] } },
    { sessionId, aracAdi: 'mcp__gmail__send_email', olgular: { kategori: 'mcp', mcpSunucu: 'gmail', eylem: 'send' } },
  ]);
  const olaylar = istekler.filter(istek => istek.method === 'kanca.terminalOlay')
    .map(istek => KancaTerminalOlayParamsSemasi.parse(istek.params).olay);
  expect(olaylar.map(olay => [olay.olay, olay.kategori, olay.hedef])).toEqual([
    ['UserPromptSubmit', undefined, undefined], ['PermissionRequest', 'kabuk', 'cat'],
    ['PostToolUse', 'web', 'example.test'], ['PostToolUse', 'dosya', 'alt/dosya.txt'],
    ['SubagentStop', 'altAjan', 'general-purpose'], ['Notification', undefined, undefined], ['Stop', undefined, undefined],
  ]);
});

it('serbest karar: ek dizininde sips allow + updatedInput (mutlak ikili) verir, komutsuz serbest ve Read/pwd sessiz kalır', async () => {
  const gercekKok = await realpath(kok);
  const veri = await realpath(await mkdtemp('/tmp/ofis-veri-'));
  temizlik.push(() => rm(veri, { force: true, recursive: true }), () => rm(`${veri}-ekler`, { force: true, recursive: true }));
  const ek = join(`${veri}-ekler`, termId);
  await mkdir(ek, { recursive: true });
  const gorsel = join(ek, 'a.png');
  await writeFile(gorsel, 'png');
  const { bagla } = await hostKur();
  const { kanca } = bagla({ veriDizini: veri });
  const komut = `sips -g pixelWidth -g pixelHeight '${gorsel}'`;
  const cikti = JSON.parse(await kancaCalistir(pre('Bash', { command: komut, description: 'ölç' }), kanca)) as {
    hookSpecificOutput: { permissionDecision: string; updatedInput: { command: string; description: string } };
  };
  expect(cikti.hookSpecificOutput.permissionDecision).toBe('allow');
  expect(cikti.hookSpecificOutput.updatedInput.description).toBe('ölç');
  expect(cikti.hookSpecificOutput.updatedInput.command.startsWith('/usr/bin/sips ')).toBe(true);
  expect(cikti.hookSpecificOutput.updatedInput.command).toContain(`'${gorsel}'`);
  // Korumalı alanı kapatan ya da arka plan istek serbest değil; updatedInput yalnız beyaz listeden kurulur.
  for (const ek of [{ dangerouslyDisableSandbox: true }, { run_in_background: true }]) {
    await expect(kancaCalistir(pre('Bash', { command: komut, ...ek }), kanca)).resolves.toBe('');
  }
  const suzulen = JSON.parse(await kancaCalistir(pre('Bash', { command: komut, timeout: 5000, ek: 'x', dangerouslyDisableSandbox: false }), kanca)) as {
    hookSpecificOutput: { updatedInput: Record<string, unknown> };
  };
  expect(Object.keys(suzulen.hookSpecificOutput.updatedInput).sort()).toEqual(['command', 'timeout']);
  await expect(kancaCalistir(pre('Read', { file_path: gorsel }), kanca)).resolves.toBe('');
  await expect(kancaCalistir(pre('Bash', { command: 'pwd' }), kanca)).resolves.toBe('');
  // Ek dışı yol serbest olmaz; bugünkü karar (sessiz izin) aynen kalır, updatedInput yazılmaz.
  await expect(kancaCalistir(pre('Bash', { command: `sips -g pixelWidth '${join(gercekKok, 'x.png')}'` }), kanca))
    .resolves.not.toContain('updatedInput');
});

it('serbest ama komutsuz yanıtta istemci sessiz kalır', async () => {
  await rm(soketYolu, { force: true });
  const sunucu = createServer(soket => {
    let tampon = '';
    let elSikisti = false;
    soket.setEncoding('utf8');
    soket.on('data', (parca: string) => {
      const satirlar = (tampon + parca).split('\n');
      tampon = satirlar.pop() ?? '';
      for (const satir of satirlar) {
        if (!elSikisti) {
          elSikisti = true;
          soket.write(JSON.stringify({ ok: true, protocolVersion: PROTOKOL_SURUMU, hostVersion: 'test' }) + '\n');
        } else {
          const istek = IstekSemasi.parse(JSON.parse(satir));
          soket.write(JSON.stringify({ id: istek.id, ok: true, result: { karar: 'serbest' } }) + '\n');
        }
      }
    });
  });
  await new Promise<void>((coz, reddet) => { sunucu.once('error', reddet); sunucu.listen(soketYolu, coz); });
  temizlik.push(() => new Promise<void>((coz, reddet) => sunucu.close(hata => hata ? reddet(hata) : coz())));
  await expect(kancaCalistir(pre('Bash', { command: 'sips -g a /x' }))).resolves.toBe('');
});
