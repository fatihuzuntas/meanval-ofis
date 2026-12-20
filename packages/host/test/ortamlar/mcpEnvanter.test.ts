import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mcpEnvanterYokla, SAGLAYICI_CLI_ADLARI, type MCPEnvanterIstegi } from '../../src/ortamlar/mcp-envanter/index.js';

const SAHTE = fileURLToPath(new URL('./sahteMcp.mjs', import.meta.url));
const SIR = 'sk-live-ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';
let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'mcp-env-'));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

type Girdi = Record<string, unknown>;
const sahte = (env: Record<string, string> = {}, ekstra: Girdi = {}): Girdi => ({
  command: process.execPath, args: [SAHTE], env, ...ekstra,
});
async function claudeYaz(mcpServers: Record<string, Girdi>, projects?: Record<string, unknown>): Promise<void> {
  await writeFile(join(home, '.claude.json'), JSON.stringify({ mcpServers, ...(projects ? { projects } : {}) }));
}
const istek = (o: Partial<MCPEnvanterIstegi> = {}): MCPEnvanterIstegi => ({
  kaynaklar: ['claude', 'codex', 'agy'], yokla: true, zamanAsimiMs: 5000, ...o,
});
const kos = (o: Partial<MCPEnvanterIstegi> = {}, sec: { komutlar?: string[] } = {}) =>
  mcpEnvanterYokla(istek(o), {
    home,
    artikBeklemeMs: 150,
    surecBaslat: ((...a: Parameters<typeof spawn>) => {
      sec.komutlar?.push(String(a[0]));
      return spawn(...a);
    }) as typeof spawn,
  });

describe('mcp-envanter (S9 sözleşmesi)', () => {
  it('stdio sunucuyu yoklar: sunucu adı, sürüm, tool adları; uzak ve devre dışı atlanır', async () => {
    const log = join(home, 'log.txt');
    await claudeYaz({
      figma: sahte({ FAKE_TOOLS: 'get_design_context,use_figma', FAKE_LOG: log, TOKEN_X: SIR }),
      uzak: { type: 'http', url: `https://mcp.example.com/mcp?key=${SIR}`, headers: { Authorization: SIR } },
      kapali: sahte({}, { disabled: true }),
    });
    const s = await kos();
    const f = s.kayitlar.find((k) => k.ad === 'figma');
    expect(f?.yoklama).toMatchObject({ durum: 'basladi', sunucuAdi: 'sahte', surum: '1.0.0', toolSayisi: 2, artikSurec: 0 });
    expect(f?.yoklama.toolAdlari).toEqual(['get_design_context', 'use_figma']);
    expect(f?.komut).toBe(process.execPath.split('/').pop());
    expect(f?.envAnahtarlari).toEqual(['FAKE_TOOLS', 'FAKE_LOG', 'TOKEN_X']);
    const u = s.kayitlar.find((k) => k.ad === 'uzak');
    expect(u).toMatchObject({ tasiyici: 'http', host: 'https://mcp.example.com', baslikAnahtarlari: ['Authorization'] });
    expect(u?.yoklama.durum).toBe('atlandi');
    expect(s.kayitlar.find((k) => k.ad === 'kapali')).toMatchObject({ devreDisi: true, yoklama: { durum: 'atlandi' } });
  });

  it('çıktıda hiçbir sır değeri yok (env, başlık, URL sorgusu, argv)', async () => {
    await claudeYaz({
      a: sahte({ TOKEN_X: SIR }, { args: [SAHTE, '--api-key', SIR, `--project-ref=${SIR}`] }),
      u: { type: 'sse', url: `https://h.example.com/p?k=${SIR}`, headers: { Authorization: SIR } },
    });
    const json = JSON.stringify(await kos());
    expect(json).not.toContain(SIR);
    expect(json).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWXYZ012345');
    expect(json).toContain('<gizli>');
  });

  it('hata metni 200 karaktere kesilir, URL sorgusu ve uzun dizge maskelenir; rpc-reddi', async () => {
    await claudeYaz({ r: sahte({ FAKE_MODE: 'reject' }) });
    const [k] = (await kos()).kayitlar;
    expect(k?.yoklama.durum).toBe('rpc-reddi');
    expect((k?.yoklama.neden ?? '').length).toBeLessThanOrEqual(201);
    expect(k?.yoklama.neden).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdef');
    expect(k?.yoklama.neden).toContain('<gizli>');
  });

  it('zaman aşımı ve erken çıkış; artık süreç 0', async () => {
    await claudeYaz({ asili: sahte({ FAKE_MODE: 'hang' }), cikan: sahte({ FAKE_MODE: 'exit' }), cocuklu: sahte({ FAKE_MODE: 'cocuk', FAKE_TOOLS: 'a' }) });
    const s = await kos({ zamanAsimiMs: 700 });
    const by = (ad: string) => s.kayitlar.find((k) => k.ad === ad)?.yoklama;
    expect(by('asili')?.durum).toBe('zaman-asimi');
    expect(by('cikan')?.durum).toBe('cikti');
    expect(by('cocuklu')?.durum).toBe('basladi');
    for (const k of s.kayitlar) expect(k.yoklama.artikSurec).toBe(0);
  });

  it('yokla=false: süreç başlatmaz; sunucuFiltre yalnız o adı döndürür', async () => {
    await claudeYaz({ a: sahte(), b: sahte() });
    const komutlar: string[] = [];
    const s = await kos({ yokla: false, sunucuFiltre: ['b'] }, { komutlar });
    expect(komutlar).toEqual([]);
    expect(s.kayitlar.map((k) => k.ad)).toEqual(['b']);
    expect(s.kayitlar[0]?.yoklama.durum).toBe('atlandi');
  });

  it('kaynakListele varsayılan kapalı (resources/list gitmez); tools/call asla gitmez', async () => {
    const log = join(home, 'g.txt');
    await claudeYaz({ a: sahte({ FAKE_LOG: log }) });
    await kos();
    let g = (await readFile(log, 'utf8')).split('\n');
    expect(g).toContain('tools/list');
    expect(g).not.toContain('resources/list');
    await rm(log);
    await kos({ kaynakListele: true });
    g = (await readFile(log, 'utf8')).split('\n');
    expect(g).toContain('resources/list');
    expect(g.some((m) => m.startsWith('tools/call'))).toBe(false);
  });

  it('sağlayıcı CLI başlatılmaz (sıfır token): claude/codex/agy girdisi atlanır, sayaç 0', async () => {
    await claudeYaz({ sahteClaude: { command: '/usr/local/bin/claude', args: ['mcp', 'serve'] }, iyi: sahte() });
    const komutlar: string[] = [];
    const s = await kos({}, { komutlar });
    expect(komutlar).toEqual([process.execPath]);
    expect(komutlar.some((k) => SAGLAYICI_CLI_ADLARI.has(k.split('/').pop() ?? ''))).toBe(false);
    expect(s.saglayiciCliBaslatildi).toBe(0);
    expect(s.kayitlar.find((k) => k.ad === 'sahteClaude')?.yoklama).toMatchObject({ durum: 'atlandi' });
  });

  it('Codex TOML, agy JSON, proje kaynakları okunur, stdio komutları onaysız çalışmaz', async () => {
    await mkdir(join(home, '.codex'), { recursive: true });
    await writeFile(join(home, '.codex/config.toml'), [
      '[mcp_servers.blender]', `command = ${JSON.stringify(process.execPath)}`, `args = [${JSON.stringify(SAHTE)}]`,
      '[mcp_servers.blender.env]', 'FAKE_TOOLS = "render"', 'BLENDER_EXECUTABLE = "/x"',
      '[mcp_servers.kapali]', 'command = "node"', 'enabled = false',
    ].join('\n'));
    await mkdir(join(home, '.gemini/config'), { recursive: true });
    await writeFile(join(home, '.gemini/config/mcp_config.json'), JSON.stringify({ mcpServers: { shadcn: sahte({ FAKE_TOOLS: 'ara' }) } }));
    const proje = join(home, 'proje');
    await mkdir(proje);
    await writeFile(join(proje, '.mcp.json'), JSON.stringify({ mcpServers: { supa: sahte({ FAKE_TOOLS: 'deploy_function,oku' }, { args: [SAHTE, '--project-ref=${REF}'] }) } }));
    await claudeYaz({}, { [`${home}/x`]: { mcpServers: { p: sahte() } } });
    const komutlar: string[] = [];
    const s = await kos({ projeDizinleri: [proje] }, { komutlar });
    const bul = (sg: string, ad: string) => s.kayitlar.find((k) => k.saglayici === sg && k.ad === ad);
    expect(bul('codex', 'blender')?.yoklama).toMatchObject({ durum: 'basladi', toolAdlari: ['render'] });
    expect(bul('codex', 'kapali')?.devreDisi).toBe(true);
    expect(bul('agy', 'shadcn')?.yoklama.durum).toBe('basladi');
    expect(bul('claude', 'supa')).toMatchObject({
      genisletilmemisDegisken: true, yazmaYetenekli: false, yoklama: { durum: 'atlandi', neden: expect.stringContaining('onay') },
    });
    expect(bul('claude', 'p')).toMatchObject({ kaynak: '~/.claude.json (proje ~/x)', yoklama: { durum: 'atlandi' } });
    expect(komutlar).toHaveLength(2);
    await writeFile(join(proje, '.mcp.json'), JSON.stringify({ mcpServers: { supa: sahte({}, { args: [SAHTE, 'degisti'] }) } }));
    const degisen = await kos({ kaynaklar: ['claude'], projeDizinleri: [proje] }, { komutlar });
    expect(degisen.kayitlar.every(k => k.yoklama.durum === 'atlandi')).toBe(true);
    expect(komutlar).toHaveLength(2);
    expect(s.kayitlar.some((k) => k.kaynak.includes(home))).toBe(false);
  });

  it('agy: CLI ve IDE yapılandırması okunur; aynı ad ikinci kez eklenmez (CLI önce)', async () => {
    await mkdir(join(home, '.gemini/config'), { recursive: true });
    await mkdir(join(home, '.gemini/antigravity'), { recursive: true });
    await writeFile(join(home, '.gemini/config/mcp_config.json'), JSON.stringify({ mcpServers: { coolify: { command: 'npx' } } }));
    await writeFile(join(home, '.gemini/antigravity/mcp_config.json'), JSON.stringify({
      mcpServers: { coolify: { command: 'baska' }, context7: { serverUrl: 'https://mcp.context7.com/mcp' } },
    }));
    const s = await kos({ kaynaklar: ['agy'], yokla: false });
    expect(s.kayitlar.map((k) => [k.ad, k.kaynak, k.komut])).toEqual([
      ['coolify', '~/.gemini/config/mcp_config.json', 'npx'],
      ['context7', '~/.gemini/antigravity/mcp_config.json (IDE)', null],
    ]);
  });

  it('çocuğa yalnız gerekli ve sunucuya açıkça atanmış çevre geçer', async () => {
    const k = join(home, 'ortam.cjs');
    await writeFile(k, "if (process.env.OFIS_KANARYA || process.env.MCP_ACIK !== 'sahte') process.exit(12);");
    vi.stubEnv('OFIS_KANARYA', 'gecmemeli');
    await claudeYaz({ a: sahte({ MCP_ACIK: 'sahte' }, { args: ['--require', k, SAHTE] }) });
    expect((await kos()).kayitlar[0]?.yoklama.durum).toBe('basladi');
  });

  it('kaynak seçimi: yalnız istenen sağlayıcının yapılandırması okunur; yapılandırmaya yazılmaz', async () => {
    await claudeYaz({ a: sahte() });
    const once = await readFile(join(home, '.claude.json'), 'utf8');
    const s = await kos({ kaynaklar: ['codex'] });
    expect(s.kayitlar).toEqual([]);
    await kos();
    expect(await readFile(join(home, '.claude.json'), 'utf8')).toBe(once);
    expect(await readdir(home)).toEqual(['.claude.json']);
  });

  it('zaman aşımı üst sınırı 60000 ms ile kırpılır (istek 10 dk olsa da)', async () => {
    await claudeYaz({ a: sahte() });
    const s = await kos({ zamanAsimiMs: 600_000 });
    expect(s.kayitlar[0]?.yoklama.durum).toBe('basladi');
  });

  // Üretim takılması (23 Kas): proje `.mcp.json` open() çağrısı macOS izin onayında beklerken senkron okuma
  // ana iş parçacığını kilitliyordu; SIGTERM işleyicisi hiç çalışmadı. FIFO, yazıcı açana dek open()'da bekler.
  it('takılan dosya açılışı olay döngüsünü kilitlemez', async () => {
    const proje = join(home, 'proje');
    await mkdir(proje);
    const fifo = join(proje, '.mcp.json');
    execFileSync('/usr/bin/mkfifo', [fifo]);
    const yazici = spawn('/bin/sh', ['-c', 'sleep 0.6; printf \'{"mcpServers":{}}\' > "$0"', fifo], { stdio: 'ignore' });
    const bitti = new Promise((coz) => yazici.once('exit', coz));
    const basla = Date.now();
    let tikMs: number | null = null;
    setTimeout(() => { tikMs = Date.now() - basla; }, 20);
    const s = await kos({ kaynaklar: ['claude'], projeDizinleri: [proje], yokla: false });
    await bitti;
    expect(s.kayitlar).toEqual([]);
    expect(tikMs).not.toBeNull();
    expect(tikMs).toBeLessThan(400);
  });
});

describe('kaynak kod sözleşmesi', () => {
  it('modül kaynağında tools/call yok', async () => {
    const dizin = fileURLToPath(new URL('../../src/ortamlar/mcp-envanter/', import.meta.url));
    for (const ad of await readdir(dizin)) {
      expect(await readFile(join(dizin, ad), 'utf8'), ad).not.toContain('tools/call');
    }
  });
});
