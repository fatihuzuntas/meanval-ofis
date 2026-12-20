import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { accessSync, constants, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { COOLIFY_MCP_PAKET_ALT_DIZINI, coolifyMcpAdaylari, coolifyMcpKomutu } from '../../src/ortamlar/coolify/mcpPaketi.js';

const KOK = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

const SAHTE_TOKEN = 'ofis-sahte-coolify-token-0123456789';
let surec: ChildProcessWithoutNullStreams | undefined;

afterEach(() => {
  surec?.kill('SIGKILL');
  surec = undefined;
});

/** Dinlenmeyen yerel port: sunucu açılıp hemen kapatılır; bağlanan olursa reddedilir. */
async function kapaliPort(): Promise<number> {
  const sunucu = createServer();
  await new Promise<void>((tamam) => sunucu.listen(0, '127.0.0.1', tamam));
  const adres = sunucu.address();
  await new Promise<void>((tamam) => sunucu.close(() => tamam()));
  if (adres === null || typeof adres === 'string') throw new Error('port alınamadı');
  return adres.port;
}

interface JsonRpcYanit {
  id?: number;
  result?: Record<string, unknown>;
  error?: unknown;
}

/** stdout'taki satır sınırlı JSON-RPC yanıtlarından istenen kimliği bekler. */
function yanitBekle(s: ChildProcessWithoutNullStreams, id: number, zamanAsimiMs = 10_000): Promise<JsonRpcYanit> {
  return new Promise((tamam, hata) => {
    let tampon = '';
    const zamanlayici = setTimeout(() => hata(new Error(`yanıt yok: ${id}`)), zamanAsimiMs);
    const dinle = (parca: Buffer): void => {
      tampon += parca.toString('utf8');
      const satirlar = tampon.split('\n');
      tampon = satirlar.pop() ?? '';
      for (const satir of satirlar) {
        if (satir.trim() === '') continue;
        const ileti = JSON.parse(satir) as JsonRpcYanit;
        if (ileti.id !== id) continue;
        clearTimeout(zamanlayici);
        s.stdout.off('data', dinle);
        tamam(ileti);
        return;
      }
    };
    s.stdout.on('data', dinle);
    s.once('exit', (kod) => hata(new Error(`süreç erken çıktı: ${String(kod)}`)));
  });
}

function gonder(s: ChildProcessWithoutNullStreams, ileti: Record<string, unknown>): void {
  s.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...ileti })}\n`);
}

describe('coolifyMcpKomutu', () => {
  it('geliştirme düzeninde host Node’u ve var olan giriş dosyasını verir', () => {
    const komut = coolifyMcpKomutu();
    expect(komut).not.toBeNull();
    expect(komut?.command).toBe(process.execPath);
    expect(komut?.args).toHaveLength(1);
    const giris = komut?.args[0] ?? '';
    expect(giris).toMatch(/[/\\]@masonator[/\\]coolify-mcp[/\\]dist[/\\]index\.js$/);
    expect(() => accessSync(giris, constants.R_OK)).not.toThrow();
  });

  it('önbellekteki sonucun kopyasını döndürür', () => {
    const ilk = coolifyMcpKomutu();
    ilk?.args.push('bozuk');
    expect(coolifyMcpKomutu()?.args).toHaveLength(1);
  });

  it('ağsız stdio el sıkışması: initialize + tools/list yanıt verir', async () => {
    const komut = coolifyMcpKomutu();
    if (komut === null) throw new Error('komut çözülemedi');
    const port = await kapaliPort();
    surec = spawn(komut.command, komut.args, {
      env: { COOLIFY_BASE_URL: `http://127.0.0.1:${port}`, COOLIFY_ACCESS_TOKEN: SAHTE_TOKEN },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const s = surec;

    const baslangic = yanitBekle(s, 1);
    gonder(s, {
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ofis-test', version: '0.0.0' } },
    });
    const ilk = await baslangic;
    expect(ilk.error).toBeUndefined();
    expect(ilk.result?.['serverInfo']).toBeDefined();
    gonder(s, { method: 'notifications/initialized' });

    const liste = yanitBekle(s, 2);
    gonder(s, { id: 2, method: 'tools/list', params: {} });
    const araclar = (await liste).result?.['tools'];
    expect(Array.isArray(araclar)).toBe(true);
    expect((araclar as unknown[]).length).toBeGreaterThan(0);
  }, 20_000);
});

describe('paketli düzen (host.mjs yanı)', () => {
  it('aday yalnız host.mjs yanındaki alt dizindir; build ve electron-builder aynı yolu kullanır', async () => {
    const dizin = await mkdtemp(join(tmpdir(), 'coolify-paket-'));
    try {
      await writeFile(join(dizin, 'host.mjs'), '');
      const giris = join(dizin, COOLIFY_MCP_PAKET_ALT_DIZINI, '@masonator', 'coolify-mcp', 'dist', 'index.js');
      await mkdir(dirname(giris), { recursive: true });
      await writeFile(giris, '');
      expect(coolifyMcpAdaylari(dizin)).toEqual([giris]);
    } finally {
      await rm(dizin, { recursive: true, force: true });
    }
    const [ust, alt] = COOLIFY_MCP_PAKET_ALT_DIZINI.split(sep);
    const yml = readFileSync(join(KOK, 'apps', 'desktop', 'electron-builder.yml'), 'utf8');
    expect(yml).toContain(`from: ../../packages/host/dist/paket/${ust}/${alt}`);
    expect(yml).toContain(`to: host/${ust}/${alt}`);
    const esbuild = readFileSync(join(KOK, 'packages', 'host', 'esbuild.config.mjs'), 'utf8');
    expect(esbuild).toContain(`const coolifyKok = join(cikti, '${ust}');`);
    expect(esbuild).toContain(`join(coolifyKok, '${alt}', ...ad.split('/'))`);
  });
});

