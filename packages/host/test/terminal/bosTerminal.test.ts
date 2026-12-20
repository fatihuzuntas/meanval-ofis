// Boş (görevsiz) Claude terminali: soru yoksa argv'de `--` yok, PTY'ye kendiliğinden yazım yok (sıfır token);
// seçim açık hedefte GM'siz döner, hedefsiz ve sorusuz hedef_gecersiz; kayıt modunda kayit_modu.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TERMINAL_HATA_KODLARI as K, type OfisYaml } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalKur, type TerminalKatmani } from '../../src/baslat/terminal.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { terminalKomutuKur, type PtyCikisi, type PtySecenekleri, type PtySureci } from '../../src/terminal/pty.js';
import type { HedefOnerisi } from '../../src/terminal/secim.js';
import { ofisYaml } from '../orkestrasyon/yardimci.js';

const TOKEN = 'c4'.repeat(32);
const SESSION = '22222222-2222-4222-8222-222222222222';

class SahtePty implements PtySureci {
  readonly pid = 41_000;
  readonly yazilan: string[] = [];
  #cikis = new Set<(c: PtyCikisi) => void>();
  constructor(readonly args: readonly string[], readonly sec: PtySecenekleri) {}
  onData(): () => void { return () => undefined; }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(v: string): void { this.yazilan.push(v); }
  resize(): void {}
  kill(): void { for (const f of [...this.#cikis]) f({ exitCode: 129 }); }
}

let kok: string;
let db: Db;
let sunucu: IpcSunucusu;
let kayitModu: KayitModu;
let veri: OfisYaml;
let katman: TerminalKatmani;
let ptyler: SahtePty[];
let hedefOner: ReturnType<typeof vi.fn<(soru: string) => Promise<HedefOnerisi>>>;

beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'tbos-'));
  db = dbAc(':memory:');
  migrationUygula(db);
  kayitModu = new KayitModu();
  sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h.sock'), hostVersion: 'test', token: TOKEN, kayitModu });
  await sunucu.dinle();
  veri = await ofisYaml(kok);
  ptyler = [];
  hedefOner = vi.fn<(soru: string) => Promise<HedefOnerisi>>(() => Promise.resolve({ durum: 'hata' }));
  katman = terminalKur({
    sunucu, db, kayitModu, etkin: () => veri, runtime: { binler: { claude: '/usr/local/bin/claude' } },
    yollar: { veri: join(kok, 'veri'), hostSock: join(kok, 'h.sock'), ofisYaml: join(kok, 'ofis.yaml') },
    gm: { hedefOner }, pompala: () => undefined, log: () => undefined,
    ptyBaslat: (_bin, args, sec) => {
      const p = new SahtePty(args, sec);
      ptyler.push(p);
      return p;
    },
  });
});

afterEach(async () => {
  await katman.kapat();
  await sunucu.kapat();
  db.kapat();
  await rm(kok, { recursive: true, force: true });
});

const hedef = { tur: 'proje' as const, projeId: 'kukla', ad: 'kukla' };

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof IpcHatasi) return e.kod;
    throw e;
  }
  throw new Error('Hata beklenirdi');
}

describe('boş Claude terminali', () => {
  it('soru yoksa argv\'de `--` ve soru yok; PTY\'ye hiçbir yazım gitmez', async () => {
    const { termId, sessionId } = await katman.servis.baslat({ hedef, hesapId: 'claude-ana' });
    const pty = ptyler[0]!;
    expect(pty.args).not.toContain('--');
    expect(pty.args.slice(0, 2)).toEqual(['--session-id', sessionId]);
    expect(pty.args.at(-2)).toBe('--remote-control');
    await new Promise((r) => setTimeout(r, 50));
    expect(pty.yazilan).toEqual([]);
    expect(hedefOner).not.toHaveBeenCalled();
    expect(katman.servis.kapat(termId)).toEqual({ ok: true });
  });

  it('komut kurucu: yeni ve sürdürmede boş ya da verilmemiş soru `--` eklemez; soru varsa en sonda', () => {
    const temel = { bin: '/usr/local/bin/claude', sessionId: SESSION, ayarYolu: '/tmp/ayar.json', chrome: false };
    for (const baslangic of [
      { tur: 'yeni' as const }, { tur: 'yeni' as const, soru: '' }, { tur: 'surdur' as const }, { tur: 'surdur' as const, soru: '' },
    ]) {
      expect(terminalKomutuKur({ ...temel, baslangic }).args).not.toContain('--');
    }
    expect(terminalKomutuKur({ ...temel, baslangic: { tur: 'yeni', soru: 'selam', baslik: 'B' } }).args.slice(-4))
      .toEqual(['-n', 'B', '--', 'selam']);
    expect(terminalKomutuKur({ ...temel, baslangic: { tur: 'surdur', soru: 'devam' } }).args.slice(-2)).toEqual(['--', 'devam']);
  });

  it('seçim: açık hedefte soru olmadan GM çağrılmadan hedef ve hesap döner', async () => {
    expect(await katman.servis.secim({ projeId: 'kukla' })).toMatchObject({
      hedef: { tur: 'proje', projeId: 'kukla' }, hesapId: 'claude-ana', guven: 'acik',
    });
    expect(await katman.servis.secim({ kisiselKonu: 'genel' })).toMatchObject({ hedef: { tur: 'kisisel' }, guven: 'acik' });
    expect(hedefOner).not.toHaveBeenCalled();
  });

  it('seçim: hedef de soru da yoksa GM\'siz hedef_gecersiz', async () => {
    expect(await hataKodu(katman.servis.secim({}))).toBe(K.hedefGecersiz);
    expect(hedefOner).not.toHaveBeenCalled();
  });

  it('kayıt modunda boş terminal seçimi ve başlatması kayit_modu', async () => {
    kayitModu.ayarla(true);
    expect(await hataKodu(katman.servis.secim({ projeId: 'kukla' }))).toBe(K.kayitModu);
    expect(await hataKodu(katman.servis.baslat({ hedef, hesapId: 'claude-ana' }))).toBe(K.kayitModu);
    expect(ptyler).toEqual([]);
  });
});
