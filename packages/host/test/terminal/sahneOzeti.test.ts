// Sahne özeti (gecmis-sahne-3/4): canlı terminalin son ana olayı, beklemesi ve alt ajanları bellekte tutulur;
// terminal.liste canlı oturuma kancanın son kimliğiyle `sahne` ekler, oturum bitince yoktur.
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TerminalSahneOzetiSemasi, type OfisYaml, type TerminalHedef, type TerminalKancaOlayi } from '@ofis/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TerminalAkisi } from '../../src/terminal/akis.js';
import { calismaKokuCoz } from '../../src/terminal/calismaAlani.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import type { PtyCikisi, PtySureci } from '../../src/terminal/pty.js';
import { TerminalSahneOzetleri } from '../../src/terminal/sahneOzeti.js';
import { TerminalServisi } from '../../src/terminal/servis.js';
import { TerminalYuvalari } from '../../src/terminal/yuva.js';
import { ofisYaml } from '../orkestrasyon/yardimci.js';

const T = 'terminal-1';
const S = randomUUID();
const o = (olay: TerminalKancaOlayi['olay'], ek: Partial<TerminalKancaOlayi> = {}): TerminalKancaOlayi => ({ olay, sessionId: S, ...ek });

function ozetle(...olaylar: TerminalKancaOlayi[]): TerminalSahneOzetleri {
  const z = new TerminalSahneOzetleri();
  for (const x of olaylar) z.olay(T, x);
  return z;
}

describe('TerminalSahneOzetleri', () => {
  it('PermissionRequest beklemesi ana olayla birlikte tutulur; PostToolUse ikisini de temizler', () => {
    const z = ozetle(o('SessionStart'), o('PreToolUse', { kategori: 'kabuk', hedef: 'pnpm test' }), o('PermissionRequest', { kategori: 'kabuk' }));
    expect(z.ozet(T)).toEqual({
      sessionId: S,
      olaylar: [o('PreToolUse', { kategori: 'kabuk', hedef: 'pnpm test' }), o('PermissionRequest', { kategori: 'kabuk' })],
    });
    expect(TerminalSahneOzetiSemasi.safeParse(z.ozet(T)).success).toBe(true);
    // PreToolUse beklemeyi silmez; UserPromptSubmit siler.
    z.olay(T, o('PreToolUse', { kategori: 'dosya' }));
    expect(z.ozet(T)?.olaylar.map((x) => x.olay)).toEqual(['PreToolUse', 'PermissionRequest']);
    z.olay(T, o('PostToolUse'));
    expect(z.ozet(T)).toEqual({ sessionId: S, olaylar: [] });
    z.olay(T, o('Notification'));
    z.olay(T, o('UserPromptSubmit'));
    expect(z.ozet(T)?.olaylar).toEqual([o('UserPromptSubmit')]);
  });

  it('Notification bekleme sayılır; Stop temizler', () => {
    const z = ozetle(o('SessionStart'), o('UserPromptSubmit'), o('Notification'));
    expect(z.ozet(T)?.olaylar.map((x) => x.olay)).toEqual(['UserPromptSubmit', 'Notification']);
    z.olay(T, o('Stop'));
    expect(z.ozet(T)?.olaylar).toEqual([]);
  });

  it('alt ajan en çok 2; SubagentStop çıkarır; özet en çok 4 olay', () => {
    const z = ozetle(
      o('SessionStart'), o('PreToolUse', { kategori: 'altAjan' }), o('PermissionRequest'),
      o('SubagentStart', { ajanId: 'a1' }), o('SubagentStart', { ajanId: 'a1' }), o('SubagentStart', { ajanId: 'a2' }),
      o('SubagentStart', { ajanId: 'a3' }), o('SubagentStart'),
    );
    expect(z.ozet(T)?.olaylar).toHaveLength(4);
    expect(z.ozet(T)?.olaylar.slice(2).map((x) => x.ajanId)).toEqual(['a1', 'a2']);
    z.olay(T, o('SubagentStop', { ajanId: 'a1' }));
    z.olay(T, o('SubagentStart', { ajanId: 'a3' }));
    expect(z.ozet(T)?.olaylar.slice(2).map((x) => x.ajanId)).toEqual(['a2', 'a3']);
  });

  it('SessionStart sıfırlar; eski oturumun gecikmiş olayı yok sayılır; SessionEnd ve sil özeti kaldırır', () => {
    const yeni = randomUUID();
    const z = ozetle(o('SessionStart'), o('PermissionRequest'), { olay: 'SessionStart', sessionId: yeni });
    expect(z.ozet(T)).toEqual({ sessionId: yeni, olaylar: [] });
    z.olay(T, o('PreToolUse'));
    expect(z.ozet(T)?.olaylar).toEqual([]);
    z.olay(T, { olay: 'SessionEnd', sessionId: yeni });
    expect(z.ozet(T)).toBeUndefined();
    // Kaydı olmayan oturumda bitiş olayı özet kurmaz, ara olay kurar.
    z.olay(T, o('Stop'));
    expect(z.ozet(T)).toBeUndefined();
    z.olay(T, o('PreToolUse'));
    expect(z.ozet(T)?.olaylar).toHaveLength(1);
    z.sil(T);
    expect(z.ozet(T)).toBeUndefined();
  });

  it('eski oturumun geç gelen SessionEnd\'i yeni oturumun beklemesini silmez (/resume)', () => {
    const yeni = randomUUID();
    const z = ozetle(o('SessionStart'), { olay: 'SessionStart', sessionId: yeni }, { olay: 'PermissionRequest', sessionId: yeni });
    z.olay(T, o('SessionEnd'));
    expect(z.ozet(T)).toEqual({ sessionId: yeni, olaylar: [{ olay: 'PermissionRequest', sessionId: yeni }] });
    z.olay(T, { olay: 'SessionEnd', sessionId: yeni });
    expect(z.ozet(T)).toBeUndefined();
  });

  it('özel oturumda hedefsiz olay korunur; nesneler kopyalanır', () => {
    const olay = o('PreToolUse', { kategori: 'mcp' });
    const z = ozetle(o('SessionStart'), olay);
    olay.hedef = 'sonradan';
    expect(z.ozet(T)?.olaylar).toEqual([o('PreToolUse', { kategori: 'mcp' })]);
    expect(z.ozet(T)?.olaylar[0]).not.toHaveProperty('hedef');
  });
});

class SahtePty implements PtySureci {
  readonly pid = 44_000 + Math.floor(Math.random() * 1000);
  #cikis = new Set<(c: PtyCikisi) => void>();
  onData(): () => void { return () => undefined; }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(): void {}
  resize(): void {}
  kill(): void { this.cik(129); }
  cik(exitCode: number): void { for (const f of [...this.#cikis]) f({ exitCode }); }
}

describe('servis.liste sahne özeti', () => {
  let kok: string;
  let db: Db;
  let servis: TerminalServisi;
  afterEach(async () => {
    await servis.hepsiniKapat();
    db.kapat();
    await rm(kok, { recursive: true, force: true });
  });

  it('canlı oturumda kancanın kimliğiyle sahne döner, bitince yoktur', async () => {
    kok = realpathSync(await mkdtemp(join(tmpdir(), 'tsoz-')));
    db = dbAc(':memory:');
    migrationUygula(db);
    const veri: OfisYaml = await ofisYaml(kok);
    const ptyler: SahtePty[] = [];
    const kokCoz = (h: TerminalHedef): Promise<string> => calismaKokuCoz(h, { veri, ofisYamlYolu: join(kok, 'ofis.yaml'), ev: kok });
    servis = new TerminalServisi({
      depo: new TerminalDepo(db), akis: new TerminalAkisi({ kayitModuAcik: () => false }),
      gecmis: { disGecmis: () => Promise.resolve([]), surdurDogrula: () => Promise.reject(new Error('yok')) },
      kanca: { bagla: (s) => ({ kanca: { OFIS_SOCK: '/s', OFIS_KANCA_TOKEN: 't', OFIS_TERM_ID: s.termId }, temizle: () => undefined }) },
      yuvalar: new TerminalYuvalari(), sdkYuvalari: () => Promise.resolve([]), kayitModuAcik: () => false, etkin: () => veri,
      secim: { etkin: () => veri, hedefOner: () => Promise.resolve({ durum: 'hata' }) },
      kokCoz, hesapDizini: () => undefined, claudeBin: () => '/usr/local/bin/claude', veriDizini: join(kok, 'veri'), ofisKoku: kok,
      ptyBaslat: () => { const p = new SahtePty(); ptyler.push(p); return p; },
      ayarYaz: async ({ veriDizini, termId }) => {
        await mkdir(join(veriDizini, 'kosular', termId), { recursive: true });
        return join(veriDizini, 'kosular', termId, 'ayar.json');
      },
      kapanisBeklemeMs: 5,
    });
    const { termId, sessionId } = await servis.baslat({ hedef: { tur: 'proje', projeId: 'kukla', ad: 'kukla' }, hesapId: 'claude-ana', soru: 'x' });
    expect(servis.liste().oturumlar[0]).not.toHaveProperty('sahne');
    servis.kancaOlayi(termId, { olay: 'SessionStart', sessionId });
    // /resume: doğrulanmamış yeni kimlik DB'ye yazılmaz ama sahne onu kullanır (gecmis-sahne-3).
    const yeni = randomUUID();
    servis.kancaOlayi(termId, { olay: 'SessionStart', sessionId: yeni });
    servis.kancaOlayi(termId, { olay: 'PermissionRequest', sessionId: yeni, kategori: 'kabuk' });
    const [satir] = servis.liste().oturumlar;
    expect(satir?.sessionId).toBe(sessionId);
    expect(satir?.sahne).toEqual({ sessionId: yeni, olaylar: [{ olay: 'PermissionRequest', sessionId: yeni, kategori: 'kabuk' }] });
    ptyler[0]!.cik(0);
    await vi.waitFor(() => expect(servis.liste().oturumlar[0]?.durum).toBe('bitti'));
    expect(servis.liste().oturumlar[0]).not.toHaveProperty('sahne');
  });
});
