import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { IsListeYukuSemasi } from '@ofis/mobil-protokol';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { dbAc } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { migrationUygula } from '../../src/migrations/index.js';
import type { Zamanlayici } from '../../src/mobil/baglanti.js';
import { MASA_ISLERI_GONDER, MasaIsleri } from '../../src/mobil/masaIsleri.js';
import { TERMINAL_CEP_GONDER, TERMINAL_ONAY_PUSH_MS } from '../../src/mobil/terminalIsleri.js';
import { terminalAyariYaz } from '../../src/terminal/ayar.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import { terminalKancaRpcKur } from '../../src/terminal/kancaRpc.js';
import { TerminalMobilDurumu } from '../../src/terminal/mobilDurum.js';

class ElleZamanlayici implements Zamanlayici {
  simdi = 1_000_000;
  #isler: { an: number; fn: () => void; iptal: boolean }[] = [];
  sonra(ms: number, fn: () => void): () => void {
    const is = { an: this.simdi + ms, fn, iptal: false };
    this.#isler.push(is);
    return () => { is.iptal = true; };
  }
  ilerle(ms: number): void {
    this.simdi += ms;
    const hazir = this.#isler.filter(is => !is.iptal && is.an <= this.simdi);
    this.#isler = this.#isler.filter(is => !is.iptal && !hazir.includes(is));
    for (const is of hazir) is.fn();
  }
}

const temizlik: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const kapat of temizlik.splice(0).reverse()) await kapat();
});

it.each(['PostToolUse', 'PostToolUseFailure'] as const)(
  'üretilen kanca %s olayını mobil duruma 100 kez teslim eder', async (sonucOlayi) => {
    const kok = await mkdtemp('/tmp/ofis-mobil-kanca-');
    temizlik.push(() => rm(kok, { force: true, recursive: true }), () => rm(`${kok}-ekler`, { force: true, recursive: true }));
    const termId = randomUUID();
    const sessionId = randomUUID();
    const soketYolu = join(kok, 'h.sock');
    const ayarYolu = await terminalAyariYaz({ veriDizini: kok, termId });
    const ayar = z.object({ hooks: z.record(z.string(), z.array(z.object({
      hooks: z.array(z.object({ command: z.string() })).min(1),
    })).min(1)) }).parse(JSON.parse(await readFile(ayarYolu, 'utf8')));
    const db = dbAc(':memory:');
    temizlik.push(() => db.kapat());
    migrationUygula(db);
    const zaman = new ElleZamanlayici();
    const durum = new TerminalMobilDurumu({ depo: new TerminalDepo(db), saat: () => zaman.simdi, acilistaKesilen: 0 });
    const pushlar: string[] = [];
    const eskiCep = TERMINAL_CEP_GONDER.acik;
    const eskiMasa = MASA_ISLERI_GONDER.acik;
    TERMINAL_CEP_GONDER.acik = true;
    MASA_ISLERI_GONDER.acik = true;
    temizlik.push(() => { TERMINAL_CEP_GONDER.acik = eskiCep; MASA_ISLERI_GONDER.acik = eskiMasa; });
    const masa = new MasaIsleri({
      db, depo: { is: () => null }, kayitModu: { acik: false, rev: 0 },
      kimlik: { sun: (_t, id) => id, coz: (_t, id) => id, ad: (_t, _id, ad) => ad },
      isTtlSaat: () => 24, rev: () => 1, saat: () => zaman.simdi,
      gonder: () => Promise.resolve('k'), cihazId: () => 'cihaz', bagli: () => true,
      pushIzni: () => true, push: d => { pushlar.push(d.baslik); return Promise.resolve(true); },
      zamanlayici: zaman, log: () => undefined, yanitla: null, ekler: null, terminal: durum,
    });
    temizlik.push(() => masa.kapat());
    const sunucu = new IpcSunucusu({ soketYolu, hostVersion: 'test', token: 'a1'.repeat(32) });
    const rpc = terminalKancaRpcKur(sunucu, soketYolu, (id, olay) => durum.olay(id, olay));
    await sunucu.dinle();
    temizlik.push(() => sunucu.kapat());
    const bag = rpc.bagla({ termId, sessionId, hassasiyet: 'is', cwd: kok, ofisKoku: kok });
    temizlik.push(() => bag.temizle());
    durum.acildi({ termId, hedef: { tur: 'proje', projeId: 'proje', ad: 'Proje' }, hassasiyet: 'is', uzaktan: true, baslangic: zaman.simdi });

    async function kancaCalistir(olay: string): Promise<void> {
      const komut = ayar.hooks[olay]?.[0]?.hooks[0]?.command;
      if (komut === undefined) throw new Error(`Kanca bulunamadı: ${olay}`);
      await new Promise<void>((coz, reddet) => {
        const cocuk = spawn('/bin/sh', ['-c', komut], {
          env: { CLAUDE_PROJECT_DIR: kok, ...bag.kanca }, stdio: ['pipe', 'pipe', 'pipe'],
        });
        let hata = '';
        let cikti = '';
        cocuk.stdout.setEncoding('utf8').on('data', (parca: string) => { cikti += parca; });
        cocuk.stderr.setEncoding('utf8').on('data', (parca: string) => { hata += parca; });
        cocuk.on('error', reddet);
        cocuk.on('close', kod => kod === 0 && hata === '' && cikti === ''
          ? coz() : reddet(new Error(`Kanca: ${kod}, stdout: ${cikti}, stderr: ${hata}`)));
        cocuk.stdin.end(JSON.stringify({ cwd: kok, session_id: sessionId, hook_event_name: olay, tool_name: 'Bash', tool_input: { command: 'sleep 60' } }));
      });
    }
    function satirDurumu(): string | undefined {
      return IsListeYukuSemasi.parse(masa.liste()).terminaller?.find(satir => satir.termId === termId)?.durum;
    }
    for (let i = 0; i < 100; i++) {
      await kancaCalistir('PermissionRequest');
      await vi.waitFor(() => expect(durum.oturumlar(0, 10)[0]?.durum).toBe('onayBekliyor'));
      expect(satirDurumu()).toBe('onayBekliyor');
      zaman.ilerle(TERMINAL_ONAY_PUSH_MS - 1000);
      await kancaCalistir(sonucOlayi);
      await vi.waitFor(() => expect(durum.oturumlar(0, 10)[0]?.durum).toBe('calisiyor'));
      expect(satirDurumu()).toBe('calisiyor');
      zaman.ilerle(1000);
      await Promise.resolve();
      expect(pushlar).toEqual([]);
    }
  }, 120_000,
);
