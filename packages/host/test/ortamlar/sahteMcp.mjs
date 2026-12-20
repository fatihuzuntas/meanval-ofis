// Test fixture'ı: ağsız, sağlayıcısız sahte stdio MCP sunucusu.
// Ortam: FAKE_TOOLS (virgüllü ad), FAKE_MODE (normal|reject|hang|exit|cocuk|tasma), FAKE_LOG (alınan yöntemler dosyası),
// FAKE_NAME. Hiçbir şey çağırmaz; yalnız initialize / tools/list / resources/list / prompts/list yanıtlar.
import { appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const mod = process.env.FAKE_MODE ?? 'normal';
const araclar = (process.env.FAKE_TOOLS ?? 'oku').split(',').filter(Boolean);
const gunluk = (m) => { if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${m}\n`); };
const yaz = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

if (mod === 'exit') process.exit(3);
if (mod === 'cocuk') spawn('sleep', ['30'], { stdio: 'ignore' }).unref();

createInterface({ input: process.stdin }).on('line', (satir) => {
  let m; try { m = JSON.parse(satir); } catch { return; }
  if (m.method) gunluk(m.method);
  if (mod === 'hang') return;
  if (m.method === 'initialize') {
    if (mod === 'tasma') {
      // Satır sonu olmadan ~2 MiB yazar, yanıt vermez.
      const parca = 'x'.repeat(64 * 1024);
      for (let i = 0; i < 32; i++) process.stdout.write(parca);
      return;
    }
    if (mod === 'reject') {
      return yaz({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'Not authenticated https://x.example/cb?code=ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdef ' + 'x'.repeat(400) } });
    }
    return yaz({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', serverInfo: { name: process.env.FAKE_NAME ?? 'sahte', version: '1.0.0' }, capabilities: { tools: {}, resources: {}, prompts: {} } } });
  }
  if (m.method === 'tools/list') return yaz({ jsonrpc: '2.0', id: m.id, result: { tools: araclar.map((name) => ({ name })) } });
  if (m.method === 'resources/list') return yaz({ jsonrpc: '2.0', id: m.id, result: { resources: [{ uri: 'a://b' }] } });
  if (m.method === 'prompts/list') return yaz({ jsonrpc: '2.0', id: m.id, result: { prompts: [] } });
  if (m.id !== undefined) yaz({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'yok' } });
});
