// Sağlayıcı CLI yoklaması: yalnız --version/--help/liste komutları ve yerel dosyalar; prompt yok.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import {
  agyEklentiAdlari, agyMcpAdlari, agyYokla, belgeAracGeciyor, claudeYokla, codexYokla, FLOW_DESENI,
} from '../../src/yetenek/cliYoklama.js';

/** İzinli argüman listeleri: prompt gönderen hiçbir çağrı (ör. -p, exec) bu kümede yok. */
const IZINLI = new Set(['--version', '--help', 'features list', 'plugin list --json', 'mcp list']);

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'cli-yokla-'));
});
afterEach(() => rm(home, { recursive: true, force: true }));

function sahteCalistirici(ciktilar: Record<string, string>) {
  const cagrilar: string[] = [];
  const calistir: KomutCalistirici = async (_bin, args) => {
    const anahtar = args.join(' ');
    cagrilar.push(anahtar);
    const c = ciktilar[anahtar];
    return c === undefined ? { kod: 1, cikti: '' } : { kod: 0, cikti: c };
  };
  return { calistir, cagrilar };
}

async function dosya(yol: string, icerik = 'x'): Promise<void> {
  await mkdir(join(home, yol, '..'), { recursive: true });
  await writeFile(join(home, yol), icerik);
}

const AGY_MCP = `NAME              TYPE   STATUS   COMMAND/URL
context7          http   enabled  https://mcp.context7.com/mcp
coolify           stdio  enabled  npx -y @masonator/coolify-mcp@latest
eski              stdio  disabled npx eski
`;

describe('ayrıştırıcılar', () => {
  it('agy mcp list: yalnız etkin sunucular, başlık atlanır', () => {
    expect(agyMcpAdlari(AGY_MCP)).toEqual(['context7', 'coolify']);
  });

  it('agy plugin list --json: eklenti + beceri adları; kapalı eklenti ve bozuk JSON yok sayılır', () => {
    const json = JSON.stringify([
      { name: 'claude-seo', enabled: true, skills: ['seo-flow', 'seo-image-gen'] },
      { name: 'flow', enabled: false, skills: ['veo'] },
    ]);
    expect(agyEklentiAdlari(json)).toEqual(['claude-seo', 'seo-flow', 'seo-image-gen']);
    expect(agyEklentiAdlari('{bozuk')).toEqual([]);
  });

  it('Flow deseni bileşik beceri adlarını (seo-flow) yakalamaz', () => {
    for (const ad of ['flow', 'Flow', 'google-flow', 'veo', 'veo-3', 'flow-video']) expect(FLOW_DESENI.test(ad)).toBe(true);
    for (const ad of ['seo-flow', 'workflow', 'run-workflow', 'flowchart']) expect(FLOW_DESENI.test(ad)).toBe(false);
  });
});

describe('codex', () => {
  it('özellik bayrakları, yardım bayrakları ve yerel üretim dosyası', async () => {
    const { calistir, cagrilar } = sahteCalistirici({
      'features list': 'image_generation stable true\nbrowser_use stable false\ncomputer_use stable true\nfoo x true',
      '--version': 'codex-cli 0.171.0',
      '--help': '--search  Enable live web search\n-s, --sandbox  read-only, workspace-write\n--add-dir <DIR>',
    });
    await dosya('.codex/generated_images/oturum/a.png');
    const r = await codexYokla('/bin/codex', { calistir, home });
    expect(r?.surum).toBe('0.171.0');
    expect(new Set(r?.ozellikler)).toEqual(new Set(['image_gen', 'computer_use', 'web_search', 'workspace_write', 'repo_read']));
    expect(r?.ayrinti?.['image_gen']).toMatchObject({ kanit: 'denendi' });
    expect(r?.ayrinti?.['browser']).toMatchObject({ durum: 'missing' });
    expect(cagrilar.every((c) => IZINLI.has(c))).toBe(true);
  });

  it('features list başarısızsa yoklama yok (null)', async () => {
    const { calistir } = sahteCalistirici({ '--version': '1.0.0' });
    expect(await codexYokla('/bin/codex', { calistir, home })).toBeNull();
  });
});

describe('claude', () => {
  it('yardımdan bayraklar; doküman becerisi yoksa probe yazılacak anahtar yok', async () => {
    const { calistir, cagrilar } = sahteCalistirici({
      '--version': '2.1.330 (Claude Code)',
      '--help': '--add-dir <d>\n--allowedTools <t>\n--chrome\n--permission-mode <m> (choices: "acceptEdits")\n--restricted ... WebFetch',
    });
    const r = await claudeYokla('/bin/claude', { calistir, home });
    expect(r?.surum).toBe('2.1.330');
    // Belge kanıtı tek başına "var" değildir: WebSearch "test edilmedi" (unknown) kalır.
    expect(new Set(r?.ozellikler)).toEqual(new Set(['workspace_write', 'explore', 'WebFetch', 'browser']));
    expect(r?.ayrinti?.['WebSearch']).toEqual({ kaynak: 'belge', durum: 'unknown' });
    expect(r?.denetlenen).toContain('WebSearch');
    expect(r?.denetlenen).not.toContain('dokuman_skill');
    expect(cagrilar.every((c) => IZINLI.has(c))).toBe(true);
  });

  it('kurulu doküman becerisi görülürse dokuman_skill var', async () => {
    const { calistir } = sahteCalistirici({ '--help': 'yardım' });
    await dosya('.claude/skills/docx/SKILL.md');
    expect((await claudeYokla('/bin/claude', { calistir, home }))?.ozellikler).toContain('dokuman_skill');
  });
});

describe('agy', () => {
  const AGY_YARDIM = '--add-dir  Add a directory\n--mode  Set the agent execution mode (accept-edits, auto, plan)';

  it('yardım, beceri belgeleri, izinler, üretim dosyası; Flow yalnız "unknown"', async () => {
    const { calistir, cagrilar } = sahteCalistirici({
      '--help': AGY_YARDIM, '--version': '1.5.15', 'mcp list': AGY_MCP,
      'plugin list --json': JSON.stringify([{ name: 'google-flow', enabled: true, skills: [] }]),
    });
    await dosya('.gemini/antigravity-cli/brain/k1/logo_konsept_1792179114614.jpg');
    await dosya('.gemini/antigravity-cli/builtin/skills/plugin/SKILL.md', 'Use `search_web` for queries.');
    await dosya('.gemini/antigravity-cli/settings.json', JSON.stringify({ permissions: { allow: ['read_url(*)'], deny: [] } }));
    const r = await agyYokla('/bin/agy', { calistir, home });
    expect(r?.surum).toBe('1.5.15');
    expect(new Set(r?.ozellikler)).toEqual(new Set(['workspace_write', 'add_dir', 'generate_image', 'read_url_content']));
    expect(r?.ayrinti?.['generate_image']).toMatchObject({ kanit: 'denendi' });
    expect(r?.ayrinti?.['search_web']).toEqual({ kaynak: 'belge', durum: 'unknown' });
    expect(r?.hatalar).toBeUndefined();
    expect(r?.ayrinti?.['video_flow']).toEqual({ kaynak: 'cli', durum: 'unknown' });
    expect(r?.ozellikler).not.toContain('video_flow');
    expect(r?.denetlenen).not.toContain('browser_subagent');
    expect(cagrilar.every((c) => IZINLI.has(c))).toBe(true);
  });

  it('read_url reddi "blocked"; Flow eklentisi yoksa video_flow denetlenmez', async () => {
    const { calistir } = sahteCalistirici({ '--help': AGY_YARDIM, 'plugin list --json': '[]', 'mcp list': '' });
    await dosya('.gemini/antigravity-cli/settings.json', JSON.stringify({ permissions: { allow: [], deny: ['read_url(*)'] } }));
    const r = await agyYokla('/bin/agy', { calistir, home });
    expect(r?.ayrinti?.['read_url_content']).toMatchObject({ durum: 'blocked' });
    expect(r?.denetlenen).not.toContain('video_flow');
    expect(r?.denetlenen).not.toContain('generate_image');
  });

  it('--help hata ya da ret dönerse hata yüzeye çıkar, probe yazılacak anahtar yok; çalıştırıcı reddederse null', async () => {
    const { calistir } = sahteCalistirici({});
    const r = await agyYokla('/bin/agy', { calistir, home });
    expect(r).toMatchObject({ ozellikler: [], denetlenen: [], hatalar: ['agy --help başarısız (çıkış kodu 1).'] });
    const zamanAsimi: KomutCalistirici = async () => ({ kod: -1, cikti: '' });
    expect((await agyYokla('/bin/agy', { calistir: zamanAsimi, home }))?.hatalar?.[0]).toMatch(/zaman aşımı/);
    const reddeden: KomutCalistirici = async () => { throw new Error('yok'); };
    expect(await agyYokla('/bin/agy', { calistir: reddeden, home })).toBeNull();
  });

  it('liste komutlarının hatası ve okunamayan plugin çıktısı yüzeye çıkar', async () => {
    const { calistir } = sahteCalistirici({ '--help': AGY_YARDIM, 'plugin list --json': 'Permission denied' });
    const r = await agyYokla('/bin/agy', { calistir, home });
    expect(r?.hatalar).toEqual(['agy plugin list çıktısı okunamadı.', 'agy mcp list başarısız (çıkış kodu 1).']);
    expect(r?.ozellikler).toContain('add_dir');
  });

  it('ret kuralı olumlu kanıtı da ezer: üretim dosyası olsa da generate_image "blocked"', async () => {
    const { calistir } = sahteCalistirici({ '--help': AGY_YARDIM, 'plugin list --json': '[]', 'mcp list': '' });
    await dosya('.gemini/antigravity-cli/brain/k1/logo_1792179114614.png');
    await dosya('.gemini/antigravity-cli/builtin/skills/a/SKILL.md', 'tools: [search_web]');
    await dosya('.gemini/antigravity-cli/settings.json', JSON.stringify({
      permissions: { allow: ['read_url(*)'], deny: ['generate_image', 'search_web(*)', 'read_url(*)'] },
    }));
    const r = await agyYokla('/bin/agy', { calistir, home });
    for (const a of ['generate_image', 'search_web', 'read_url_content']) {
      expect(r?.ayrinti?.[a]).toEqual({ kaynak: 'cli', durum: 'blocked' });
      expect(r?.ozellikler).not.toContain(a);
    }
  });
});

describe('belge regex', () => {
  it('yalnız kod biçimli ad ya da tools listesi; düz metin ve bileşik ad sayılmaz', () => {
    expect(belgeAracGeciyor('Offer to use the `generate_image` tool.', 'generate_image')).toBe(true);
    expect(belgeAracGeciyor('    `tools: [read_file, search_web]`.', 'search_web')).toBe(true);
    expect(belgeAracGeciyor('allowed-tools: browser_subagent, x', 'browser_subagent')).toBe(true);
    expect(belgeAracGeciyor('We never call generate_image here.', 'generate_image')).toBe(false);
    expect(belgeAracGeciyor('`generate_image_v2`', 'generate_image')).toBe(false);
    expect(belgeAracGeciyor('tools: [search_web_lite]', 'search_web')).toBe(false);
  });
});
