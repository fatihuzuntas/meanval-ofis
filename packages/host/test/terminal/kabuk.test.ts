// zsh kabuk modülü: kök yalnız kayıtlı hedef, üst sınır, kayıt modu, kara liste ortam; terminalKur ile DB ve Cep
// dışında kalması, RPC yönlendirmesi (yaz/boyut/kapat/ekle kabuğa, abone ortak akıştan) ve host kapanışı.
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTOKOL_SURUMU, TERMINAL_HATA_KODLARI as K, YanitSemasi, type OfisYaml, type TerminalHedef } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalKur, type TerminalKatmani } from '../../src/baslat/terminal.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TerminalAkisi, type TerminalBaglantisi } from '../../src/terminal/akis.js';
import { calismaKokuCoz } from '../../src/terminal/calismaAlani.js';
import {
  KABUK_BIN, KABUK_ETKIN_CIKTI_MS, KABUK_SINIRI, KabukServisi, kabukOnPlanEtkinMi, kabukOrtami,
} from '../../src/terminal/kabuk.js';
import type { PtyCikisi, PtySecenekleri, PtySureci } from '../../src/terminal/pty.js';
import { Istemci } from '../yardimci/istemci.js';
import { ofisYaml } from '../orkestrasyon/yardimci.js';

const TOKEN = 'd4'.repeat(32);

class SahtePty implements PtySureci {
  readonly pid = 50_000 + Math.floor(Math.random() * 1000);
  process = '-zsh';
  readonly yazilan: string[] = [];
  readonly boyutlar: [number, number][] = [];
  oldu = false;
  #veri = new Set<(v: string | Uint8Array) => void>();
  #cikis = new Set<(c: PtyCikisi) => void>();
  constructor(readonly bin: string, readonly args: readonly string[], readonly sec: PtySecenekleri) {}
  onData(f: (v: string | Uint8Array) => void): () => void { this.#veri.add(f); return () => this.#veri.delete(f); }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(v: string): void { this.yazilan.push(v); }
  resize(c: number, r: number): void { this.boyutlar.push([c, r]); }
  kill(): void { this.oldu = true; this.cik(129); }
  veriVer(v: string): void { for (const f of this.#veri) f(v); }
  cik(exitCode: number): void { for (const f of [...this.#cikis]) f({ exitCode }); }
}

async function hataKodu(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    if (e instanceof IpcHatasi) return e.kod;
    throw e;
  }
  throw new Error('Hata beklenirdi');
}

let kok: string;
let veri: OfisYaml;
let ptyler: SahtePty[];
const proje: TerminalHedef = { tur: 'proje', projeId: 'kukla', ad: 'sahte ad' };

describe('KabukServisi', () => {
  let akis: TerminalAkisi;
  let kayitAcik: boolean;
  let kabuk: KabukServisi;

  beforeEach(async () => {
    kok = await realpath(await mkdtemp(join(tmpdir(), 'tkab-')));
    veri = await ofisYaml(kok, { ofis: { ad: 'Test Ofis', kisiselKoku: join(kok, 'kisisel') } });
    ptyler = [];
    kayitAcik = false;
    akis = new TerminalAkisi({ kayitModuAcik: () => kayitAcik });
    kabuk = new KabukServisi({
      akis, etkin: () => veri, kayitModuAcik: () => kayitAcik, ev: kok,
      kokCoz: (h) => calismaKokuCoz(h, { veri, ofisYamlYolu: join(kok, 'ofis.yaml'), ev: kok }),
      ptyBaslat: (bin, args, sec) => { const p = new SahtePty(bin, args, sec); ptyler.push(p); return p; },
      ortam: {
        PATH: '/usr/bin', HOME: kok, SSH_AUTH_SOCK: '/tmp/ssh', OFIS_KANCA_TOKEN: 'gizli', OFIS_SOCK: '/x',
        CLAUDE_CONFIG_DIR: '/c', CLAUDECODE: '1', ANTHROPIC_API_KEY: 'k', ELECTRON_RUN_AS_NODE: '1', PWD: '/baska',
      },
    });
  });

  afterEach(async () => {
    kabuk.hepsiniKapat();
    akis.hepsiniKaldir();
    await rm(kok, { recursive: true, force: true });
  });

  it('kayıtlı projede login zsh açar; ad ofis.yaml\'dan, ortam kara listeden süzülür', async () => {
    const { termId } = await kabuk.baslat(proje);
    const pty = ptyler[0]!;
    expect(pty.bin).toBe(KABUK_BIN);
    expect(pty.args).toEqual(['-l']);
    expect(pty.sec.cwd).toBe(join(kok, 'proje'));
    const anahtarlar = Object.keys(pty.sec.env);
    expect(anahtarlar.some((a) => a.startsWith('OFIS_') || a.startsWith('CLAUDE') || a.startsWith('ANTHROPIC_') || a.startsWith('ELECTRON_')))
      .toBe(false);
    expect(pty.sec.env).toMatchObject({ PATH: '/usr/bin', SSH_AUTH_SOCK: '/tmp/ssh', TERM: 'xterm-256color', COLORTERM: 'truecolor', PWD: join(kok, 'proje') });
    expect(kabuk.liste().oturumlar).toEqual([{ termId, hedef: { tur: 'proje', projeId: 'kukla', ad: 'kukla' }, baslangic: expect.any(Number) }]);
  });

  it('kayıtsız proje ve geçersiz konu hedef_gecersiz; serbest yol yok', async () => {
    expect(await hataKodu(kabuk.baslat({ tur: 'proje', projeId: 'yok', ad: 'yok' }))).toBe(K.hedefGecersiz);
    expect(await hataKodu(kabuk.baslat({ tur: 'kisisel', konu: '../x' }))).toBe(K.hedefGecersiz);
    expect(await hataKodu(kabuk.baslat({ tur: 'kisisel', konu: '/etc' }))).toBe(K.hedefGecersiz);
    expect(ptyler).toHaveLength(0);
  });

  it('kişisel konu kişisel kökte açılır', async () => {
    await kabuk.baslat({ tur: 'kisisel', konu: 'genel' });
    expect(ptyler[0]!.sec.cwd).toBe(join(kok, 'kisisel', 'genel'));
    expect(kabuk.liste().oturumlar[0]?.hedef).toEqual({ tur: 'kisisel', konu: 'genel' });
  });

  it(`en çok ${KABUK_SINIRI} kabuk; kapanan yer açar`, async () => {
    for (let i = 0; i < KABUK_SINIRI; i += 1) await kabuk.baslat(proje);
    expect(await hataKodu(kabuk.baslat(proje))).toBe(K.oturumMesgul);
    ptyler[0]!.cik(0);
    await kabuk.baslat(proje);
    expect(kabuk.sayi).toBe(KABUK_SINIRI);
  });

  it('kayıt modunda baslat ve yaz reddedilir, liste boş, akış perdeli', async () => {
    const { termId } = await kabuk.baslat(proje);
    const cerceveler: { tur: string }[] = [];
    const baglanti: TerminalBaglantisi = {
      baglantiNo: 3, kapaninca: () => undefined, cerceveGonder: (c) => { cerceveler.push(c as { tur: string }); return true; },
    };
    expect(akis.abone(termId, baglanti).ok).toBe(true);
    kayitAcik = true;
    akis.kayitModuDegisti();
    expect(await hataKodu(kabuk.baslat(proje))).toBe(K.kayitModu);
    expect(await hataKodu(() => kabuk.yaz(termId, 'ls\r'))).toBe(K.kayitModu);
    expect(kabuk.liste()).toEqual({ oturumlar: [] });
    ptyler[0]!.veriVer('gizli çıktı');
    akis.bosalt(termId);
    expect(cerceveler.filter((c) => c.tur === 'terminal.veri')).toHaveLength(0);
    kayitAcik = false;
    akis.kayitModuDegisti();
    ptyler[0]!.veriVer('x');
    akis.bosalt(termId);
    expect(cerceveler.some((c) => c.tur === 'terminal.veri')).toBe(true);
  });

  it('yaz, boyut, kapat; çıkışta akış kapanışa geçer ve sahiplik düşer', async () => {
    const { termId } = await kabuk.baslat(proje);
    expect(kabuk.yaz(termId, 'pwd\r')).toEqual({ ok: true });
    expect(kabuk.boyut(termId, 80, 24)).toEqual({ ok: true });
    expect(ptyler[0]!.yazilan).toEqual(['pwd\r']);
    expect(ptyler[0]!.boyutlar).toEqual([[80, 24]]);
    expect(kabuk.kapat(termId)).toEqual({ ok: true });
    expect(ptyler[0]!.oldu).toBe(true);
    expect(kabuk.sahipMi(termId)).toBe(false);
    expect(await hataKodu(() => kabuk.yaz(termId, 'x'))).toBe(K.terminalYok);
    expect(kabuk.kapat(termId)).toEqual({ ok: false });
  });

  it('kabukOrtami göreli kökü reddeder', () => {
    expect(() => kabukOrtami({}, 'goreli')).toThrow();
  });

  it('etkinSayisi yalnız ön planında zsh/-zsh dışı süreç çalışan kabukları sayar', async () => {
    expect(kabukOnPlanEtkinMi(undefined)).toBe(false);
    expect(kabukOnPlanEtkinMi('')).toBe(false);
    expect(kabukOnPlanEtkinMi('zsh')).toBe(false);
    expect(kabukOnPlanEtkinMi('-zsh')).toBe(false);
    expect(kabukOnPlanEtkinMi('/bin/zsh')).toBe(false);
    expect(kabukOnPlanEtkinMi('node')).toBe(true);
    expect(kabukOnPlanEtkinMi('/usr/bin/python3')).toBe(true);

    await kabuk.baslat(proje);
    await kabuk.baslat(proje);
    expect(kabuk.etkinSayisi()).toBe(0);
    ptyler[0]!.process = 'node';
    expect(kabuk.etkinSayisi()).toBe(1);
    ptyler[1]!.process = 'npm';
    expect(kabuk.etkinSayisi()).toBe(2);
    ptyler[0]!.process = 'zsh';
    expect(kabuk.etkinSayisi()).toBe(1);
  });

  it('ön planı zsh dışı ama 10 dk çıktısız kabuk etkin sayılmaz; çıktı gelince yeniden etkin', async () => {
    let simdi = 1_000_000;
    const zamanli = new KabukServisi({
      akis, etkin: () => veri, kayitModuAcik: () => false, ev: kok, saat: () => simdi,
      kokCoz: (h) => calismaKokuCoz(h, { veri, ofisYamlYolu: join(kok, 'ofis.yaml'), ev: kok }),
      ptyBaslat: (bin, args, sec) => { const p = new SahtePty(bin, args, sec); ptyler.push(p); return p; },
    });
    await zamanli.baslat(proje);
    const pty = ptyler.at(-1)!;
    pty.process = 'vim';
    expect(zamanli.etkinSayisi()).toBe(1);
    simdi += KABUK_ETKIN_CIKTI_MS + 1;
    expect(zamanli.etkinSayisi()).toBe(0);
    pty.veriVer('çıktı');
    expect(zamanli.etkinSayisi()).toBe(1);
    zamanli.hepsiniKapat();
  });

  it('disk kritikte kabuk açılır (yer açmak için); bellek kritikte onay ister', async () => {
    let bellek = false;
    const korumali = new KabukServisi({
      akis, etkin: () => veri, kayitModuAcik: () => false, ev: kok,
      kaynak: { diskKritikMi: () => true, bellekKritikMi: () => bellek },
      kokCoz: (h) => calismaKokuCoz(h, { veri, ofisYamlYolu: join(kok, 'ofis.yaml'), ev: kok }),
      ptyBaslat: (bin, args, sec) => { const p = new SahtePty(bin, args, sec); ptyler.push(p); return p; },
    });
    expect((await korumali.baslat(proje)).termId).toBeTruthy();
    bellek = true;
    expect(await hataKodu(korumali.baslat(proje))).toBe(K.bellekKritik);
    expect((await korumali.baslat(proje, { kaynakOnayi: true })).termId).toBeTruthy();
    korumali.hepsiniKapat();
  });
});

describe('terminalKur ile kabuk', () => {
  let db: Db;
  let sunucu: IpcSunucusu;
  let kayitModu: KayitModu;
  let katman: TerminalKatmani;
  let ui: Istemci;

  beforeEach(async () => {
    kok = await realpath(await mkdtemp(join(tmpdir(), 'tkbk-')));
    db = dbAc(':memory:');
    migrationUygula(db);
    kayitModu = new KayitModu();
    sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h.sock'), hostVersion: 'test', token: TOKEN, kayitModu });
    await sunucu.dinle();
    veri = await ofisYaml(kok);
    ptyler = [];
    vi.stubEnv('OFIS_KANCA_TOKEN', 'gizli');
    vi.stubEnv('CLAUDE_CONFIG_DIR', '/c');
    vi.stubEnv('ANTHROPIC_API_KEY', 'k');
    katman = terminalKur({
      sunucu, db, kayitModu, etkin: () => veri, runtime: { binler: { claude: '/usr/local/bin/claude' } },
      yollar: { veri: join(kok, 'veri'), hostSock: join(kok, 'h.sock'), ofisYaml: join(kok, 'ofis.yaml') },
      gm: { hedefOner: () => Promise.resolve({ durum: 'hata' }) }, log: () => undefined,
      gecmisKaynagi: { listele: () => Promise.resolve([]), bilgi: () => Promise.resolve(null) },
      ptyBaslat: (bin, args, sec) => { const p = new SahtePty(bin, args, sec); ptyler.push(p); return p; },
    });
    ui = await Istemci.ac(join(kok, 'h.sock'));
    ui.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
    await ui.bekle(1);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    ui.soket.destroy();
    await katman.kapat();
    await sunucu.kapat();
    db.kapat();
    await rm(kok, { recursive: true, force: true });
  });

  async function cagir(method: string, params: unknown): Promise<ReturnType<typeof YanitSemasi.parse>> {
    const id = randomUUID();
    ui.gonder({ v: PROTOKOL_SURUMU, id, method, params });
    return YanitSemasi.parse(await ui.bul((s) => typeof s === 'object' && s !== null && (s as { id?: string }).id === id));
  }

  const satirSayisi = (): number => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM terminal_oturumu')?.n ?? -1;

  it('RPC ile açılır; DB\'ye ve Cep oturumlarına girmez, ortamda OFIS_/CLAUDE yok', async () => {
    const once = satirSayisi();
    const yanit = await cagir('terminal.kabukBaslat', { hedef: proje });
    expect(yanit).toMatchObject({ ok: true });
    const termId = (yanit as { result: { termId: string } }).result.termId;
    expect(satirSayisi()).toBe(once);
    expect(katman.mobil.oturumlar(0, 50).some((o) => o.termId === termId)).toBe(false);
    expect(katman.servis.liste().oturumlar).toHaveLength(0);
    expect(katman.canliSayisi()).toBe(0);
    const env = ptyler[0]!.sec.env;
    expect(Object.keys(env).some((a) => a.startsWith('OFIS_') || a.startsWith('CLAUDE') || a.startsWith('ANTHROPIC_'))).toBe(false);
    expect(await cagir('terminal.kabukListe', {})).toMatchObject({ ok: true, result: { oturumlar: [{ termId, hedef: { projeId: 'kukla' } }] } });
  });

  it('yaz/boyut/kapat kabuğa gider, ekle reddedilir, abone ortak akıştan', async () => {
    const termId = (await katman.kabuk.baslat(proje)).termId;
    expect(await cagir('terminal.yaz', { termId, veri: 'ls\r' })).toMatchObject({ ok: true, result: { ok: true } });
    expect(await cagir('terminal.boyut', { termId, cols: 90, rows: 30 })).toMatchObject({ ok: true, result: { ok: true } });
    expect(ptyler[0]!.yazilan).toEqual(['ls\r']);
    expect(ptyler[0]!.boyutlar).toEqual([[90, 30]]);
    expect(await cagir('terminal.ekle', { termId, ekId: 'e_1' })).toMatchObject({ ok: false });
    expect(await cagir('terminal.abone', { termId })).toMatchObject({ ok: true, result: { ok: true } });
    expect(await cagir('terminal.kapat', { termId })).toMatchObject({ ok: true, result: { ok: true } });
    expect(ptyler[0]!.oldu).toBe(true);
    expect(katman.kabuk.liste().oturumlar).toHaveLength(0);
    expect(await cagir('terminal.yaz', { termId, veri: 'x' })).toMatchObject({ ok: false, hata: { kod: K.terminalYok } });
  });

  it('kayıtsız hedef ve kayıt modu reddedilir; host kapanışı kabukları sonlandırır', async () => {
    expect(await cagir('terminal.kabukBaslat', { hedef: { tur: 'kisisel', konu: '../x' } })).toMatchObject({ ok: false, hata: { kod: K.hedefGecersiz } });
    expect(await cagir('terminal.kabukBaslat', { hedef: { tur: 'proje', projeId: 'yok', ad: 'y' } }))
      .toMatchObject({ ok: false, hata: { kod: K.hedefGecersiz } });
    await katman.kabuk.baslat(proje);
    kayitModu.ayarla(true);
    expect(await hataKodu(katman.kabuk.baslat(proje))).toBe(K.kayitModu);
    expect(katman.kabuk.liste()).toEqual({ oturumlar: [] });
    kayitModu.ayarla(false);
    await katman.kapat();
    expect(ptyler[0]!.oldu).toBe(true);
    expect(katman.kabuk.sayi).toBe(0);
  });
});
