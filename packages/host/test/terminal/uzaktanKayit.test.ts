import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OfisYaml } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalKur, type TerminalKatmani } from '../../src/baslat/terminal.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TERMINAL_UZAKTAN } from '../../src/terminal/acilis.js';
import { TerminalAkisi } from '../../src/terminal/akis.js';
import { terminalAyariYaz } from '../../src/terminal/ayar.js';
import type { PtyCikisi, PtySureci } from '../../src/terminal/pty.js';
import { ofisYaml } from '../orkestrasyon/yardimci.js';

const TID = '11111111-1111-4111-8111-111111111111';
const hedef = { tur: 'proje' as const, projeId: 'kukla', ad: 'kukla' };
const digerHedef = { tur: 'proje' as const, projeId: 'diger', ad: 'diger' };

class SahtePty implements PtySureci {
  readonly pid = 41000;
  readonly kill = vi.fn(() => this.cik(129));
  #cikis = new Set<(c: PtyCikisi) => void>();
  constructor(readonly args: readonly string[]) {}
  onData(): () => void { return () => undefined; }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(): void {}
  resize(): void {}
  cik(exitCode: number): void { for (const f of [...this.#cikis]) f({ exitCode }); }
}

describe('terminal kayıt modu ve uzaktan erişim', () => {
  let kok: string;
  let db: Db;
  let sunucu: IpcSunucusu;
  let kayitModu: KayitModu;
  let veri: OfisYaml;
  let katman: TerminalKatmani;
  let ptyler: SahtePty[];

  beforeEach(async () => {
    kok = await mkdtemp(join(tmpdir(), 'terminal-kayit-'));
    db = dbAc(':memory:');
    migrationUygula(db);
    kayitModu = new KayitModu();
    sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h.sock'), hostVersion: 'test', token: 'c4'.repeat(32), kayitModu });
    veri = await ofisYaml(kok);
    const projeler = veri.projeler;
    const proje = projeler?.kukla;
    if (projeler === undefined || proje === undefined) throw new Error('Test projesi eksik');
    const diger = join(kok, 'diger');
    await mkdir(diger);
    projeler.diger = { ...proje, yol: diger };
    ptyler = [];
    katman = terminalKur({
      sunucu, db, kayitModu, etkin: () => veri, runtime: { binler: { claude: '/usr/local/bin/claude' } },
      yollar: { veri: join(kok, 'veri'), hostSock: join(kok, 'h.sock'), ofisYaml: join(kok, 'ofis.yaml') },
      gm: { hedefOner: () => Promise.resolve({ durum: 'hata' }) }, log: () => undefined,
      gecmisKaynagi: {
        listele: () => Promise.resolve([]),
        bilgi: (cwd, sessionId) => Promise.resolve({ cwd, sessionId, baslik: 'test', lastModified: 1 }),
      },
      ptyBaslat: (_bin: string, args: readonly string[]) => {
        const pty = new SahtePty(args); ptyler.push(pty); return pty;
      },
    });
  });

  afterEach(async () => {
    TERMINAL_UZAKTAN.acik = true;
    await katman.kapat();
    await sunucu.kapat();
    db.kapat();
    await rm(kok, { recursive: true, force: true });
  });

  it('ayar dosyası yalnız uzaktan false iken RC kapatma anahtarını taşır', async () => {
    for (const uzaktan of [false, true, undefined]) {
      const yol = await terminalAyariYaz({ veriDizini: join(kok, 'ayar'), termId: TID, ...(uzaktan === undefined ? {} : { uzaktan }) });
      const ayar: unknown = JSON.parse(await readFile(yol, 'utf8'));
      expect(ayar).toBeTypeOf('object');
      if (uzaktan === false) expect(ayar).toHaveProperty('disableRemoteControl', true);
      else expect(ayar).not.toHaveProperty('disableRemoteControl');
    }
  });

  it('ön kontrolden sonra Chrome yuvası dolarsa zorunlu açılış PTY oluşturmaz', async () => {
    veri.ofis = { ad: 'Test Ofis', kisiselKoku: join(kok, 'kisisel') };
    veri.hesaplar = veri.hesaplar?.map((h) => h.id === 'claude-ana' ? { ...h, chromeCihazi: 'chrome-1' } : h) ?? [];
    expect(await katman.chromeBos('claude-ana')).toBe(true);
    await katman.baslat({ hedef: { tur: 'kisisel', konu: 'diger' }, hesapId: 'claude-ana', soru: 'ilk' });
    expect(ptyler[0]?.args).toContain('--chrome');
    await expect(katman.baslat({ hedef: { tur: 'kisisel', konu: 'is-arama' }, hesapId: 'claude-ana', soru: 'tara' }, {
      chromeZorunlu: true, ilanKipi: { anaMakineler: [] },
    })).rejects.toMatchObject({ kod: 'chrome_mesgul' });
    expect(ptyler).toHaveLength(1);
  });

  it('akış güncellemesi hata verse de RC kapanır ve ilk başarısız kapatma bir kez denenir', async () => {
    await katman.baslat({ hedef, hesapId: 'claude-ana', soru: 'ilk' });
    const pty = ptyler[0];
    if (pty === undefined) throw new Error('PTY bulunamadı');
    pty.kill.mockImplementationOnce(() => { throw new Error('geçici PTY hatası'); });
    pty.kill.mockImplementationOnce(() => undefined);
    let akisOncesiDeneme = 0;
    const akis = vi.spyOn(TerminalAkisi.prototype, 'kayitModuDegisti').mockImplementationOnce(() => {
      akisOncesiDeneme = pty.kill.mock.calls.length;
      throw new Error('akış hatası');
    });
    try {
      kayitModu.ayarla(true);
      expect(akis).toHaveBeenCalledTimes(1);
      expect(akisOncesiDeneme).toBe(2);
      expect(pty.kill).toHaveBeenCalledTimes(2);
      kayitModu.sozlukBagla(() => ({}));
      expect(pty.kill).toHaveBeenCalledTimes(2);
      pty.cik(129);
    } finally {
      akis.mockRestore();
    }
  });

  it('iki kapatma denemesi başarısızsa oturum sonraki bildirimde yeniden denenir', async () => {
    await katman.baslat({ hedef, hesapId: 'claude-ana', soru: 'ilk' });
    const pty = ptyler[0];
    if (pty === undefined) throw new Error('PTY bulunamadı');
    pty.kill.mockImplementationOnce(() => { throw new Error('ilk hata'); });
    pty.kill.mockImplementationOnce(() => { throw new Error('ikinci hata'); });
    kayitModu.ayarla(true);
    expect(pty.kill).toHaveBeenCalledTimes(2);
    kayitModu.sozlukBagla(() => ({}));
    expect(pty.kill).toHaveBeenCalledTimes(3);
    kayitModu.sozlukBagla(() => ({}));
    expect(pty.kill).toHaveBeenCalledTimes(3);
  });

  it('panel aboneliği olmadan yalnız RC oturumunu bir kez kapatır ve sonradan sürdürebilir', async () => {
    const ilk = await katman.servis.baslat({ hedef, hesapId: 'claude-ana', soru: 'ilk' });
    TERMINAL_UZAKTAN.acik = false;
    const yerel = await katman.servis.baslat({ hedef: digerHedef, hesapId: 'claude-ana', soru: 'yerel' });
    TERMINAL_UZAKTAN.acik = true;
    expect(ilk.uzaktan).toBe(true);
    expect(yerel.uzaktan).toBe(false);
    const uzakPty = ptyler[0];
    const yerelPty = ptyler[1];
    expect(uzakPty?.args).toEqual(['--session-id', expect.any(String), '--settings', expect.any(String),
      '--permission-mode', 'bypassPermissions', '--no-chrome', '--remote-control', 'kukla', '--', 'ilk']);
    expect(yerelPty?.args).toEqual(['--session-id', expect.any(String), '--settings', expect.any(String),
      '--permission-mode', 'bypassPermissions', '--no-chrome', '--', 'yerel']);
    const ayarYolu = yerelPty?.args[yerelPty.args.indexOf('--settings') + 1];
    if (ayarYolu === undefined) throw new Error('Ayar yolu eksik');
    expect(JSON.parse(await readFile(ayarYolu, 'utf8'))).toHaveProperty('disableRemoteControl', true);

    kayitModu.ayarla(true);
    expect(uzakPty?.kill).toHaveBeenCalledTimes(1);
    expect(yerelPty?.kill).not.toHaveBeenCalled();
    kayitModu.ayarla(true);
    kayitModu.sozlukBagla(() => ({}));
    expect(uzakPty?.kill).toHaveBeenCalledTimes(1);
    expect(yerelPty?.kill).not.toHaveBeenCalled();

    kayitModu.ayarla(false);
    const suren = await katman.servis.surdur({ termId: ilk.termId });
    expect(suren).toEqual({ termId: ilk.termId, uzaktan: true });
    expect(ptyler[2]?.args).toEqual(['--resume', expect.any(String), '--settings', expect.any(String),
      '--permission-mode', 'bypassPermissions', '--no-chrome', '--remote-control', 'kukla']);
    const surenAyar = ptyler[2]?.args[ptyler[2].args.indexOf('--settings') + 1];
    if (surenAyar === undefined) throw new Error('Ayar yolu eksik');
    expect(JSON.parse(await readFile(surenAyar, 'utf8'))).not.toHaveProperty('disableRemoteControl');
  });
});
