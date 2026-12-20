// Gömülü terminal Remote Control: `--remote-control <ad>` argv'de `--`'den önce, ad proje/hedef etiketi (prompt
// asla), kayıt modunda ve acil kapatmada bayrak yok; servis sonucu ve liste `uzaktan` taşır.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TERMINAL_HATA_KODLARI as K, type OfisYaml, type TerminalHedef } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalKur, type TerminalKatmani } from '../../src/baslat/terminal.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TERMINAL_UZAKTAN, terminalAc, type AcilisBaglami } from '../../src/terminal/acilis.js';
import type { TerminalDinleyici } from '../../src/terminal/mobilDurum.js';
import {
  terminalKomutuKur, uzakAdTemizle, type PtyCikisi, type PtySecenekleri, type PtySureci,
} from '../../src/terminal/pty.js';
import type { TerminalServisSecenekleri } from '../../src/terminal/servis.js';
import { ofisYaml } from '../orkestrasyon/yardimci.js';

const SID = '22222222-2222-4222-8222-222222222222';
const TID = '11111111-1111-4111-8111-111111111111';
const temel = { bin: '/usr/local/bin/claude', sessionId: SID, ayarYolu: '/tmp/ayar.json', chrome: false } as const;
const SORU = 'gizli müşteri sorusu';
const BASLIK = 'Prompt türevi başlık';

class SahtePty implements PtySureci {
  readonly pid = 41_000 + Math.floor(Math.random() * 1000);
  #cikis = new Set<(c: PtyCikisi) => void>();
  constructor(readonly bin: string, readonly args: readonly string[], readonly sec: PtySecenekleri) {}
  onData(): () => void { return () => undefined; }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(): void {}
  resize(): void {}
  kill(): void { this.cik(129); }
  cik(exitCode: number): void { for (const f of [...this.#cikis]) f({ exitCode }); }
}

afterEach(() => { TERMINAL_UZAKTAN.acik = true; });

describe('terminalKomutuKur uzaktan', () => {
  it('uzaktan yokken argv bugünküyle birebir aynı (yeni ve sürdür)', () => {
    expect(terminalKomutuKur({ ...temel, baslangic: { tur: 'yeni', soru: SORU, baslik: BASLIK } }).args).toEqual([
      '--session-id', SID, '--settings', '/tmp/ayar.json', '--permission-mode', 'default', '--no-chrome', '-n', BASLIK, '--', SORU,
    ]);
    expect(terminalKomutuKur({ ...temel, uzaktan: undefined, baslangic: { tur: 'yeni', soru: SORU } }).args).toEqual([
      '--session-id', SID, '--settings', '/tmp/ayar.json', '--permission-mode', 'default', '--no-chrome', '--', SORU,
    ]);
    expect(terminalKomutuKur({ ...temel, chrome: true, baslangic: { tur: 'surdur' } }).args).toEqual([
      '--resume', SID, '--settings', '/tmp/ayar.json', '--permission-mode', 'default', '--chrome',
    ]);
  });

  it('uzaktan varken bayrak ve ad `--` öncesinde; -n yok (Geçmiş başlığı proje adına çökmez); soru yalnız `--` sonrasında', () => {
    const { args } = terminalKomutuKur({ ...temel, uzaktan: { ad: 'Ai Ofis' }, baslangic: { tur: 'yeni', soru: SORU, baslik: BASLIK } });
    expect(args).toEqual([
      '--session-id', SID, '--settings', '/tmp/ayar.json', '--permission-mode', 'default', '--no-chrome',
      '--remote-control', 'Ai Ofis', '--', SORU,
    ]);
    // customTitle (-n) hiç yazılmaz: listeCocugu `customTitle ?? summary` ile CLI özetine düşer.
    expect(args).not.toContain('-n');
    const ayirici = args.indexOf('--');
    expect(args.indexOf('--remote-control')).toBeLessThan(ayirici);
    expect(args.slice(0, ayirici)).not.toContain(SORU);
    expect(args).not.toContain(BASLIK);
    expect(args.slice(ayirici + 1)).toEqual([SORU]);
  });

  it('uzakAdTemizle: kontrol karakteri, baştaki tire, 60 karakter, boş ad', () => {
    expect(uzakAdTemizle('a\nb\x1b[31mc')).toBe('a b [31mc');
    expect(uzakAdTemizle('--dangerously-skip-permissions')).toBe('dangerously-skip-permissions');
    expect(uzakAdTemizle(' - -  Proje ')).toBe('Proje');
    expect(uzakAdTemizle('x'.repeat(80))).toBe('x'.repeat(60));
    expect(uzakAdTemizle('')).toBe('Meanval Ofis');
    expect(uzakAdTemizle(' \n\t-- ')).toBe('Meanval Ofis');
    const { args } = terminalKomutuKur({ ...temel, uzaktan: { ad: '--bypassPermissions' }, baslangic: { tur: 'surdur' } });
    expect(args).toContain('bypassPermissions');
  });

  it('sürdürmede yalnız --remote-control ad eklenir', () => {
    expect(terminalKomutuKur({ ...temel, uzaktan: { ad: 'Kişisel' }, baslangic: { tur: 'surdur' } }).args).toEqual([
      '--resume', SID, '--settings', '/tmp/ayar.json', '--permission-mode', 'default', '--no-chrome', '--remote-control', 'Kişisel',
    ]);
  });
});

/** terminalAc için dar sahte servis seçenekleri. */
function acilisKur(kayitAcik: () => boolean, firlat = false) {
  const ptyler: SahtePty[] = [];
  const acilan: Parameters<TerminalDinleyici['acildi']>[0][] = [];
  const dinleyici: TerminalDinleyici = { acildi: (o) => { if (firlat) throw new Error('dinleyici'); acilan.push(o); }, girdi: () => undefined, kapandi: () => undefined };
  const s = {
    sdkYuvalari: () => Promise.resolve([]),
    etkin: () => null,
    yuvalar: { tarayiciBos: () => true, al: () => () => undefined },
    veriDizini: '/tmp/ofis-veri', ofisKoku: '/tmp', ortam: {},
    hesapDizini: () => undefined,
    claudeBin: () => '/usr/local/bin/claude',
    akis: { varMi: () => false, kaldir: () => undefined, ekle: () => undefined },
    kanca: { bagla: () => ({ kanca: { OFIS_SOCK: '/tmp/s.sock', OFIS_KANCA_TOKEN: 't', OFIS_TERM_ID: TID }, temizle: () => undefined }) },
    ayarYaz: () => Promise.resolve('/tmp/ofis-veri/kosular/x/ayar.json'),
    ptyBaslat: (bin: string, args: readonly string[], sec: PtySecenekleri) => { const p = new SahtePty(bin, args, sec); ptyler.push(p); return p; },
    depo: { ekle: () => undefined, durumGuncelle: () => true, etkinlik: () => true },
    dinleyici,
  } as unknown as TerminalServisSecenekleri;
  const b: AcilisBaglami = {
    s, saat: () => 5000, kayitDenetle: () => undefined, kayitAcik, temizlikBekle: () => Promise.resolve(),
    dizinSil: () => Promise.resolve(), kaydet: () => undefined,
  };
  const ac = (hedef: TerminalHedef) => terminalAc(b, {
    termId: TID, sessionId: SID, hedef, hesapId: 'claude-ana', hassasiyet: 'is', kok: '/tmp', mevcut: false,
    baslangic: { tur: 'yeni', soru: SORU, baslik: BASLIK },
  });
  return { ptyler, acilan, ac };
}

const projeHedefi: TerminalHedef = { tur: 'proje', projeId: 'kukla', ad: 'Kukla Proje' };

describe('terminalAc uzaktan', () => {
  it('kayıt modu kapalı: bayrak proje adıyla, uzaktan true, dinleyiciye açılış gider', async () => {
    const k = acilisKur(() => false);
    const c = await k.ac(projeHedefi);
    expect(c.uzaktan).toBe(true);
    expect(k.ptyler[0]?.args).toEqual(expect.arrayContaining(['--remote-control', 'Kukla Proje']));
    expect(k.acilan).toEqual([{ termId: TID, hedef: projeHedefi, hassasiyet: 'is', uzaktan: true, baslangic: 5000 }]);
  });

  it('kayitAcik true → bayrak yok, uzaktan false; başlık -n olarak kalır', async () => {
    const k = acilisKur(() => true);
    const c = await k.ac(projeHedefi);
    expect(c.uzaktan).toBe(false);
    expect(k.ptyler[0]?.args).not.toContain('--remote-control');
    expect(k.ptyler[0]?.args).toEqual(expect.arrayContaining(['-n', BASLIK]));
    expect(k.acilan[0]?.uzaktan).toBe(false);
  });

  it('kayitAcik fırlatırsa açık sayılır: bayrak yok', async () => {
    const k = acilisKur(() => { throw new Error('okunamadı'); });
    const c = await k.ac(projeHedefi);
    expect(c.uzaktan).toBe(false);
    expect(k.ptyler[0]?.args).not.toContain('--remote-control');
  });

  it('TERMINAL_UZAKTAN kapalı → bayrak yok', async () => {
    TERMINAL_UZAKTAN.acik = false;
    const k = acilisKur(() => false);
    expect((await k.ac(projeHedefi)).uzaktan).toBe(false);
    expect(k.ptyler[0]?.args).not.toContain('--remote-control');
  });

  it("kişisel hedefte ad 'Kişisel · <konu>'", async () => {
    const k = acilisKur(() => false);
    await k.ac({ tur: 'kisisel', konu: 'Banka-Dokumu' });
    const args = k.ptyler[0]?.args ?? [];
    expect(args[args.indexOf('--remote-control') + 1]).toBe('Kişisel · Banka-Dokumu');
  });

  it('dinleyici fırlatsa da açılış tamamlanır', async () => {
    const k = acilisKur(() => false, true);
    expect((await k.ac(projeHedefi)).termId).toBe(TID);
    expect(k.ptyler).toHaveLength(1);
  });
});

describe('servis uzaktan', () => {
  let kok: string;
  let db: Db;
  let sunucu: IpcSunucusu;
  let kayitModu: KayitModu;
  let veri: OfisYaml;
  let katman: TerminalKatmani;
  let ptyler: SahtePty[];

  beforeEach(async () => {
    kok = await mkdtemp(join(tmpdir(), 'tuzak-'));
    db = dbAc(':memory:');
    migrationUygula(db);
    kayitModu = new KayitModu();
    sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h.sock'), hostVersion: 'test', token: 'c4'.repeat(32), kayitModu });
    await sunucu.dinle();
    veri = await ofisYaml(kok);
    ptyler = [];
    katman = terminalKur({
      sunucu, db, kayitModu, etkin: () => veri, runtime: { binler: { claude: '/usr/local/bin/claude' } },
      yollar: { veri: join(kok, 'veri'), hostSock: join(kok, 'h.sock'), ofisYaml: join(kok, 'ofis.yaml') },
      gm: { hedefOner: () => Promise.resolve({ durum: 'hata' }) }, log: () => undefined,
      gecmisKaynagi: { listele: () => Promise.resolve([]), bilgi: () => Promise.resolve(null) },
      ptyBaslat: (bin, args, sec) => { const p = new SahtePty(bin, args, sec); ptyler.push(p); return p; },
    });
  });

  afterEach(async () => {
    await katman.kapat();
    await sunucu.kapat();
    db.kapat();
    await rm(kok, { recursive: true, force: true });
  });

  const hedef = { tur: 'proje' as const, projeId: 'kukla', ad: 'kukla' };

  async function kod(p: Promise<unknown>): Promise<string> {
    try { await p; } catch (e) { if (e instanceof IpcHatasi) return e.kod; throw e; }
    throw new Error('Hata beklenirdi');
  }

  it('kayıt modunda baslat ve surdur kayit_modu ile reddedilir, PTY açılmaz', async () => {
    kayitModu.ayarla(true);
    expect(await kod(katman.servis.baslat({ hedef, hesapId: 'claude-ana', soru: 'x' }))).toBe(K.kayitModu);
    expect(await kod(katman.servis.surdur({ termId: TID }))).toBe(K.kayitModu);
    expect(await kod(katman.servis.surdur({ sessionId: SID, hedef, hesapId: 'claude-ana' }))).toBe(K.kayitModu);
    expect(ptyler).toEqual([]);
  });

  it('baslat uzaktan:true; liste canlıda uzaktan:true, bitende alan yok; mobil kaynak canlıyı görür', async () => {
    const sonuc = await katman.servis.baslat({ hedef, hesapId: 'claude-ana', soru: SORU });
    expect(sonuc.uzaktan).toBe(true);
    expect(ptyler[0]?.args).toEqual(expect.arrayContaining(['--remote-control', 'kukla']));
    expect(katman.servis.liste().oturumlar.find((o) => o.termId === sonuc.termId)?.uzaktan).toBe(true);
    expect(katman.mobil.oturumlar(0, 10)).toEqual([expect.objectContaining({ termId: sonuc.termId, durum: 'calisiyor', uzaktan: true })]);
    ptyler[0]?.cik(0);
    await vi.waitFor(() => expect(katman.servis.liste().oturumlar[0]?.durum).toBe('bitti'));
    expect('uzaktan' in (katman.servis.liste().oturumlar[0] ?? {})).toBe(false);
    expect(katman.mobil.oturumlar(0, 10)).toEqual([expect.objectContaining({ termId: sonuc.termId, durum: 'bitti', uzaktan: false })]);
  });

  it('düzgün host kapanışında kesilen terminal sonraki açılışta acilistaKesilen sayılır (bir kez)', async () => {
    // Her "host açılışı" kendi IPC sunucusunu kurar (metot kaydı tekildir); dinlemesi gerekmez.
    const kur = (): TerminalKatmani => terminalKur({
      sunucu: new IpcSunucusu({ soketYolu: join(kok, 'h2.sock'), hostVersion: 'test', token: 'c4'.repeat(32), kayitModu }), db, kayitModu, etkin: () => veri, runtime: { binler: { claude: '/usr/local/bin/claude' } },
      yollar: { veri: join(kok, 'veri'), hostSock: join(kok, 'h.sock'), ofisYaml: join(kok, 'ofis.yaml') },
      gm: { hedefOner: () => Promise.resolve({ durum: 'hata' }) }, log: () => undefined,
      gecmisKaynagi: { listele: () => Promise.resolve([]), bilgi: () => Promise.resolve(null) },
      ptyBaslat: (bin, args, sec) => { const p = new SahtePty(bin, args, sec); ptyler.push(p); return p; },
    });
    const { termId } = await katman.servis.baslat({ hedef, hesapId: 'claude-ana', soru: SORU });
    expect(katman.mobil.acilistaKesilen).toBe(0);
    await katman.kapat();
    katman = kur();
    expect(katman.mobil.acilistaKesilen).toBe(1);
    expect(katman.mobil.oturumlar(0, 10)).toEqual([expect.objectContaining({ termId, durum: 'kesildi' })]);
    await katman.kapat();
    katman = kur();
    expect(katman.mobil.acilistaKesilen).toBe(0);
  });
});
