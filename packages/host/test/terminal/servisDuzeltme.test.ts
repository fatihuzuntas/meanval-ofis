// D2 düzeltmeleri: termId ile sürdürme (güncel session_id, kayıtlı hedef/hesap), kişisel opak hedef_id,
// güven reddinin yalnız exit 1 olması, izinli anahtar dışı ortam değerinin okunmaması ve kesik dizin temizliği.
import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TERMINAL_HATA_KODLARI as K, type OfisYaml, type TerminalHedef } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kesilenDizinleriTemizle, terminalKur } from '../../src/baslat/terminal.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TerminalAkisi } from '../../src/terminal/akis.js';
import { calismaKokuCoz, kisiselKonuEslemesi } from '../../src/terminal/calismaAlani.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import { hedefKimligi } from '../../src/terminal/gecmis.js';
import { terminalOrtami, type PtyCikisi, type PtySecenekleri, type PtySureci } from '../../src/terminal/pty.js';
import { TerminalServisi } from '../../src/terminal/servis.js';
import { TerminalYuvalari } from '../../src/terminal/yuva.js';
import { ofisYaml } from '../orkestrasyon/yardimci.js';

class SahtePty implements PtySureci {
  readonly pid = 41_000 + Math.floor(Math.random() * 1000);
  #cikis = new Set<(c: PtyCikisi) => void>();
  constructor(readonly args: readonly string[], readonly sec: PtySecenekleri) {}
  onData(): () => void { return () => undefined; }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(): void {}
  resize(): void {}
  kill(): void { this.cik(129); }
  cik(exitCode: number): void { for (const f of [...this.#cikis]) f({ exitCode }); }
}

let kok: string;
let ev: string;
let db: Db;
let veri: OfisYaml;
let servis: TerminalServisi;
let ptyler: SahtePty[];
let dogrulanan: [string, TerminalHedef, string][];
let disHedefler: TerminalHedef[];
let simdi: number;

beforeEach(async () => {
  kok = realpathSync(await mkdtemp(join(tmpdir(), 'tsd-')));
  ev = join(kok, 'ev');
  db = dbAc(':memory:');
  migrationUygula(db);
  veri = await ofisYaml(kok);
  ptyler = [];
  dogrulanan = [];
  disHedefler = [];
  simdi = 1_000_000;
  const kokCoz = (h: TerminalHedef): Promise<string> => calismaKokuCoz(h, { veri, ofisYamlYolu: join(kok, 'ofis.yaml'), ev });
  servis = new TerminalServisi({
    depo: new TerminalDepo(db),
    akis: new TerminalAkisi({ kayitModuAcik: () => false }),
    gecmis: {
      disGecmis: (h) => { disHedefler.push(h); return Promise.resolve([]); },
      // /clear kimliği bu testlerde hesapta ve klasörde bulunur (ayrıntı oturumKimligi.test.ts'te).
      oturumDogrula: () => Promise.resolve(true),
      surdurDogrula: async (sessionId, hedef, hesapId) => {
        dogrulanan.push([sessionId, hedef, hesapId]);
        return { sessionId, kok: await kokCoz(hedef), hesapDizini: undefined };
      },
    },
    kanca: { bagla: (s) => ({ kanca: { OFIS_SOCK: '/s', OFIS_KANCA_TOKEN: 't', OFIS_TERM_ID: s.termId }, temizle: () => undefined }) },
    yuvalar: new TerminalYuvalari(),
    sdkYuvalari: () => Promise.resolve([]),
    kayitModuAcik: () => false,
    etkin: () => veri,
    secim: { etkin: () => veri, hedefOner: () => Promise.resolve({ durum: 'hata' }), ev },
    kokCoz,
    kisiselKonular: () => kisiselKonuEslemesi(veri, ev),
    hesapDizini: () => undefined,
    claudeBin: () => '/usr/local/bin/claude',
    veriDizini: join(kok, 'veri'),
    ofisKoku: kok,
    ptyBaslat: (_bin, args, sec) => {
      const p = new SahtePty(args, sec);
      ptyler.push(p);
      return p;
    },
    ayarYaz: async ({ veriDizini, termId }) => {
      await mkdir(join(veriDizini, 'kosular', termId), { recursive: true });
      return join(veriDizini, 'kosular', termId, 'ayar.json');
    },
    kapanisBeklemeMs: 5,
    saat: () => simdi,
  });
});

afterEach(async () => {
  await servis.hepsiniKapat();
  db.kapat();
  await rm(kok, { recursive: true, force: true });
});

const proje: TerminalHedef = { tur: 'proje', projeId: 'kukla', ad: 'kukla' };
const depo = (): TerminalDepo => new TerminalDepo(db);

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof IpcHatasi) return e.kod;
    throw e;
  }
  return 'hata-yok';
}

async function bitir(pty: SahtePty, termId: string, kod = 0): Promise<void> {
  pty.cik(kod);
  await vi.waitFor(() => expect(depo().getir(termId)?.durum).toBe('bitti'));
}

let baglantiNo = 0;
function durumlar(termId: string): { durum?: string; cikisKodu?: number | null }[] {
  const c: { tur: string; durum?: string; cikisKodu?: number | null }[] = [];
  baglantiNo += 1;
  servis.abone(termId, { baglantiNo, kapaninca: () => undefined, cerceveGonder: (f) => { c.push(f as (typeof c)[number]); return true; } });
  return c;
}

describe('terminal.surdur {termId}', () => {
  it('depodaki güncel session_id (/clear sonrası) ve kayıtlı hedef/hesap kullanılır', async () => {
    const { termId, sessionId } = await servis.baslat({ hedef: proje, hesapId: 'claude-yedek', soru: 'x' });
    const yeni = randomUUID();
    servis.kancaOlayi(termId, { olay: 'SessionStart', sessionId });
    servis.kancaOlayi(termId, { olay: 'SessionStart', sessionId: yeni });
    // DB yazımı doğrulamayı bekler: Stop'ta yazılır.
    expect(depo().getir(termId)?.sessionId).toBe(sessionId);
    servis.kancaOlayi(termId, { olay: 'Stop', sessionId: yeni });
    await vi.waitFor(() => expect(depo().getir(termId)?.sessionId).toBe(yeni));
    await bitir(ptyler[0]!, termId);
    expect(await servis.surdur({ termId })).toEqual({ termId, uzaktan: true });
    expect(ptyler[1]!.args.slice(0, 2)).toEqual(['--resume', yeni]);
    expect(dogrulanan).toEqual([[yeni, { tur: 'proje', projeId: 'kukla', ad: 'kukla' }, 'claude-yedek']]);
    expect(depo().getir(termId)?.durum).toBe('canli');
  });

  it('bilinmeyen termId terminal_yok', async () => {
    expect(await hataKodu(servis.surdur({ termId: randomUUID() }))).toBe(K.terminalYok);
    expect(ptyler).toHaveLength(0);
  });
});

describe('terminal.liste', () => {
  it('son 200 satıra girmeyen canlı PTY toplamda sayılır', async () => {
    const { termId } = await servis.baslat({ hedef: proje, hesapId: 'claude-ana', soru: 'x' });
    const terminalDeposu = depo();
    for (let i = 1; i <= 200; i++) {
      terminalDeposu.ekle({
        termId: randomUUID(), sessionId: randomUUID(), hedefTur: 'proje', hedefId: 'kukla',
        hesapId: 'claude-ana', hassasiyet: 'is', durum: 'bitti', baslangic: simdi + i,
      });
    }
    const liste = servis.liste();
    expect(liste.oturumlar).toHaveLength(200);
    expect(liste.oturumlar.some((o) => o.termId === termId)).toBe(false);
    expect(liste.canliSayisi).toBe(1);
    await bitir(ptyler[0]!, termId);
    expect(servis.liste().canliSayisi).toBe(0);
  });
});

describe('kişisel hedef opak kimlik', () => {
  it('ofis.db konu adını tutmaz; liste ve termId ile sürdürme konuyu diskteki klasörden çözer', async () => {
    const hedef: TerminalHedef = { tur: 'kisisel', konu: 'saglik-randevusu' };
    const { termId } = await servis.baslat({ hedef, hesapId: 'claude-ana', soru: 'x' });
    const satir = depo().getir(termId);
    expect(satir).toMatchObject({ hedefTur: 'kisisel', hassasiyet: 'ozel' });
    expect(satir?.hedefId).toMatch(/^k_[0-9a-f]{16}$/);
    expect(JSON.stringify(db.all('SELECT * FROM terminal_oturumu'))).not.toContain('saglik');
    expect(servis.liste().oturumlar.map((o) => o.hedef)).toEqual([hedef]);
    await bitir(ptyler[0]!, termId);
    await servis.surdur({ termId });
    expect(dogrulanan.at(-1)?.[1]).toEqual(hedef);
    // Klasör yoksa satır gizlenir, canlı PTY sayılır.
    await rm(join(ev, 'Documents', 'Kisisel', 'saglik-randevusu'), { recursive: true });
    expect(servis.liste()).toEqual({ oturumlar: [], canliSayisi: 1 });
    await bitir(ptyler[1]!, termId);
    expect(servis.liste()).toEqual({ oturumlar: [], canliSayisi: 0 });
    expect(await hataKodu(servis.surdur({ termId }))).toBe(K.hedefGecersiz);
  });

  it('büyük/küçük harf farklı konu diskteki klasöre kanonikleşir; liste, surdur ve disGecmis aynı kimliği kullanır', async () => {
    await mkdir(join(ev, 'Documents', 'Kisisel', 'is'), { recursive: true });
    const { termId } = await servis.baslat({ hedef: { tur: 'kisisel', konu: 'Is' }, hesapId: 'claude-ana', soru: 'x' });
    const kimlik = depo().getir(termId)?.hedefId;
    expect(kimlik).toBe(hedefKimligi({ tur: 'kisisel', konu: 'is' }).hedefId);
    expect(servis.liste().oturumlar.map((o) => o.hedef)).toEqual([{ tur: 'kisisel', konu: 'is' }]);
    await servis.disGecmis({ hedef: { tur: 'kisisel', konu: 'IS' }, hesapId: 'claude-ana' });
    expect(disHedefler.map((h) => hedefKimligi(h).hedefId)).toEqual([kimlik]);
    await bitir(ptyler[0]!, termId);
    expect(await servis.surdur({ termId })).toEqual({ termId, uzaktan: true });
    expect(dogrulanan.at(-1)?.[1]).toEqual({ tur: 'kisisel', konu: 'is' });
    // Eşleşen klasör yoksa konu aynen kalır.
    const yeni = await servis.baslat({ hedef: { tur: 'kisisel', konu: 'Yeni' }, hesapId: 'claude-ana', soru: 'x' });
    expect(depo().getir(yeni.termId)?.hedefId).toBe(hedefKimligi({ tur: 'kisisel', konu: 'Yeni' }).hedefId);
  });
});

describe('SessionStart öncesi çıkış', () => {
  it('yalnız exit 1 güven reddidir; diğer sıfır dışı kod bitti + çıkış kodu', async () => {
    const ilk = await servis.baslat({ hedef: proje, hesapId: 'claude-ana', soru: 'x' });
    const c1 = durumlar(ilk.termId);
    await bitir(ptyler[0]!, ilk.termId, 2);
    expect(c1.at(-1)).toMatchObject({ durum: 'bitti', cikisKodu: 2 });
    expect(depo().getir(ilk.termId)).toMatchObject({ durum: 'bitti', cikisKodu: 2 });
    const iki = await servis.baslat({ hedef: proje, hesapId: 'claude-ana', soru: 'x' });
    const c2 = durumlar(iki.termId);
    simdi += 1000;
    await bitir(ptyler[1]!, iki.termId, 1);
    expect(c2.at(-1)).toMatchObject({ durum: 'guvenReddi', cikisKodu: 1 });
    // SessionStart görüldükten sonra exit 1 güven reddi değildir.
    const uc = await servis.baslat({ hedef: proje, hesapId: 'claude-ana', soru: 'x' });
    const c3 = durumlar(uc.termId);
    servis.kancaOlayi(uc.termId, { olay: 'SessionStart', sessionId: uc.sessionId });
    await bitir(ptyler[2]!, uc.termId, 1);
    expect(c3.at(-1)).toMatchObject({ durum: 'bitti', cikisKodu: 1 });
  });
});

describe('terminal ortamı', () => {
  it('yalnız izinli anahtarların değeri okunur; PWD ve SDK kapatmaları eklenir, CLAUDE_* mirası yok', () => {
    const okunan: string[] = [];
    const ham: NodeJS.ProcessEnv = {
      PATH: '/usr/bin', HOME: '/ev', LC_ALL: 'tr_TR.UTF-8', CLAUDE_CODE_OAUTH_TOKEN: 'gizli', CLAUDE_CODE_CHILD_SESSION: '1',
      CLAUDECODE: '1', ANTHROPIC_API_KEY: 'gizli', DISABLE_TELEMETRY: '0',
    };
    const kaynak = new Proxy(ham, {
      get(h, ad, r) {
        if (typeof ad === 'string') okunan.push(ad);
        return Reflect.get(h, ad, r) as unknown;
      },
    });
    const env = terminalOrtami(kaynak, { kanca: { OFIS_SOCK: '/s', OFIS_KANCA_TOKEN: 't', OFIS_TERM_ID: 'x' }, cwd: '/proje' });
    expect(okunan.filter((a) => /CLAUDE|ANTHROPIC|DISABLE/.test(a))).toEqual([]);
    expect(env).toMatchObject({
      PWD: '/proje', LC_ALL: 'tr_TR.UTF-8', HOME: '/ev', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1',
    });
    expect(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBeUndefined();
    expect(env.CLAUDE_CODE_CHILD_SESSION).toBeUndefined();
    expect(env.CLAUDECODE).toBeUndefined();
    expect(() => terminalOrtami({}, { kanca: { OFIS_SOCK: '/s', OFIS_KANCA_TOKEN: 't', OFIS_TERM_ID: 'x' }, cwd: 'goreli' })).toThrow();
  });
});

describe('kesik oturum dizinleri', () => {
  const ekle = (termId: string, durum: 'canli' | 'bitti' | 'kesildi'): void => {
    depo().ekle({ termId, sessionId: randomUUID(), hedefTur: 'proje', hedefId: 'kukla', hesapId: 'a', hassasiyet: 'ozel', baslangic: 1, durum });
  };

  it('kesildi/bitti dizinleri (ekler dahil) silinir; canlı, bağ ve başka sahip korunur; idempotent', async () => {
    const kosular = join(kok, 'veri', 'kosular');
    const [kesik, canli, bagli] = [randomUUID(), randomUUID(), randomUUID()];
    ekle(kesik, 'kesildi');
    ekle(canli, 'canli');
    ekle(bagli, 'kesildi');
    ekle(randomUUID(), 'bitti');
    await mkdir(join(kosular, kesik, 'ekler'), { recursive: true });
    await writeFile(join(kosular, kesik, 'ekler', 'gorsel.png'), 'x');
    await mkdir(join(kosular, canli), { recursive: true });
    await mkdir(join(kok, 'dis'));
    await writeFile(join(kok, 'dis', 'korunur'), 'x');
    await symlink(join(kok, 'dis'), join(kosular, bagli));
    expect(kesilenDizinleriTemizle(depo(), kosular, (process.getuid?.() ?? 0) + 1)).toBe(0);
    expect(existsSync(join(kosular, kesik))).toBe(true);
    expect(kesilenDizinleriTemizle(depo(), kosular)).toBe(1);
    expect(existsSync(join(kosular, kesik))).toBe(false);
    expect(existsSync(join(kosular, canli))).toBe(true);
    expect(existsSync(join(kok, 'dis', 'korunur'))).toBe(true);
    expect(kesilenDizinleriTemizle(depo(), kosular)).toBe(0);
  });

  it('açılışta yarım kalan oturum kesildi olur; ayar dizini, eski ve yeni ek dizini silinir', async () => {
    const termId = randomUUID();
    ekle(termId, 'canli');
    const dizin = join(kok, 'veri', 'kosular', termId, 'ekler');
    await mkdir(dizin, { recursive: true });
    const ekDizini = join(kok, 'veri-ekler', termId);
    await mkdir(ekDizini, { recursive: true });
    await writeFile(join(ekDizini, '1-a.png'), 'x');
    const sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h.sock'), hostVersion: 'test', token: 'c3'.repeat(32) });
    const katman = terminalKur({
      sunucu, db, kayitModu: new KayitModu(), etkin: () => veri, runtime: null,
      yollar: { veri: join(kok, 'veri'), hostSock: join(kok, 'h.sock'), ofisYaml: join(kok, 'ofis.yaml') },
      gm: { hedefOner: () => Promise.resolve({ durum: 'hata' }) }, log: () => undefined,
    });
    expect(depo().getir(termId)?.durum).toBe('kesildi');
    expect(existsSync(join(kok, 'veri', 'kosular', termId))).toBe(false);
    expect(existsSync(ekDizini)).toBe(false);
    await katman.kapat();
  });
});
