// Stop kancası: stop_hook_active yalnız Stop olayında ve true iken `stopKancasiEtkin` olarak host'a gider.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { IstekSemasi, KancaTerminalOlayParamsSemasi, PROTOKOL_SURUMU, type TerminalKancaOlayi } from '@ofis/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { terminalAyariYaz } from '../../src/terminal/ayar.js';

const TOKEN = 'd4'.repeat(32);
const AyarSemasi = z.object({
  hooks: z.record(z.string(), z.array(z.object({ hooks: z.array(z.object({ command: z.string() })) }))),
});

let kok: string;
let termId: string;
let sessionId: string;
let soketYolu: string;
let komutlar: Record<string, string>;
const temizlik: (() => Promise<void>)[] = [];

beforeEach(async () => {
  kok = await mkdtemp('/tmp/ofis-kstop-');
  termId = randomUUID();
  sessionId = randomUUID();
  soketYolu = join(kok, 'h.sock');
  const ayar = AyarSemasi.parse(JSON.parse(await readFile(await terminalAyariYaz({ veriDizini: kok, termId }), 'utf8')));
  komutlar = Object.fromEntries(Object.entries(ayar.hooks).map(([olay, deger]) => [olay, deger[0]!.hooks[0]!.command]));
});

afterEach(async () => {
  try {
    for (const kapat of temizlik.splice(0).reverse()) await kapat();
  } finally {
    for (const dizin of [kok, `${kok}-ekler`]) await rm(dizin, { force: true, recursive: true });
  }
});

/** El sıkışır, gelen satırları biriktirir. */
async function sahteHost(): Promise<string[]> {
  const satirlar: string[] = [];
  const sunucu = createServer(soket => {
    let tampon = '';
    let elSikisti = false;
    soket.setEncoding('utf8');
    soket.on('data', (parca: string) => {
      const parcalar = (tampon + parca).split('\n');
      tampon = parcalar.pop() ?? '';
      for (const satir of parcalar) {
        satirlar.push(satir);
        if (!elSikisti) {
          elSikisti = true;
          soket.write(JSON.stringify({ ok: true, protocolVersion: PROTOKOL_SURUMU, hostVersion: 'test' }) + '\n');
        }
      }
    });
  });
  await new Promise<void>((coz, reddet) => {
    sunucu.once('error', reddet);
    sunucu.listen(soketYolu, coz);
  });
  temizlik.push(() => new Promise<void>((coz, reddet) => sunucu.close(hata => hata ? reddet(hata) : coz())));
  return satirlar;
}

function kancaCalistir(ham: Record<string, unknown>): Promise<string> {
  return new Promise((coz, reddet) => {
    const cocuk = spawn('/bin/sh', ['-c', komutlar[String(ham.hook_event_name)]!], {
      env: { CLAUDE_PROJECT_DIR: kok, OFIS_TERM_ID: termId, OFIS_SOCK: soketYolu, OFIS_KANCA_TOKEN: TOKEN },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let cikti = '';
    cocuk.stdout.setEncoding('utf8').on('data', (parca: string) => { cikti += parca; });
    cocuk.on('error', reddet);
    cocuk.on('close', kod => kod === 0 ? coz(cikti) : reddet(new Error('Kanca kodu ' + String(kod))));
    cocuk.stdin.end(JSON.stringify({ cwd: kok, session_id: sessionId, ...ham }));
  });
}

function olaylar(satirlar: string[]): TerminalKancaOlayi[] {
  return satirlar.map(satir => IstekSemasi.safeParse(JSON.parse(satir)))
    .flatMap(c => c.success && c.data.method === 'kanca.terminalOlay' ? [KancaTerminalOlayParamsSemasi.parse(c.data.params).olay] : []);
}

it('Stop + stop_hook_active true → stopKancasiEtkin: true; false/yok → alan yok', async () => {
  const satirlar = await sahteHost();
  const girdiler = [
    { hook_event_name: 'Stop', stop_hook_active: true },
    { hook_event_name: 'Stop', stop_hook_active: false },
    { hook_event_name: 'Stop' },
    { hook_event_name: 'Stop', stop_hook_active: 'true' },
  ];
  for (const girdi of girdiler) await expect(kancaCalistir(girdi)).resolves.toBe('');
  await vi.waitFor(() => expect(olaylar(satirlar)).toHaveLength(girdiler.length));
  expect(olaylar(satirlar)).toEqual([
    { olay: 'Stop', sessionId, stopKancasiEtkin: true },
    { olay: 'Stop', sessionId },
    { olay: 'Stop', sessionId },
    { olay: 'Stop', sessionId },
  ]);
});

it('Stop dışındaki olayda stop_hook_active olsa da alan gitmez', async () => {
  const satirlar = await sahteHost();
  const girdiler = [
    { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: join(kok, 'a.txt') }, stop_hook_active: true },
    { hook_event_name: 'UserPromptSubmit', stop_hook_active: true },
    { hook_event_name: 'SubagentStop', agent_type: 'general-purpose', agent_id: 'a1', stop_hook_active: true },
  ];
  for (const girdi of girdiler) await expect(kancaCalistir(girdi)).resolves.toBe('');
  await vi.waitFor(() => expect(olaylar(satirlar)).toHaveLength(girdiler.length));
  for (const olay of olaylar(satirlar)) expect(olay).not.toHaveProperty('stopKancasiEtkin');
});
