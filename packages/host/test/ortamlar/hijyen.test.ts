import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { HijyenRaporuSemasi } from '@ofis/contracts';
import { expect, it, vi } from 'vitest';
import { m5Kur } from '../../src/baslat/m5.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { hijyenRaporuOlustur } from '../../src/ortamlar/hijyen/rapor.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import { depoKur, git, kumKur, temelOrtam } from '../git/yardimci.js';
import { AN, m5Ayar, m5Db } from '../simdi/kurulum.js';

it('PLT-03 M5 hijyen taraması göreli yolu ofis.yaml dizininden çözer', async () => {
  const kum = kumKur('ofis-hijyen-yol-');
  const db = m5Db();
  const yazici = new OlayYazici(db);
  vi.stubEnv('HOME', kum.kok);
  try {
    const env = temelOrtam(kum);
    const proje = depoKur(kum, `Selvi-${basename(kum.kok)}`, env);
    const yamlDizin = join(kum.kok, 'yaml');
    await mkdir(yamlDizin);
    const yamlYolu = join(yamlDizin, 'ofis.yaml');
    const yol = `../${basename(proje)}`;
    const ayar = m5Ayar({ projeler: { selvi: { kurum: 'ikincil', yol } } });
    await writeFile(yamlYolu, JSON.stringify(ayar));
    // Yalnız Git dizinine izlenen dosya adı eklenir.
    const sha = git(proje, ['hash-object', '-w', '/dev/null'], env).trim();
    git(proje, ['update-index', '--add', '--cacheinfo', `100644,${sha},.env.production`], env);
    const katman = m5Kur({
      db, yazici, sunucu: new IpcSunucusu({ soketYolu: join(kum.kok, 'host.sock'), hostVersion: 'test' }),
      etkin: () => ayar, kosularDizini: kum.kok, ofisYamlYolu: yamlYolu, sirOku: () => null, dikis: { saat: () => AN },
    });
    const sonuc = await katman.ortamlar.yenile('ikincil');
    expect(sonuc.hijyen.uyarilar.filter(u => u.projeId === 'selvi')).toContainEqual(expect.objectContaining({
      // Ev (HOME = kum kökü) altındaki proje yolu "~" ile kısaltılır (canlı tur 19).
      tur: 'izlenen_env', projeId: 'selvi', yol: join('~', relative(await realpath(kum.kok), await realpath(proje)), '.env.production'),
    }));
  } finally {
    vi.unstubAllEnvs();
    yazici.kapat();
    db.kapat();
    await rm(kum.kok, { recursive: true, force: true });
  }
});

it('MCP adı/türü ve önerileri döndürür; içerik, argv, hata ayrıntısı ve .env bağları dışarı çıkmaz', async () => {
  const home = await mkdtemp(join(tmpdir(), 'ofis-m5-hijyen-'));
  const sir = 'KASITLI-HIJYEN-KANARYASI';
  async function yaz(yol: string, metin: string) {
    const hedef = join(home, yol);
    await mkdir(dirname(hedef), { recursive: true });
    await writeFile(hedef, metin, { mode: 0o600 });
  }
  try {
    await yaz('.claude.json', JSON.stringify({ mcpServers: {
      calc: { command: 'npx', args: ['-y', 'mcp', '--api-key', sir], env: { FOO_PASSWORD: sir } },
      remote: { type: 'sse', url: 'https://test.net', headers: { Authorization: 'Bearer ${MCP_TOKEN}' } },
    } }));
    await yaz('.claude.json.bak', sir);
    await yaz('.codex/config.toml', `[mcp_servers."kose.tasi"]
command = "npx"
args = [
  "-y",
  "--api-key=${sir}",
]
[mcp_servers."kose.tasi".env]
ACCESS_TOKEN = '${sir}'
[not_mcp]
value = '${sir}'
`);
    await yaz('.gemini/config/mcp_config.json', JSON.stringify({ mcpServers: { agy: { httpUrl: 'https://example.test' } } }));
    await yaz('p/.mcp.json', `{
  "mcpServers":, "${sir}": null
}`);
    await yaz('p/.env', 'MCP_TEST=KANARYA');
    await yaz('p/.env.local', 'MCP_TEST=KANARYA');
    await yaz('p/.env.prod', 'MCP_TEST=KANARYA');
    await yaz('p/.mcp.json.bak', sir);
    await yaz('q/.env', JSON.stringify({ mcpServers: { SIRLI_ENV_ICERIGI: { command: 'node' } } }));
    await symlink(join(home, 'q/.env'), join(home, 'q/.mcp.json'));
    const ayar = m5Ayar({
      projeler: { p: { kurum: 'meanval', yol: join(home, 'p') }, q: { kurum: 'ikincil', yol: join(home, 'q') } },
      hesaplar: [{ id: 'is', saglayici: 'agy', home }, { id: 'kisisel-deneme', saglayici: 'codex', home, veriNotu: 'egitim-kapali' }],
    });
    const calistir = vi.fn<KomutCalistirici>(async (_git, _args, cwd) => cwd?.endsWith('/p')
      ? { kod: 0, cikti: '.env\0db/backup.sql.gz\0normal.txt\0' } : { kod: 128, cikti: sir });
    const r = HijyenRaporuSemasi.parse(await hijyenRaporuOlustur(ayar, { home, calistir, saat: () => AN }));
    expect(r.mcp).toEqual([
      { saglayici: 'claude', ad: 'calc', tur: 'stdio' },
      { saglayici: 'claude', ad: 'remote', tur: 'sse' },
      { saglayici: 'codex', ad: 'kose.tasi', tur: 'stdio' },
      { saglayici: 'agy', ad: 'agy', tur: 'http' },
    ]);
    expect(r.uyarilar).toEqual(expect.arrayContaining([
      expect.objectContaining({ tur: 'duz_metin_sir', yol: '~/.claude.json' }),
      expect.objectContaining({ tur: 'duz_metin_sir', yol: '~/.codex/config.toml' }),
      expect.objectContaining({ tur: 'yedek', yol: '~/.claude.json.bak' }),
      expect.objectContaining({ tur: 'ayristirma', projeId: 'p', satir: 2 }),
      expect.objectContaining({ tur: 'izlenen_env', projeId: 'p' }),
      expect.objectContaining({ tur: 'izlenen_dokum', projeId: 'p' }),
      expect.objectContaining({ tur: 'env_yigini', projeId: 'p' }),
      expect.objectContaining({ tur: 'git_yok', projeId: 'q' }),
      expect.objectContaining({ tur: 'okunamadi', projeId: 'q' }),
      expect.objectContaining({ tur: 'egitim_belirsiz', hesapId: 'is' }),
    ]));
    expect(r.uyarilar.every(u => u.oneri.length > 0)).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/KASITLI-HIJYEN|SIRLI_ENV|FOO_PASSWORD|Authorization|--api-key|https:\/\//);
    expect(calistir.mock.calls.map(([komut]) => komut)).toEqual(['/usr/bin/git', '/usr/bin/git']);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

async function kokMcpRaporu(icerik: unknown | null) {
  const home = await mkdtemp(join(tmpdir(), 'ofis-m5-hijyen-coolify-'));
  try {
    if (icerik !== null) await writeFile(join(home, '.claude.json'), JSON.stringify(icerik), { mode: 0o600 });
    const r = HijyenRaporuSemasi.parse(await hijyenRaporuOlustur(null, { home, saat: () => AN }));
    return { r, coolify: r.uyarilar.filter(u => u.tur === 'global_coolify_mcp') };
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

it('kök mcpServers içindeki Coolify MCP kayıtları (ad fark etmez) tek uyarı verir; env değeri çıkmaz', async () => {
  const gizli = 'COOLIFY-KANARYA-DEGERI';
  const { r, coolify } = await kokMcpRaporu({ mcpServers: {
    'coolify-ark': { command: 'npx', args: ['-y', '@masonator/coolify-mcp'], env: { COOLIFY_ACCESS_TOKEN: gizli } },
    diger: { command: 'node', args: ['/x/coolify-mcp/dist/index.js'], env: { COOLIFY_ACCESS_TOKEN: gizli } },
    baska: { command: 'node', args: ['baska.js'] },
  } });
  expect(coolify).toHaveLength(1);
  expect(coolify[0]).toMatchObject({ yol: '~/.claude.json (coolify-ark, diger)', projeId: null });
  expect(coolify[0]?.oneri).toMatch(/^Global Coolify MCP tanımı bulundu\./);
  expect(JSON.stringify(r)).not.toContain(gizli);
});

it('Coolify MCP yalnız proje kapsamındaysa ya da hiç yoksa global uyarı çıkmaz', async () => {
  const proje = await kokMcpRaporu({ mcpServers: {}, projects: { '/p': { mcpServers: {
    coolify: { command: 'npx', args: ['coolify-mcp'] },
  } } } });
  expect(proje.coolify).toHaveLength(0);
  expect((await kokMcpRaporu({ mcpServers: { x: { command: 'node' } } })).coolify).toHaveLength(0);
  expect((await kokMcpRaporu(null)).coolify).toHaveLength(0);
});
