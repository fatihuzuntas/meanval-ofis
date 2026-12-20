// Kanca istemcisi hata yolu (astra 2), Bash cwd taşıma (astra 7), kalkanSor sahne olayı (E2E 1),
// açıklamanın hiçbir olayda gitmemesi (test-bulgu-1) ve Bash dışı kabuk araçları (guvenlik-1).
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  IstekSemasi, KancaKalkanSorParamsSemasi, KancaTerminalOlayParamsSemasi, PROTOKOL_SURUMU, type TerminalKancaOlayi,
} from '@ofis/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { terminalAyariYaz } from '../../src/terminal/ayar.js';
import { TERMINAL_KOK_DISI_SERBEST } from '../../src/terminal/kalkan.js';
import { komutAdi, terminalKancaRpcKur } from '../../src/terminal/kancaRpc.js';

const TOKEN = 'b2'.repeat(32);
const COZULEMEDI = 'Ofis kalkanı isteği çözemedi';
const KomutSemasi = z.object({
  hooks: z.record(z.string(), z.array(z.object({ hooks: z.array(z.object({ command: z.string() })) }))),
});

let kok: string;
let termId: string;
let sessionId: string;
let soketYolu: string;
let komutlar: Record<string, string>;
const temizlik: (() => Promise<void>)[] = [];

beforeEach(async () => {
  kok = await realpath(await mkdtemp(join(tmpdir(), 'ofis-kg-')));
  termId = randomUUID();
  sessionId = randomUUID();
  soketYolu = join(kok, 'h.sock');
  const ayar = KomutSemasi.parse(JSON.parse(await readFile(await terminalAyariYaz({ veriDizini: join(kok, 'veri'), termId }), 'utf8')));
  komutlar = Object.fromEntries(Object.entries(ayar.hooks).map(([olay, deger]) => [olay, deger[0]!.hooks[0]!.command]));
});

afterEach(async () => {
  try {
    for (const kapat of temizlik.splice(0).reverse()) await kapat();
  } finally {
    await rm(kok, { force: true, recursive: true });
  }
});

/** Ham stdin metniyle, istenen olayın komutunu çalıştırır. */
function calistir(olay: string, stdin: string, ortam: Record<string, string> = {}): Promise<string> {
  return new Promise((coz, reddet) => {
    const cocuk = spawn('/bin/sh', ['-c', komutlar[olay]!], { env: { CLAUDE_PROJECT_DIR: kok, ...ortam }, stdio: 'pipe' });
    let cikti = '';
    cocuk.stdout.setEncoding('utf8').on('data', (parca: string) => { cikti += parca; });
    cocuk.on('error', reddet);
    cocuk.on('close', kod => (kod === 0 ? coz(cikti) : reddet(new Error('Kanca kodu ' + kod))));
    cocuk.stdin.end(stdin);
  });
}

const karar = (permissionDecision: 'deny' | 'ask', gerekce: string) => JSON.stringify({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason: gerekce },
}) + '\n';
const deny = (gerekce: string) => karar('deny', gerekce);

function pre(ad: string, girdi: Record<string, unknown>, cwd = kok): string {
  return JSON.stringify({ hook_event_name: 'PreToolUse', session_id: sessionId, cwd, tool_name: ad, tool_input: girdi });
}

async function hostKur(hassasiyet: 'is' | 'ozel' = 'is') {
  const sunucu = new IpcSunucusu({ soketYolu, hostVersion: 'test', token: TOKEN });
  const olaylar: TerminalKancaOlayi[] = [];
  const rpc = terminalKancaRpcKur(sunucu, soketYolu, (gelen, olay) => { if (gelen === termId) olaylar.push(olay); });
  await sunucu.dinle();
  temizlik.push(() => sunucu.kapat());
  const bag = rpc.bagla({ termId, sessionId, hassasiyet, cwd: kok, ofisKoku: join(kok, 'ofis') });
  return { olaylar, ortam: bag.kanca };
}

it('PreToolUse girdisi okunamaz ya da çözülemezse açık ret verir, diğer olaylar sessiz kalır', async () => {
  await expect(calistir('PreToolUse', '{bozuk')).resolves.toBe(deny(COZULEMEDI));
  await expect(calistir('PreToolUse', '')).resolves.toBe(deny(COZULEMEDI));
  await expect(calistir('PreToolUse', JSON.stringify({ hook_event_name: 'Stop', session_id: sessionId })))
    .resolves.toBe(deny(COZULEMEDI));
  await expect(calistir('Stop', '{bozuk')).resolves.toBe('');
  await expect(calistir('PostToolUse', pre('Read', { file_path: 'a' }))).resolves.toBe('');
});

it('Bash cwd’sini olgulara koyar; kök dışı serbest kapalıyken alt dizindeki dışarı bağa yazmayı sorar', async () => {
  const { ortam } = await hostKur();
  await mkdir(join(kok, 'a'));
  await mkdir(join(kok, '..', 'ofis-kg-dis-' + termId), { recursive: true });
  const dis = await realpath(join(kok, '..', 'ofis-kg-dis-' + termId));
  temizlik.push(() => rm(dis, { recursive: true, force: true }));
  await symlink(dis, join(kok, 'a', 'cikis'));
  TERMINAL_KOK_DISI_SERBEST.acik = false;
  temizlik.push(async () => { TERMINAL_KOK_DISI_SERBEST.acik = true; });
  await expect(calistir('PreToolUse', pre('Bash', { command: 'touch cikis/x' }, join(kok, 'a')), ortam))
    .resolves.toBe(karar('ask', 'Çalışma klasörü dışında yazma veya silme; onay gerekiyor.'));
  await expect(calistir('PreToolUse', pre('Bash', { command: 'touch ../y' }, join(kok, 'a')), ortam)).resolves.toBe('');
});

it('kalkanın izin verdiği araç sahneye PreToolUse olarak gider; komut gitmez, reddedilen gitmez', async () => {
  const { ortam, olaylar } = await hostKur();
  await calistir('PreToolUse', pre('Read', { file_path: join(kok, 'src', 'a.ts') }), ortam);
  await calistir('PreToolUse', pre('Bash', { command: 'git status --short gizli-arguman', description: 'gizli açıklama' }), ortam);
  await calistir('PreToolUse', pre('Edit', { file_path: join(kok, 'kisisel.db'), new_string: 'icerik' }), ortam);
  await calistir('PreToolUse', pre('mcp__gmail__search', { query: 'gizli' }), ortam);
  await vi.waitFor(() => expect(olaylar).toHaveLength(3));
  expect(olaylar).toEqual([
    { olay: 'PreToolUse', sessionId, aracAdi: 'Read', kategori: 'dosya', hedef: 'src/a.ts' },
    { olay: 'PreToolUse', sessionId, aracAdi: 'Bash', kategori: 'kabuk', hedef: 'git' },
    { olay: 'PreToolUse', sessionId, aracAdi: 'mcp__gmail__search', kategori: 'mcp', hedef: 'gmail' },
  ]);
  expect(JSON.stringify(olaylar)).not.toMatch(/gizli|status|icerik/);
});

it('özel oturumda PreToolUse sahne olayı hedefsiz ve MCP araç adı olmadan gider', async () => {
  const { ortam, olaylar } = await hostKur('ozel');
  await calistir('PreToolUse', pre('Read', { file_path: join(kok, 'saglik.md') }), ortam);
  await calistir('PreToolUse', pre('mcp__gmail__search', { query: 'x' }), ortam);
  await vi.waitFor(() => expect(olaylar).toHaveLength(2));
  expect(olaylar).toEqual([
    { olay: 'PreToolUse', sessionId, aracAdi: 'Read', kategori: 'dosya' },
    { olay: 'PreToolUse', sessionId, kategori: 'mcp' },
  ]);
});

/** Ham satırları toplayan, kalkanSor'a izin veren sahte host. */
async function sahteHost(): Promise<string[]> {
  const satirlar: string[] = [];
  const sunucu = createServer(soket => {
    let tampon = '';
    soket.setEncoding('utf8');
    soket.on('data', (parca: string) => {
      const yeni = (tampon + parca).split('\n');
      tampon = yeni.pop() ?? '';
      for (const satir of yeni) {
        satirlar.push(satir);
        const istek = IstekSemasi.safeParse(JSON.parse(satir));
        if (!istek.success) soket.write(JSON.stringify({ ok: true, protocolVersion: PROTOKOL_SURUMU, hostVersion: 'test' }) + '\n');
        else if (istek.data.method === 'kanca.kalkanSor') soket.write(JSON.stringify({ id: istek.data.id, ok: true, result: { karar: 'izin' } }) + '\n');
      }
    });
  });
  await new Promise<void>(coz => sunucu.listen(soketYolu, coz));
  temizlik.push(() => new Promise<void>(coz => sunucu.close(() => coz())));
  return satirlar;
}

const SAHTE_ORTAM = () => ({ OFIS_SOCK: soketYolu, OFIS_KANCA_TOKEN: TOKEN, OFIS_TERM_ID: termId });

function istekler(satirlar: readonly string[]) {
  return satirlar.flatMap(satir => {
    const istek = IstekSemasi.safeParse(JSON.parse(satir));
    return istek.success ? [istek.data] : [];
  });
}

it('Bash açıklaması hiçbir olayda sokete gitmez; yolla başlayan komutta hedef yok', async () => {
  const satirlar = await sahteHost();
  const girdi = { command: 'git status', description: 'gizli açıklama' };
  for (const olay of ['PreToolUse', 'PermissionRequest', 'PostToolUse', 'PostToolUseFailure']) {
    const ham = JSON.stringify({ hook_event_name: olay, session_id: sessionId, cwd: kok, tool_name: 'Bash', tool_input: girdi });
    await expect(calistir(olay, ham, SAHTE_ORTAM())).resolves.toBe('');
  }
  await calistir('PostToolUse', JSON.stringify({
    hook_event_name: 'PostToolUse', session_id: sessionId, tool_name: 'Bash', tool_input: { command: './betik.sh gizli' },
  }), SAHTE_ORTAM());
  await vi.waitFor(() => expect(istekler(satirlar)).toHaveLength(5));
  expect(satirlar.join('\n')).not.toMatch(/gizli/);
  const hedefler = istekler(satirlar).filter(i => i.method === 'kanca.terminalOlay')
    .map(i => KancaTerminalOlayParamsSemasi.parse(i.params).olay.hedef);
  expect(hedefler).toEqual(['git', 'git', 'git', undefined]);
});

it('Monitor ve command taşıyan araç kabuk, komutlu MCP komutunu iletir; SlashCommand kabuk değildir', async () => {
  const satirlar = await sahteHost();
  const gonder = (ad: string, girdi: Record<string, unknown>) => calistir('PreToolUse', pre(ad, girdi), SAHTE_ORTAM());
  await gonder('Monitor', { command: 'tail -f log', description: 'izle' });
  await gonder('YeniKabuk', { command: 'ls' });
  await gonder('mcp__uzak__calistir', { command: 'uptime' });
  await gonder('SlashCommand', { command: '/review' });
  await vi.waitFor(() => expect(istekler(satirlar)).toHaveLength(4));
  const olgular = istekler(satirlar).map(i => KancaKalkanSorParamsSemasi.parse(i.params).olgular);
  expect(olgular).toEqual([
    { kategori: 'kabuk', komut: 'tail -f log', cwd: kok },
    { kategori: 'kabuk', komut: 'ls', cwd: kok },
    { kategori: 'mcp', mcpSunucu: 'uzak', komut: 'uptime' },
    { kategori: 'diger' },
  ]);
});

it('yorumla başlayan komutta hedef ilk gerçek komut adıdır; serbest metin hiçbir olayda gitmez', async () => {
  const satirlar = await sahteHost();
  const komutlar = ['#Musteri42 notu\npwd', '  # gizli yorum\n\n  git status', '#yalniz-yorum-gizli', 'echo "x" # gizli', '$(gizli)'];
  for (const command of komutlar) {
    const ham = JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: sessionId, cwd: kok, tool_name: 'Bash', tool_input: { command } });
    await calistir('PermissionRequest', ham, SAHTE_ORTAM());
  }
  await vi.waitFor(() => expect(istekler(satirlar).filter(i => i.method === 'kanca.terminalOlay')).toHaveLength(komutlar.length));
  const hedefler = istekler(satirlar).filter(i => i.method === 'kanca.terminalOlay')
    .map(i => KancaTerminalOlayParamsSemasi.parse(i.params).olay.hedef);
  expect(hedefler).toEqual(['pwd', 'git', undefined, 'echo', undefined]);
  expect(JSON.stringify(hedefler)).not.toMatch(/Musteri42|gizli/);
});

it('kancaRpc komutAdi istemciyle aynı kuralı uygular', () => {
  expect(komutAdi('#Musteri42 notu\npwd')).toBe('pwd');
  expect(komutAdi('\n  # a\n  pnpm test')).toBe('pnpm');
  expect(komutAdi('# yalnız yorum')).toBeUndefined();
  expect(komutAdi('A=1 node x')).toBeUndefined();
  expect(komutAdi('./betik.sh')).toBeUndefined();
  expect(komutAdi('"$(gizli)"')).toBeUndefined();
});
