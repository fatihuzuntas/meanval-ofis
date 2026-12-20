import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mcpEnvanterYokla, type MCPEnvanterIstegi } from '../../src/ortamlar/mcp-envanter/index.js';
import { argvMaskele } from '../../src/ortamlar/mcp-envanter/maske.js';

const SAHTE = fileURLToPath(new URL('./sahteMcp.mjs', import.meta.url));
let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'mcp-maske-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

type Girdi = Record<string, unknown>;
const sahte = (env: Record<string, string> = {}): Girdi => ({ command: process.execPath, args: [SAHTE], env });
async function claudeYaz(mcpServers: Record<string, Girdi>): Promise<void> {
  await writeFile(join(home, '.claude.json'), JSON.stringify({ mcpServers }));
}
const kos = (o: Partial<MCPEnvanterIstegi> = {}) =>
  mcpEnvanterYokla({ kaynaklar: ['claude'], yokla: true, zamanAsimiMs: 5000, ...o }, {
    home,
    artikBeklemeMs: 150,
    surecBaslat: ((...a: Parameters<typeof spawn>) => spawn(...a)) as typeof spawn,
  });

describe('argvMaskele: URL sırları', () => {
  it('çıplak URL: userinfo, sorgu ve parça maskelenir; host ve yol kalır', () => {
    const [s = ''] = argvMaskele(['https://u:parola@h.example.com/yol?key=abc#x'], '');
    expect(s).not.toContain('parola');
    expect(s).not.toContain('abc');
    expect(s).toContain('h.example.com/yol');
    expect(s).toContain('<gizli>');
  });

  it('k=URL değerinde sorgu maskelenir', () => {
    const [s = ''] = argvMaskele(['--url=https://h.example.com/a?token=abc'], '');
    expect(s).not.toContain('abc');
    expect(s).toBe('--url=https://h.example.com/a?<gizli>');
  });

  it('sırsız URL, kapsamlı paket ve yol değişmez', () => {
    const girdi = ['https://h.example.com/mcp', '@scope/paket', '/usr/local/bin/x'];
    expect(argvMaskele(girdi, '')).toEqual(girdi);
  });

  it('anahtarı sır olan argümanlar hâlâ gizli (regresyon)', () => {
    expect(argvMaskele(['--api-key', 'SIR', '--project-ref=SIR'], '')).toEqual(['--api-key', '<gizli>', '--project-ref=<gizli>']);
  });

  it('ayrıştırılamayan ya da belirsiz URL kapalı kalır (fail-closed)', () => {
    const girdiler = [
      'mongodb://kullanici:parola123@h1:27017,h2:27017/db?replicaSet=rs0',
      'https://u:gizliParola@host:99999/x',
      'https://h.example.com:abc/?token=SECRET',
      'https://kul:parola123@h.example.com:${PORT}/mcp?api_key=abc123',
      'postgres://user:pa/ss@host/db',
      'mysql://root:pw@tcp(127.0.0.1:3306)/db',
      'sqlserver://sa:P@ss/w0rd@host:1433?database=x',
      'jdbc:postgresql://h/db?user=u&password=parola',
      'http://[::1/a?key=abc',
    ];
    for (const g of girdiler) {
      const [s = ''] = argvMaskele([g], '');
      expect(s).toMatch(/^[a-z:]+\/\/<gizli>$/);
      for (const sir of ['parola', 'Parola', 'SECRET', 'abc', 'pw@', 'w0rd']) expect(s).not.toContain(sir);
    }
    expect(argvMaskele(['--connectionString', girdiler[0] ?? ''], '')).toEqual(['--connectionString', 'mongodb://<gizli>']);
    expect(argvMaskele([`--url=${girdiler[1] ?? ''}`], '')).toEqual(['--url=https://<gizli>']);
  });

  it('yoldaki uzun jeton maskelenir, kısa parçalar kalır', () => {
    const [z = '', sl = ''] = argvMaskele([
      'https://mcp.zapier.com/api/mcp/s/ZmFrZS1zZWNyZXQtdG9rZW4tMDEyMzQ1Njc4OWFiY2RlZg/mcp',
      'https://hooks.slack.com/services/T000/B000/XXXXXXXXXXXXXXXXXXXXXXXX',
    ], '');
    expect(z).toBe('https://mcp.zapier.com/api/mcp/s/<gizli>/mcp');
    expect(sl).toBe('https://hooks.slack.com/services/T000/B000/<gizli>');
  });

  it('sır taşıyan başlık argümanı maskelenir', () => {
    expect(argvMaskele(['--header', 'Authorization: Bearer abcDEF123secretvalue', 'Accept: text/plain'], ''))
      .toEqual(['--header', 'Authorization: <gizli>', 'Accept: text/plain']);
  });

  it('home maskeden sonra ~ olur', () => {
    expect(argvMaskele(['/ev/kullanici/x', 'https://h.example.com/ev/kullanici?k=1'], '/ev/kullanici')).toEqual(['~/x', 'https://h.example.com~?<gizli>']);
  });
});

describe('yoklayici: stdout tampon sınırı', () => {
  it('satır sonu gelmeyen taşkın çıktı zaman aşımından önce cikti ile biter', async () => {
    await claudeYaz({ t: sahte({ FAKE_MODE: 'tasma' }) });
    const t0 = Date.now();
    const [k] = (await kos()).kayitlar;
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(k?.yoklama.durum).toBe('cikti');
    const neden = k?.yoklama.neden ?? '';
    expect(neden.length).toBeLessThanOrEqual(200);
    expect(neden).not.toContain('xxxx');
    expect(k?.yoklama.artikSurec).toBe(0);
  });

  it('sınır altındaki normal yanıt hâlâ basladi', async () => {
    await claudeYaz({ n: sahte() });
    const [k] = (await kos()).kayitlar;
    expect(k?.yoklama.durum).toBe('basladi');
  });
});
