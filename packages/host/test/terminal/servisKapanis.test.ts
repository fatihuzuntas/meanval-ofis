// Terminal kapanış kenarları: açılış hata yolunda SDK kuyruğu uyanır (bosluk-2), güven reddi yalnız eşik üstü
// ve Kapat'sız exit 1 (bosluk-24), kapanış dizin silmesi aynı termId'nin yeni ayarını silmez (bosluk-27) ve
// akış yoksa abone kapanışı DB'den bildirir (kök çözüm b).
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TERMINAL_HATA_KODLARI as K, type OfisYaml, type TerminalHedef } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc, type Db } from '../../src/db.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { TerminalAkisi } from '../../src/terminal/akis.js';
import { calismaKokuCoz } from '../../src/terminal/calismaAlani.js';
import { TerminalDepo } from '../../src/terminal/depo.js';
import type { PtyCikisi, PtySecenekleri, PtySureci } from '../../src/terminal/pty.js';
import { GUVEN_REDDI_ESIK_MS, TerminalServisi, type TerminalServisSecenekleri } from '../../src/terminal/servis.js';
import { TerminalYuvalari } from '../../src/terminal/yuva.js';
import { ofisYaml } from '../orkestrasyon/yardimci.js';

class SahtePty implements PtySureci {
  readonly pid = 42_000 + Math.floor(Math.random() * 1000);
  #cikis = new Set<(c: PtyCikisi) => void>();
  constructor(readonly args: readonly string[], readonly sec: PtySecenekleri) {}
  onData(): () => void { return () => undefined; }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(): void {}
  resize(): void {}
  /** Gerçek CLI SIGHUP'ta 1 ile çıkabilir. */
  kill(): void { this.cik(1); }
  cik(exitCode: number): void { for (const f of [...this.#cikis]) f({ exitCode }); }
}

let kok: string;
let db: Db;
let veri: OfisYaml;
let ptyler: SahtePty[];
let simdi: number;
let kayitAcik: boolean;
let yuvalar: TerminalYuvalari;
let yuvaBirakildi: ReturnType<typeof vi.fn<() => void>>;
let servis: TerminalServisi;

beforeEach(async () => {
  kok = realpathSync(await mkdtemp(join(tmpdir(), 'tkap-')));
  db = dbAc(':memory:');
  migrationUygula(db);
  veri = await ofisYaml(kok);
  ptyler = [];
  simdi = 5_000_000;
  kayitAcik = false;
  yuvalar = new TerminalYuvalari();
  yuvaBirakildi = vi.fn<() => void>();
  servis = kur();
});

afterEach(async () => {
  await servis.hepsiniKapat();
  db.kapat();
  await rm(kok, { recursive: true, force: true });
});

function kur(ek: Partial<TerminalServisSecenekleri> = {}): TerminalServisi {
  const kokCoz = (h: TerminalHedef): Promise<string> => calismaKokuCoz(h, { veri, ofisYamlYolu: join(kok, 'ofis.yaml'), ev: kok });
  return new TerminalServisi({
    depo: new TerminalDepo(db),
    akis: new TerminalAkisi({ kayitModuAcik: () => false }),
    gecmis: {
      disGecmis: () => Promise.resolve([]),
      surdurDogrula: async (sessionId, hedef) => ({ sessionId, kok: await kokCoz(hedef), hesapDizini: undefined }),
    },
    kanca: { bagla: (s) => ({ kanca: { OFIS_SOCK: '/s', OFIS_KANCA_TOKEN: 't', OFIS_TERM_ID: s.termId }, temizle: () => undefined }) },
    yuvalar,
    sdkYuvalari: () => Promise.resolve([]),
    kayitModuAcik: () => kayitAcik,
    etkin: () => veri,
    secim: { etkin: () => veri, hedefOner: () => Promise.resolve({ durum: 'hata' }) },
    kokCoz,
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
    yuvaBirakildi,
    kapanisBeklemeMs: 5,
    saat: () => simdi,
    ...ek,
  });
}

const proje: TerminalHedef = { tur: 'proje', projeId: 'kukla', ad: 'kukla' };
const baslat = () => servis.baslat({ hedef: proje, hesapId: 'claude-ana', soru: 'x' });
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

let baglantiNo = 0;
function durumlar(termId: string): { durum?: string; cikisKodu?: number }[] {
  const c: { tur: string; durum?: string; cikisKodu?: number }[] = [];
  baglantiNo += 1;
  servis.abone(termId, { baglantiNo, kapaninca: () => undefined, cerceveGonder: (f) => { c.push(f as (typeof c)[number]); return true; } });
  return c;
}

async function cikVeBekle(pty: SahtePty, termId: string, kod: number): Promise<void> {
  pty.cik(kod);
  await vi.waitFor(() => expect(depo().getir(termId)?.durum).toBe('bitti'));
}

describe('açılış hata yolu (bosluk-2)', () => {
  it('ptyBaslat fırlatınca yuva boşalır ve SDK kuyruğu uyanır', async () => {
    await servis.hepsiniKapat();
    servis = kur({ ptyBaslat: () => { throw new Error('spawn başarısız'); } });
    expect(await hataKodu(baslat())).toBe(K.ptyYok);
    expect(yuvaBirakildi).toHaveBeenCalledTimes(1);
    expect(yuvalar.kuyrukOgeleri()).toEqual([]);
  });

  it('hata yolunda yuva dizin silinene dek tutulur, sonra bırakılır', async () => {
    // Ayar dizini ve ek dizini ayrı silinir; ikisi bitene dek yuva tutulur.
    const siller: (() => void)[] = [];
    await servis.hepsiniKapat();
    servis = kur({
      ptyBaslat: () => { throw new Error('spawn başarısız'); },
      dizinSil: () => new Promise<void>((coz) => { siller.push(coz); }),
    });
    const sonuc = hataKodu(baslat());
    await new Promise((coz) => setTimeout(coz, 20));
    expect(yuvaBirakildi).not.toHaveBeenCalled();
    expect(yuvalar.kuyrukOgeleri()).toHaveLength(1);
    expect(await hataKodu(baslat())).toBe(K.oturumMesgul);
    expect(siller).toHaveLength(2);
    for (const sil of siller) sil();
    expect(await sonuc).toBe(K.ptyYok);
    expect(yuvaBirakildi).toHaveBeenCalledTimes(1);
    expect(yuvalar.kuyrukOgeleri()).toEqual([]);
  });

  it('ayarYaz sırasında kayıt modu açılınca yuva boşalır ve SDK kuyruğu uyanır', async () => {
    await servis.hepsiniKapat();
    servis = kur({
      ayarYaz: async ({ veriDizini, termId }) => {
        kayitAcik = true;
        return join(veriDizini, 'kosular', termId, 'ayar.json');
      },
    });
    expect(await hataKodu(baslat())).toBe(K.kayitModu);
    expect(yuvaBirakildi).toHaveBeenCalledTimes(1);
    expect(yuvalar.kuyrukOgeleri()).toEqual([]);
    expect(ptyler).toHaveLength(0);
  });
});

describe('güven reddi teşhisi (bosluk-24)', () => {
  it('Kapat sonrası exit 1 bitti + kod; eşik altında SessionStart\'sız exit 1 bitti + kod 1', async () => {
    const ilk = await baslat();
    const c1 = durumlar(ilk.termId);
    simdi += GUVEN_REDDI_ESIK_MS * 5;
    expect(servis.kapat(ilk.termId)).toEqual({ ok: true });
    await vi.waitFor(() => expect(c1.at(-1)).toMatchObject({ durum: 'bitti', cikisKodu: 1 }));
    const iki = await baslat();
    const c2 = durumlar(iki.termId);
    simdi += GUVEN_REDDI_ESIK_MS - 1;
    await cikVeBekle(ptyler[1]!, iki.termId, 1);
    expect(c2.at(-1)).toMatchObject({ durum: 'bitti', cikisKodu: 1 });
    expect(depo().getir(iki.termId)).toMatchObject({ durum: 'bitti', cikisKodu: 1 });
  });

  it('eşik üstünde SessionStart\'sız exit 1 güven reddidir ve kodu taşır', async () => {
    const { termId } = await baslat();
    const c = durumlar(termId);
    simdi += GUVEN_REDDI_ESIK_MS;
    await cikVeBekle(ptyler[0]!, termId, 1);
    expect(c.at(-1)).toMatchObject({ durum: 'guvenReddi', cikisKodu: 1 });
  });
});

describe('kapanış dizin silmesi (bosluk-27)', () => {
  it('silme sürerken aynı termId ile sürdürme ayarYaz\'ı silme bitene dek çağırmaz', async () => {
    const silmeler: (() => void)[] = [];
    let tut = true;
    const ayarYaz = vi.fn(async ({ veriDizini, termId }: { veriDizini: string; termId: string }) =>
      join(veriDizini, 'kosular', termId, 'ayar.json'));
    await servis.hepsiniKapat();
    servis = kur({
      ayarYaz,
      dizinSil: (dizin) => (tut ? new Promise<void>((coz) => { silmeler.push(coz); }) : rm(dizin, { recursive: true, force: true })),
    });
    const { termId } = await baslat();
    await cikVeBekle(ptyler[0]!, termId, 0);
    // kosular/<termId> ve <veri>-ekler/<termId>.
    expect(silmeler).toHaveLength(2);
    let sonuc: { termId: string } | undefined;
    const surer = servis.surdur({ termId }).then((s) => { sonuc = s; });
    await new Promise((coz) => setTimeout(coz, 30));
    expect(ayarYaz).toHaveBeenCalledTimes(1);
    expect(sonuc).toBeUndefined();
    tut = false;
    for (const sil of silmeler) sil();
    await surer;
    expect(sonuc).toEqual({ termId, uzaktan: true });
    expect(ayarYaz).toHaveBeenCalledTimes(2);
    expect(ptyler).toHaveLength(2);
  });
});

describe('abone kapanış yedeği (kök çözüm b)', () => {
  const ekle = (durum: 'canli' | 'bitti' | 'kesildi', cikisKodu: number | null = null): string => {
    const termId = randomUUID();
    depo().ekle({ termId, sessionId: randomUUID(), hedefTur: 'proje', hedefId: 'kukla', hesapId: 'claude-ana', hassasiyet: 'is', baslangic: 1, durum });
    if (durum !== 'canli') depo().durumGuncelle(termId, durum, cikisKodu, 2);
    return termId;
  };
  const abone = (termId: string) => servis.abone(termId, { baglantiNo: 99, kapaninca: () => undefined, cerceveGonder: () => true });

  it('akış yoksa bitti/kesildi DB\'den bildirilir; satır yok ya da canlıysa kapanış eklenmez', () => {
    expect(abone(ekle('bitti', 2))).toMatchObject({ ok: false, kapanis: { durum: 'bitti', cikisKodu: 2 } });
    expect(abone(ekle('bitti')).kapanis).toEqual({ durum: 'bitti' });
    expect(abone(ekle('kesildi', 3)).kapanis).toEqual({ durum: 'kesildi' });
    expect(abone(ekle('canli')).kapanis).toBeUndefined();
    expect(abone(randomUUID())).toMatchObject({ ok: false });
    expect(abone(randomUUID()).kapanis).toBeUndefined();
  });

  it('kayıt modunda akışsız abone kapanış özeti (durum, çıkış kodu) yerine kayit_modu alır', () => {
    const termId = ekle('bitti', 2);
    kayitAcik = true;
    expect(() => abone(termId)).toThrow(expect.objectContaining({ kod: K.kayitModu }));
    kayitAcik = false;
    expect(abone(termId).kapanis).toEqual({ durum: 'bitti', cikisKodu: 2 });
  });
});
