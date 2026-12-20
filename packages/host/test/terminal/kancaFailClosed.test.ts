// Kanca fail-closed (bosluk-20, bosluk-25): PreToolUse kancası başlatılamazsa çıkış 2 (CLI aracı engeller);
// host yanıt verip karar vermezse deny, yalnız ulaşılamayan host ask.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IstekSemasi, PROTOKOL_SURUMU } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { terminalAyariYaz } from '../../src/terminal/ayar.js';

const TOKEN = 'c3'.repeat(32);
/** İstemcinin kalkanSor yanıtını beklediği üst sınır (kancaIstemci.ts rpc). */
const ISTEMCI_SINIRI_SN = 3;
const AyarSemasi = z.object({
  hooks: z.record(z.string(), z.array(z.object({ hooks: z.array(z.object({ command: z.string(), timeout: z.number() })) }))),
});

let kok: string;
let termId: string;
let soketYolu: string;
const temizlik: (() => Promise<void>)[] = [];

beforeEach(async () => {
  kok = await realpath(await mkdtemp(join(tmpdir(), 'ofis-kfc-')));
  termId = randomUUID();
  soketYolu = join(kok, 'h.sock');
});

afterEach(async () => {
  try {
    for (const kapat of temizlik.splice(0).reverse()) await kapat();
  } finally {
    await rm(kok, { force: true, recursive: true });
  }
});

async function preKancasi(nodeYolu?: string): Promise<{ command: string; timeout: number }> {
  const ayarYolu = await terminalAyariYaz({ veriDizini: join(kok, 'veri'), termId, ...(nodeYolu ? { nodeYolu } : {}) });
  const ayar = AyarSemasi.parse(JSON.parse(await readFile(ayarYolu, 'utf8')));
  return ayar.hooks.PreToolUse![0]!.hooks[0]!;
}

/** Claude CLI gibi `sh -c` ile çalıştırır; çıkış kodu ve stdout. */
function calistir(komut: string): Promise<{ kod: number | null; cikti: string }> {
  return new Promise((coz, reddet) => {
    const cocuk = spawn('/bin/sh', ['-c', komut], {
      env: { OFIS_SOCK: soketYolu, OFIS_KANCA_TOKEN: TOKEN, OFIS_TERM_ID: termId }, stdio: 'pipe',
    });
    let cikti = '';
    cocuk.stdout.setEncoding('utf8').on('data', (parca: string) => { cikti += parca; });
    cocuk.on('error', reddet);
    cocuk.on('close', kod => coz({ kod, cikti }));
    cocuk.stdin.end(JSON.stringify({
      hook_event_name: 'PreToolUse', session_id: randomUUID(), cwd: kok, tool_name: 'Bash', tool_input: { command: 'pwd' },
    }));
  });
}

const karar = (permissionDecision: 'ask' | 'deny', permissionDecisionReason: string) => JSON.stringify({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason },
}) + '\n';

/** El sıkışma ve kalkanSor yanıtı verilen sahte host. */
async function sahteHost(elSikisma: object, yanit?: (id: string) => object): Promise<void> {
  const sunucu = createServer(soket => {
    let tampon = '';
    soket.setEncoding('utf8');
    soket.on('data', (parca: string) => {
      const satirlar = (tampon + parca).split('\n');
      tampon = satirlar.pop() ?? '';
      for (const satir of satirlar) {
        const istek = IstekSemasi.safeParse(JSON.parse(satir));
        if (!istek.success) soket.write(JSON.stringify(elSikisma) + '\n');
        else if (yanit) soket.write(JSON.stringify(yanit(istek.data.id)) + '\n');
      }
    });
  });
  await new Promise<void>(coz => sunucu.listen(soketYolu, coz));
  temizlik.push(() => new Promise<void>(coz => sunucu.close(() => coz())));
}

const EL_SIKISMA = { ok: true, protocolVersion: PROTOKOL_SURUMU, hostVersion: 'test' };

describe('kanca başlatılamaz (bosluk-20)', () => {
  it('node yolu yoksa çıkış 2', async () => {
    const { command } = await preKancasi(join(kok, 'yok', 'node'));
    expect((await calistir(command)).kod).toBe(2);
  });

  it('betik silinmiş ya da bozuksa çıkış 2', async () => {
    const { command } = await preKancasi();
    const betik = join(kok, 'veri', 'kosular', termId, 'kanca-istemci.mjs');
    await writeFile(betik, 'import {');
    expect((await calistir(command)).kod).toBe(2);
    await rm(betik);
    expect((await calistir(command)).kod).toBe(2);
  });

  it('sağlam betik + kapalı host: çıkış 0 ve ask; zaman aşımı istemci sınırından geniş', async () => {
    const { command, timeout } = await preKancasi();
    await expect(calistir(command)).resolves.toEqual({ kod: 0, cikti: karar('ask', 'Ofis kalkanına ulaşılamadı') });
    expect(timeout).toBeGreaterThan(ISTEMCI_SINIRI_SN + 5);
  });
});

describe('host yanıtı (bosluk-25)', () => {
  const RED = karar('deny', 'Ofis kalkanı isteği reddetti');

  it.each(['gecersiz_istek', 'ic_hata', 'yetkisiz'])('host %s hatası deny olur', async kod => {
    await sahteHost(EL_SIKISMA, id => ({ id, ok: false, hata: { kod, mesaj: 'x' } }));
    const { command } = await preKancasi();
    await expect(calistir(command)).resolves.toEqual({ kod: 0, cikti: RED });
  });

  it('el sıkışma reddi ve protokol sürümü uyuşmazlığı deny olur', async () => {
    await sahteHost({ ok: false, protocolVersion: PROTOKOL_SURUMU, hata: { kod: 'surum_uyusmazligi', mesaj: 'x' } });
    const { command } = await preKancasi();
    await expect(calistir(command)).resolves.toEqual({ kod: 0, cikti: RED });
    await rm(soketYolu);
    await sahteHost({ ...EL_SIKISMA, protocolVersion: PROTOKOL_SURUMU + 1 });
    await expect(calistir(command)).resolves.toEqual({ kod: 0, cikti: RED });
  });

  it('anlaşılmayan karar deny, host kapalı ask', async () => {
    const { command } = await preKancasi();
    await expect(calistir(command)).resolves.toEqual({ kod: 0, cikti: karar('ask', 'Ofis kalkanına ulaşılamadı') });
    await sahteHost(EL_SIKISMA, id => ({ id, ok: true, result: { karar: 'belki' } }));
    await expect(calistir(command)).resolves.toEqual({ kod: 0, cikti: karar('deny', 'Ofis kalkanı isteği çözemedi') });
  });
});
