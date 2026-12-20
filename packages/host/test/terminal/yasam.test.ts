// Gömülü terminal yaşam döngüsü (Kalem 8): sahte PTY ile baslat → SessionStart → çıkış, güven reddi, çift baslat,
// beyaz liste ortam, bypass reddi, boşta kapanma, kayıt modu, /clear sonrası session_id ve kanca metot yetkisi.
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTOKOL_SURUMU, TERMINAL_HATA_KODLARI as K, YanitSemasi, type OfisYaml } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bostaMi } from '../../src/baslat/bosta.js';
import { terminalKur, type TerminalKatmani } from '../../src/baslat/terminal.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TerminalAkisi } from '../../src/terminal/akis.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import type { DisOturumKaydi } from '../../src/terminal/listeCocugu.js';
import {
  bayraklariDenetle, terminalKomutuKur, YasakBayrakHatasi, type PtyCikisi, type PtySecenekleri, type PtySureci,
} from '../../src/terminal/pty.js';
import { terminalKuyrukOgeleri } from '../../src/terminal/yuva.js';
import { Istemci } from '../yardimci/istemci.js';
import { ofisYaml } from '../orkestrasyon/yardimci.js';
import { TERMINAL_UZAKTAN } from '../../src/terminal/acilis.js';

const TOKEN = 'c3'.repeat(32);
const BEYAZ_LISTE = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'TMPDIR', 'TERM', 'COLORTERM', 'CLAUDE_CONFIG_DIR',
  'OFIS_SOCK', 'OFIS_KANCA_TOKEN', 'OFIS_TERM_ID', 'PWD',
  'DISABLE_TELEMETRY', 'DISABLE_ERROR_REPORTING',
]);

class SahtePty implements PtySureci {
  readonly pid = 40_000 + Math.floor(Math.random() * 1000);
  readonly yazilan: string[] = [];
  readonly boyutlar: [number, number][] = [];
  #veri = new Set<(v: string | Uint8Array) => void>();
  #cikis = new Set<(c: PtyCikisi) => void>();
  constructor(readonly bin: string, readonly args: readonly string[], readonly sec: PtySecenekleri) {}
  onData(f: (v: string | Uint8Array) => void): () => void { this.#veri.add(f); return () => this.#veri.delete(f); }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(v: string): void { this.yazilan.push(v); }
  resize(c: number, r: number): void { this.boyutlar.push([c, r]); }
  kill(): void { this.cik(129); }
  veriVer(v: string): void { for (const f of this.#veri) f(v); }
  cik(exitCode: number): void { for (const f of [...this.#cikis]) f({ exitCode }); }
}

let kok: string;
let db: Db;
let sunucu: IpcSunucusu;
let kayitModu: KayitModu;
let veri: OfisYaml;
let katman: TerminalKatmani;
let ptyler: SahtePty[];
let ptyHatasi = false;
let pompala: ReturnType<typeof vi.fn<() => void>>;
/** Sahte dış geçmiş: /clear kimliğinin hesapta ve klasörde doğrulanması. */
let bilinen: Map<string, DisOturumKaydi>;
let kaydirma: number;
const temizlik: (() => unknown)[] = [];

beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'tyas-'));
  db = dbAc(':memory:');
  migrationUygula(db);
  kayitModu = new KayitModu();
  sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h.sock'), hostVersion: 'test', token: TOKEN, kayitModu });
  // Git kancasının metodu: terminal token'ı yetkisiz, koşu token'ı kapıdan geçer.
  sunucu.metotKaydet('kanca.onayIste', () => { throw new IpcHatasi('uygulanmadi', 'taslak'); }, { roller: ['kanca'] });
  await sunucu.dinle();
  veri = await ofisYaml(kok);
  ptyler = [];
  ptyHatasi = false;
  pompala = vi.fn<() => void>();
  bilinen = new Map();
  kaydirma = 0;
  katman = terminalKur({
    sunucu, db, kayitModu, etkin: () => veri, runtime: { binler: { claude: '/usr/local/bin/claude' } },
    yollar: { veri: join(kok, 'veri'), hostSock: join(kok, 'h.sock'), ofisYaml: join(kok, 'ofis.yaml') },
    gm: { hedefOner: () => Promise.resolve({ durum: 'hata' }) }, pompala, log: () => undefined,
    saat: () => Date.now() + kaydirma,
    gecmisKaynagi: { listele: () => Promise.resolve([...bilinen.values()]), bilgi: (_k, id) => Promise.resolve(bilinen.get(id) ?? null) },
    ptyBaslat: (bin, args, sec) => {
      if (ptyHatasi) throw new Error('spawn başarısız');
      const p = new SahtePty(bin, args, sec);
      ptyler.push(p);
      return p;
    },
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await katman.kapat();
  await sunucu.kapat();
  db.kapat();
  await rm(kok, { recursive: true, force: true });
});

const hedef = { tur: 'proje' as const, projeId: 'kukla', ad: 'kukla' };
const baslat = (soru = 'merhaba') => katman.servis.baslat({ hedef, hesapId: 'claude-ana', soru });
const depo = (): TerminalDepo => new TerminalDepo(db);

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof IpcHatasi) return e.kod;
    throw e;
  }
  throw new Error('Hata beklenirdi');
}

async function kancaIstemcisi(pty: SahtePty): Promise<Istemci> {
  const istemci = await Istemci.ac(pty.sec.env.OFIS_SOCK ?? '');
  temizlik.push(() => istemci.soket.destroy());
  istemci.gonder({ protocolVersion: PROTOKOL_SURUMU, token: pty.sec.env.OFIS_KANCA_TOKEN, rol: 'kanca' });
  await istemci.bekle(1);
  return istemci;
}

async function cagir(istemci: Istemci, method: string, params: unknown): Promise<ReturnType<typeof YanitSemasi.parse>> {
  const once = istemci.satirlar.length;
  istemci.gonder({ v: PROTOKOL_SURUMU, id: randomUUID(), method, params });
  const satirlar = await istemci.bekle(once + 1);
  return YanitSemasi.parse(satirlar[once]);
}

function abone(termId: string): { tur: string; durum?: string }[] {
  const cerceveler: { tur: string; durum?: string }[] = [];
  katman.servis.abone(termId, {
    baglantiNo: 7, kapaninca: () => undefined,
    cerceveGonder: (c) => { cerceveler.push(c as { tur: string; durum?: string }); return true; },
  });
  return cerceveler;
}

describe('gömülü terminal yaşam döngüsü', () => {
  it('baslat → SessionStart → çıkış: bitti; yuva, token ve ayar dizini temizlenir', async () => {
    const { termId, sessionId } = await baslat();
    const pty = ptyler[0]!;
    expect(pty.bin).toBe('/usr/local/bin/claude');
    expect(pty.args).toEqual([
      '--session-id', sessionId, '--settings', join(kok, 'veri', 'kosular', termId, 'ayar.json'),
      '--permission-mode', 'bypassPermissions', '--no-chrome', '--remote-control', 'kukla', '--', 'merhaba',
    ]);
    expect(pty.sec.cwd).toBe(realpathSync(veri.projeler!.kukla!.yol!));
    expect(depo().getir(termId)?.durum).toBe('canli');
    expect(terminalKuyrukOgeleri(db)).toMatchObject([{ yazar: true, onayBekliyor: true, hesapId: 'claude-ana' }]);
    const cerceveler = abone(termId);
    const istemci = await kancaIstemcisi(pty);
    expect(await cagir(istemci, 'kanca.terminalOlay', { olay: { olay: 'SessionStart', sessionId } })).toMatchObject({ ok: true });
    pty.veriVer('selam');
    pty.cik(0);
    await vi.waitFor(() => expect(cerceveler.at(-1)).toMatchObject({ tur: 'terminal.durum', durum: 'bitti' }));
    expect(cerceveler.map((c) => c.tur)).toEqual(['terminal.sahne', 'terminal.veri', 'terminal.durum']);
    await vi.waitFor(() => expect(existsSync(join(kok, 'veri', 'kosular', termId))).toBe(false));
    expect(depo().getir(termId)).toMatchObject({ durum: 'bitti', cikisKodu: 0 });
    expect(katman.canliSayisi()).toBe(0);
    expect(terminalKuyrukOgeleri(db)).toEqual([]);
    expect(pompala).toHaveBeenCalled();
    // Token çıkışta iptal: bağlantı koparılır ve yeni el sıkışma reddedilir.
    await istemci.kapanmayiBekle();
  });

  it('SessionStart görülmeden exit 1: güven reddi çerçevesi', async () => {
    const { termId } = await baslat();
    const cerceveler = abone(termId);
    // Eşik altındaki exit 1 başlatma hatasıdır (servisKapanis.test.ts); diyalog en az 1 sn açık kalmıştır.
    kaydirma = 1000;
    ptyler[0]!.cik(1);
    await vi.waitFor(() => expect(cerceveler.at(-1)).toMatchObject({ tur: 'terminal.durum', durum: 'guvenReddi' }));
    await vi.waitFor(() => expect(depo().getir(termId)).toMatchObject({ durum: 'bitti', cikisKodu: 1 }));
  });

  it('çift baslat tek PTY açar; ikincisi oturum_mesgul', async () => {
    const sonuclar = await Promise.allSettled([baslat(), baslat()]);
    expect(sonuclar.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
    const ret = sonuclar.find((s) => s.status === 'rejected');
    expect((ret as PromiseRejectedResult).reason).toMatchObject({ kod: K.oturumMesgul });
    expect(ptyler).toHaveLength(1);
  });

  it('ortam beyaz listededir: CLAUDE_*/CLAUDECODE mirası ve sır geçmez', async () => {
    vi.stubEnv('CLAUDE_CODE_CHILD_SESSION', '1');
    vi.stubEnv('CLAUDECODE', '1');
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'gizli');
    vi.stubEnv('ANTHROPIC_API_KEY', 'gizli');
    vi.stubEnv('NODE_OPTIONS', '--require x');
    vi.stubEnv('LC_ALL', 'tr_TR.UTF-8');
    const { termId } = await baslat();
    const env = ptyler[0]!.sec.env;
    expect(Object.keys(env).filter((a) => !BEYAZ_LISTE.has(a) && !a.startsWith('LC_'))).toEqual([]);
    expect(Object.keys(env).filter((a) => /^CLAUDE/.test(a))).toEqual([]);
    expect(env).toMatchObject({ TERM: 'xterm-256color', COLORTERM: 'truecolor', OFIS_TERM_ID: termId, LC_ALL: 'tr_TR.UTF-8' });
    // PWD bilinçli olarak çalışma kökü; SDK koşusundaki telemetri/hata raporu/trafik kapatmaları aynen.
    expect(env).toMatchObject({ PWD: ptyler[0]!.sec.cwd, DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' });
    expect(env.PATH?.split(':')[0]).toBe('/usr/local/bin');
  });

  it('--dangerously-* bayrakları komut kurucuda reddedilir, bypassPermissions kipi kabul; soru `--` sonrasında serbesttir', async () => {
    const temel = { bin: '/x/claude', sessionId: randomUUID(), ayarYolu: '/x/ayar.json', chrome: false };
    expect(() => bayraklariDenetle(['--dangerously-skip-permissions'])).toThrow(YasakBayrakHatasi);
    expect(() => bayraklariDenetle(['--allow-dangerously-skip-permissions'])).toThrow(YasakBayrakHatasi);
    expect(() => bayraklariDenetle(['--permission-mode', 'bypassPermissions'])).not.toThrow();
    expect(() => bayraklariDenetle(['--permission-mode', 'auto'])).toThrow(YasakBayrakHatasi);
    expect(() => bayraklariDenetle(['--permission-mode'])).toThrow(YasakBayrakHatasi);
    expect(() => bayraklariDenetle(['--permission-prompt-tool', 'x'])).toThrow(YasakBayrakHatasi);
    expect(() => bayraklariDenetle(['--permission-mode=acceptEdits', '--permission-mode', 'default'])).not.toThrow();
    const soru = terminalKomutuKur({ ...temel, baslangic: { tur: 'yeni', soru: '--dangerously-skip-permissions' } });
    expect(soru.args.at(-1)).toBe('--dangerously-skip-permissions');
    // Başlık değerdir: tireleri atılır, içinde yasak sözcük geçse de bayrak sayılmaz (soru metninden türeyebilir).
    const adli = terminalKomutuKur({ ...temel, baslangic: { tur: 'yeni', soru: 'x', baslik: '--dangerously-skip-permissions' } });
    expect(adli.args).toEqual(expect.arrayContaining(['-n', 'dangerously-skip-permissions', '--permission-mode', 'default']));
    expect(adli.args.slice(0, adli.args.indexOf('--')).filter((a) => a.startsWith('-') && /dangerously/i.test(a))).toEqual([]);
    expect(terminalKomutuKur({ ...temel, baslangic: { tur: 'yeni', soru: 'x', baslik: '-- özet\n' } }).args)
      .toEqual(expect.arrayContaining(['-n', 'özet']));
    expect(terminalKomutuKur({ ...temel, baslangic: { tur: 'surdur' } }).args.slice(0, 2)).toEqual(['--resume', temel.sessionId]);
    await katman.servis.baslat({ hedef, hesapId: 'claude-ana', soru: 'x', baslik: 'bypassPermissions kipini kaldır' });
    expect(ptyler).toHaveLength(1);
    // RC açık (TERMINAL_UZAKTAN): başlık argv'ye hiç girmez; RC adı proje adıdır.
    expect(ptyler[0]?.args).toEqual(expect.arrayContaining(['--remote-control', 'kukla', '--permission-mode', 'bypassPermissions']));
    expect(ptyler[0]?.args).not.toContain('-n');
    expect(ptyler[0]?.args).not.toContain('bypassPermissions kipini kaldır');
    expect(ptyler[0]?.args).not.toContain('--dangerously-skip-permissions');
    ptyler[0]?.cik(0);
    await vi.waitFor(() => expect(readdirSync(join(kok, 'veri', 'kosular'))).toEqual([]));
    // Spawn düşerse yuva, token ve kosular/<termId> geri alınır (fail-closed).
    ptyHatasi = true;
    pompala.mockClear();
    expect(await hataKodu(baslat())).toBe(K.ptyYok);
    expect(pompala).toHaveBeenCalledTimes(1);
    expect(readdirSync(join(kok, 'veri', 'kosular'))).toEqual([]);
    expect(terminalKuyrukOgeleri(db)).toEqual([]);
  });

  it('akış kapanışı: kalan veri durumdan önce gider, abone onaylayınca akış kaldırılır', async () => {
    const T = randomUUID();
    const akis = new TerminalAkisi({ kayitModuAcik: () => false, duraklatBayt: 4, surdurBayt: 1 });
    const pty = new SahtePty('/x', [], { cwd: kok, env: {}, cols: 80, rows: 24 });
    akis.ekle(T, pty);
    const cerceveler: { tur: string; seq?: number }[] = [];
    akis.abone(T, { baglantiNo: 7, kapaninca: () => undefined, cerceveGonder: (c) => { cerceveler.push(c); return true; } });
    pty.veriVer('abcdef');
    akis.bosalt(T);
    pty.veriVer('ghi');
    const kapanis = akis.kapanisaGec(T, 'bitti', 0, 60_000);
    expect(cerceveler.map((c) => c.tur)).toEqual(['terminal.veri']);
    akis.onay(T, 7, 1);
    expect(cerceveler.map((c) => [c.tur, c.seq])).toEqual([['terminal.veri', 1], ['terminal.veri', 2], ['terminal.durum', undefined]]);
    expect(akis.varMi(T)).toBe(true);
    akis.onay(T, 7, 2);
    expect(akis.varMi(T)).toBe(false);
    await kapanis;
  });

  it('canlı PTY varken host boşta değildir', async () => {
    const kosullar = {
      db, baglantiSayisi: () => 0, calisanUygulamaVar: () => false, bekleyenBildirim: () => 0, etkin: () => null,
      canliTerminal: () => katman.canliSayisi(),
    };
    expect(bostaMi(kosullar)).toBe(true);
    await baslat();
    expect(bostaMi(kosullar)).toBe(false);
    ptyler[0]!.cik(0);
    await vi.waitFor(() => expect(bostaMi(kosullar)).toBe(true));
  });

  it('kayıt modunda seçim, başlatma, yazma ve dış geçmiş reddedilir; liste içeriksizdir', async () => {
    // RC'li oturum kayıt modunda kapatılır (uzaktanKayit.test.ts); burada RC'siz oturumun yaşadığı denetlenir.
    TERMINAL_UZAKTAN.acik = false;
    const { termId } = await baslat().finally(() => { TERMINAL_UZAKTAN.acik = true; });
    kayitModu.ayarla(true);
    expect(await hataKodu(baslat())).toBe(K.kayitModu);
    expect(await hataKodu(katman.servis.secim({ soru: 'x', projeId: 'kukla' }))).toBe(K.kayitModu);
    expect(await hataKodu(katman.servis.disGecmis({ hedef, hesapId: 'claude-ana' }))).toBe(K.kayitModu);
    expect(await hataKodu(katman.servis.surdur({ hedef, hesapId: 'claude-ana', sessionId: randomUUID() }))).toBe(K.kayitModu);
    expect(await hataKodu(Promise.resolve().then(() => katman.servis.yaz(termId, 'x')))).toBe(K.kayitModu);
    expect(await hataKodu(katman.servis.ekle(termId, 'a'.repeat(32)))).toBe(K.kayitModu);
    expect(katman.servis.liste()).toEqual({ oturumlar: [] });
    expect(ptyler).toHaveLength(1);
    kayitModu.ayarla(false);
    expect(katman.servis.liste().oturumlar.map((o) => o.termId)).toEqual([termId]);
    expect(katman.servis.yaz(termId, 'y')).toEqual({ ok: true });
    expect(ptyler[0]!.yazilan).toEqual(['y']);
  });

  it('/clear sonrası yeni session_id SessionStart ile kabul edilir, doğrulanınca Stop\'ta depoda güncellenir', async () => {
    const { termId, sessionId } = await baslat();
    const istemci = await kancaIstemcisi(ptyler[0]!);
    await cagir(istemci, 'kanca.terminalOlay', { olay: { olay: 'SessionStart', sessionId } });
    const yeni = randomUUID();
    expect(await cagir(istemci, 'kanca.terminalOlay', { olay: { olay: 'SessionStart', sessionId: yeni } })).toMatchObject({ ok: true });
    expect(depo().getir(termId)?.sessionId).toBe(sessionId);
    bilinen.set(yeni, { sessionId: yeni, baslik: 'b', lastModified: 1, cwd: ptyler[0]!.sec.cwd });
    await cagir(istemci, 'kanca.terminalOlay', { olay: { olay: 'Stop', sessionId: yeni } });
    await vi.waitFor(() => expect(depo().getir(termId)?.sessionId).toBe(yeni));
    expect(depo().sessiondanGetir(sessionId)).toBeUndefined();
    const karar = await cagir(istemci, 'kanca.kalkanSor', {
      sessionId: yeni, aracAdi: 'Bash', olgular: { kategori: 'kabuk', komut: 'pwd', cwd: ptyler[0]!.sec.cwd },
    });
    expect(karar).toMatchObject({ ok: true, result: { karar: 'izin' } });
    // Yeni oturum canlı sayılır: aynı kimlikle sürdürme reddedilir.
    expect(await hataKodu(katman.servis.surdur({ hedef, hesapId: 'claude-ana', sessionId: yeni }))).toBe(K.oturumMesgul);
  });

  it('terminal token\'ı yalnız iki kanca metodunu çağırır; kanca.onayIste yetkisiz, git token\'ı değişmez', async () => {
    await baslat();
    const istemci = await kancaIstemcisi(ptyler[0]!);
    expect(await cagir(istemci, 'kanca.onayIste', { runId: 'x' })).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    const git = await Istemci.ac(join(kok, 'h.sock'));
    temizlik.push(() => git.soket.destroy());
    git.gonder({ protocolVersion: PROTOKOL_SURUMU, token: sunucu.kancaTokenUret('kosu-1', 10_000), rol: 'kanca' });
    await git.bekle(1);
    expect(await cagir(git, 'kanca.onayIste', {})).toMatchObject({ ok: false, hata: { kod: 'uygulanmadi' } });
    const olay = { olay: { olay: 'Stop', sessionId: randomUUID() } };
    expect(await cagir(git, 'kanca.terminalOlay', olay)).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
  });

  it('host kapanışı canlı PTY\'yi sonlandırır ve kaydı kesildi yapar; açılış canlı kalanı kesildi yapar', async () => {
    const { termId } = await baslat();
    await katman.kapat();
    expect(depo().getir(termId)?.durum).toBe('kesildi');
    depo().durumGuncelle(termId, 'canli');
    const ikinci = terminalKur({
      sunucu: new IpcSunucusu({ soketYolu: join(kok, 'h2.sock'), hostVersion: 'test', token: TOKEN }), db, kayitModu,
      etkin: () => veri, runtime: null, yollar: { veri: join(kok, 'veri'), hostSock: join(kok, 'h2.sock'), ofisYaml: join(kok, 'o.yaml') },
      gm: { hedefOner: () => Promise.resolve({ durum: 'hata' }) }, log: () => undefined,
    });
    expect(depo().getir(termId)?.durum).toBe('kesildi');
    expect(await hataKodu(ikinci.servis.baslat({ hedef, hesapId: 'claude-ana', soru: 'x' }))).toBe(K.ptyYok);
    await ikinci.kapat();
  });
});
