// Oturum içi kimlik değişimi: sahte SessionStart başka hesabın dış oturumunu ya da rastgele kimliği DB'ye yazamaz
// (guvenlik-5, bosluk-8, bosluk-26); /resume ile başka ofis satırının kimliği bellekte tutulur, aynı transkript
// ikinci PTY'de açılmaz (bosluk-21); doğrulanan /clear kimliği Stop'ta ya da çıkışta yazılır.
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
import { TerminalGecmisi } from '../../src/terminal/gecmis.js';
import type { DisOturumKaydi, GecmisKaynagi } from '../../src/terminal/listeCocugu.js';
import { DOGRULAMA_DENEME_SINIRI } from '../../src/terminal/oturumKimligi.js';
import type { PtyCikisi, PtySecenekleri, PtySureci } from '../../src/terminal/pty.js';
import { TerminalServisi, type TerminalServisSecenekleri } from '../../src/terminal/servis.js';
import { TerminalYuvalari } from '../../src/terminal/yuva.js';
import { ofisYaml } from '../orkestrasyon/yardimci.js';

class SahtePty implements PtySureci {
  readonly pid = 43_000 + Math.floor(Math.random() * 1000);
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

const hesapDizini = (id: string): string => `/hesaplar/${id}`;

let kok: string;
let projeKoku: string;
let db: Db;
let veri: OfisYaml;
let ptyler: SahtePty[];
/** Hesap dizini → o hesabın Claude oturumları (sahte SDK). */
let dis: Map<string, DisOturumKaydi[]>;
let bilgiCagrilari: string[];
/** Kimlik → doğrulamayı geciktiren söz (uçuştaki doğrulama). */
let geciktir: Map<string, Promise<void>>;
/** Süren oturumDogrula çağrılarının kimlikleri (yük altında sabit beklemeye güvenilmez). */
let kosanDogrulama: string[];
/** geciktir sözünde bekleyen bilgi çağrılarının kimlikleri. */
let bekleyenBilgi: Set<string>;
let yuvalar: TerminalYuvalari;
let gecmis: TerminalGecmisi;
let servis: TerminalServisi;

beforeEach(async () => {
  kok = realpathSync(await mkdtemp(join(tmpdir(), 'tok-')));
  db = dbAc(':memory:');
  migrationUygula(db);
  veri = await ofisYaml(kok);
  projeKoku = realpathSync(join(kok, 'proje'));
  ptyler = [];
  dis = new Map();
  bilgiCagrilari = [];
  geciktir = new Map();
  kosanDogrulama = [];
  bekleyenBilgi = new Set();
  yuvalar = new TerminalYuvalari();
  const kaynak: GecmisKaynagi = {
    listele: (_k, sinir, h) => Promise.resolve((dis.get(h ?? '') ?? []).slice(0, sinir)),
    bilgi: async (_k, id, h) => {
      bilgiCagrilari.push(id);
      const bekle = geciktir.get(id);
      if (bekle !== undefined) {
        bekleyenBilgi.add(id);
        await bekle;
        bekleyenBilgi.delete(id);
      }
      return (dis.get(h ?? '') ?? []).find((o) => o.sessionId === id) ?? null;
    },
  };
  gecmis = new TerminalGecmisi({
    depo: new TerminalDepo(db), kayitModu: { acik: false, rev: 0 }, kokCoz, hesapDizini, kaynak,
    canliMi: (id) => yuvalar.canliSessionMi(id),
  });
  const asilDogrula = gecmis.oturumDogrula.bind(gecmis);
  gecmis.oturumDogrula = async (s, h, id) => {
    kosanDogrulama.push(s);
    try {
      return await asilDogrula(s, h, id);
    } finally {
      kosanDogrulama.splice(kosanDogrulama.indexOf(s), 1);
    }
  };
  servis = kur();
});

afterEach(async () => {
  await servis.hepsiniKapat();
  db.kapat();
  await rm(kok, { recursive: true, force: true });
});

function kokCoz(h: TerminalHedef): Promise<string> {
  return calismaKokuCoz(h, { veri, ofisYamlYolu: join(kok, 'ofis.yaml'), ev: kok });
}

function kur(g: TerminalServisSecenekleri['gecmis'] = gecmis, ek: Partial<TerminalServisSecenekleri> = {}): TerminalServisi {
  return new TerminalServisi({
    depo: new TerminalDepo(db), akis: new TerminalAkisi({ kayitModuAcik: () => false }), gecmis: g,
    kanca: { bagla: (s) => ({ kanca: { OFIS_SOCK: '/s', OFIS_KANCA_TOKEN: 't', OFIS_TERM_ID: s.termId }, temizle: () => undefined }) },
    yuvalar, sdkYuvalari: () => Promise.resolve([]), kayitModuAcik: () => false, etkin: () => veri,
    secim: { etkin: () => veri, hedefOner: () => Promise.resolve({ durum: 'hata' }) },
    kokCoz, hesapDizini, claudeBin: () => '/usr/local/bin/claude', veriDizini: join(kok, 'veri'), ofisKoku: kok,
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
    ...ek,
  });
}

const proje: TerminalHedef = { tur: 'proje', projeId: 'kukla', ad: 'kukla' };
const depo = (): TerminalDepo => new TerminalDepo(db);
/** Kanca olaylarının başlattığı doğrulamalar (geciktirilenler hariç) bitene kadar bekler. */
async function bosalt(): Promise<void> {
  await new Promise((coz) => { setTimeout(coz, 5); });
  await vi.waitFor(() => expect(kosanDogrulama.filter((id) => !bekleyenBilgi.has(id))).toEqual([]));
}

function oturumEkle(hesapId: string, sessionId: string, cwd = projeKoku): void {
  const h = hesapDizini(hesapId);
  dis.set(h, [...dis.get(h) ?? [], { sessionId, baslik: 'b', lastModified: 1, cwd }]);
}

/** Ofis terminali açar; kendi kimliği hesabın geçmişinde bulunur ve SessionStart'ı gelmiştir. */
async function ac(hesapId = 'claude-ana'): Promise<{ termId: string; sessionId: string; pty: SahtePty }> {
  const { termId, sessionId } = await servis.baslat({ hedef: proje, hesapId, soru: 'x' });
  oturumEkle(hesapId, sessionId);
  servis.kancaOlayi(termId, { olay: 'SessionStart', sessionId });
  return { termId, sessionId, pty: ptyler.at(-1)! };
}

/** Çıkış: DB durumu hemen 'bitti' olur; kimlik doğrulaması bitince yuva boşalır. */
async function bitir(pty: SahtePty, termId: string): Promise<void> {
  const once = yuvalar.sayi;
  pty.cik(0);
  await vi.waitFor(() => expect(depo().getir(termId)?.durum).toBe('bitti'));
  await vi.waitFor(() => expect(yuvalar.sayi).toBe(once - 1));
}

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof IpcHatasi) return e.kod;
    throw e;
  }
  return 'hata-yok';
}

describe('sahte SessionStart (guvenlik-5, bosluk-8, bosluk-26)', () => {
  it('başka hesabın dış oturumu bu satıra bağlanmaz; o hesabın geçmişinde kalır ve sürdürülebilir', async () => {
    const X = randomUUID();
    oturumEkle('claude-yedek', X);
    const a = await ac();
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: X });
    servis.kancaOlayi(a.termId, { olay: 'Stop', sessionId: X });
    await bosalt();
    expect(bilgiCagrilari).toContain(X);
    expect(depo().getir(a.termId)?.sessionId).toBe(a.sessionId);
    await bitir(a.pty, a.termId);
    expect(depo().getir(a.termId)?.sessionId).toBe(a.sessionId);
    expect(depo().sessiondanGetir(X)).toBeUndefined();
    const liste = await servis.disGecmis({ hedef: proje, hesapId: 'claude-yedek' });
    expect(liste.oturumlar.map((o) => o.sessionId)).toEqual([X]);
    expect(await gecmis.surdurDogrula(X, proje, 'claude-yedek')).toMatchObject({ sessionId: X });
  });

  it('rastgele kimlik satırı bozmaz; Stop denemesi sınırlıdır, Sürdür eski kimlikle --resume açar', async () => {
    const a = await ac();
    const R = randomUUID();
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: R });
    for (let i = 0; i < DOGRULAMA_DENEME_SINIRI + 2; i += 1) {
      servis.kancaOlayi(a.termId, { olay: 'Stop', sessionId: R });
      await bosalt();
    }
    expect(bilgiCagrilari.filter((id) => id === R)).toHaveLength(DOGRULAMA_DENEME_SINIRI);
    await bitir(a.pty, a.termId);
    expect(bilgiCagrilari.filter((id) => id === R)).toHaveLength(DOGRULAMA_DENEME_SINIRI + 1);
    expect(depo().getir(a.termId)?.sessionId).toBe(a.sessionId);
    expect(await servis.surdur({ termId: a.termId })).toEqual({ termId: a.termId, uzaktan: true });
    expect(ptyler[1]!.args.slice(0, 2)).toEqual(['--resume', a.sessionId]);
  });
});

describe('/resume ile başka ofis satırı (bosluk-21)', () => {
  it('kapalı B\'nin kimliği A\'da açıkken B\'nin Sürdür\'ü oturum_mesgul; A kapanınca açılır', async () => {
    const b = await ac();
    await bitir(b.pty, b.termId);
    const a = await ac();
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: b.sessionId });
    expect(await hataKodu(servis.surdur({ termId: b.termId }))).toBe(K.oturumMesgul);
    expect(await hataKodu(servis.surdur({ sessionId: b.sessionId, hedef: proje, hesapId: 'claude-ana' }))).toBe(K.oturumMesgul);
    expect(ptyler).toHaveLength(2);
    // Doğrulama geçer ama kimlik B'nin satırına ait: A'nın satırı değişmez, B silinmez.
    servis.kancaOlayi(a.termId, { olay: 'Stop', sessionId: b.sessionId });
    await bosalt();
    expect(depo().getir(a.termId)?.sessionId).toBe(a.sessionId);
    expect(depo().getir(b.termId)?.sessionId).toBe(b.sessionId);
    await bitir(a.pty, a.termId);
    expect(await servis.surdur({ termId: b.termId })).toEqual({ termId: b.termId, uzaktan: true });
    expect(ptyler[2]!.args.slice(0, 2)).toEqual(['--resume', b.sessionId]);
  });
});

describe('/clear kimliği', () => {
  it('doğrulanınca Stop\'ta, sonra çıkışta DB\'ye yazılır', async () => {
    const a = await ac();
    const Y = randomUUID();
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: Y });
    servis.kancaOlayi(a.termId, { olay: 'Stop', sessionId: Y });
    await bosalt();
    expect(depo().getir(a.termId)?.sessionId).toBe(a.sessionId);
    oturumEkle('claude-ana', Y);
    servis.kancaOlayi(a.termId, { olay: 'Stop', sessionId: Y });
    await vi.waitFor(() => expect(depo().getir(a.termId)?.sessionId).toBe(Y));
    const Z = randomUUID();
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: Z });
    servis.kancaOlayi(a.termId, { olay: 'Stop', sessionId: Z });
    await bosalt();
    expect(depo().getir(a.termId)?.sessionId).toBe(Y);
    oturumEkle('claude-ana', Z);
    await bitir(a.pty, a.termId);
    expect(depo().getir(a.termId)?.sessionId).toBe(Z);
  });

  it('doğrulama sürerken gelen yeni kimlik ve Stop kaybolmaz: eski doğrulama bitince yenisi denenir', async () => {
    const a = await ac();
    const [X, Y] = [randomUUID(), randomUUID()];
    let birak = (): void => undefined;
    geciktir.set(X, new Promise<void>((coz) => { birak = coz; }));
    oturumEkle('claude-ana', X);
    oturumEkle('claude-ana', Y);
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: X });
    servis.kancaOlayi(a.termId, { olay: 'Stop', sessionId: X });
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: Y });
    servis.kancaOlayi(a.termId, { olay: 'Stop', sessionId: Y });
    await bosalt();
    expect(bilgiCagrilari.filter((id) => id === Y)).toHaveLength(0);
    birak();
    await vi.waitFor(() => expect(depo().getir(a.termId)?.sessionId).toBe(Y));
    expect(depo().sessiondanGetir(X)).toBeUndefined();
  });

  it('oturumDogrula yoksa yeni kimlik DB\'ye hiç yazılmaz (fail-closed)', async () => {
    await servis.hepsiniKapat();
    servis = kur({ disGecmis: (h, id, s) => gecmis.disGecmis(h, id, s), surdurDogrula: (s, h, id) => gecmis.surdurDogrula(s, h, id) });
    const a = await ac();
    const Y = randomUUID();
    oturumEkle('claude-ana', Y);
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: Y });
    servis.kancaOlayi(a.termId, { olay: 'Stop', sessionId: Y });
    await bosalt();
    // Bellekte yine tutulur: aynı kimlik ikinci PTY'de açılmaz.
    expect(yuvalar.canliSessionMi(Y)).toBe(true);
    await bitir(a.pty, a.termId);
    expect(depo().getir(a.termId)?.sessionId).toBe(a.sessionId);
    expect(bilgiCagrilari).not.toContain(Y);
  });
});

describe('kapanış sırası', () => {
  it('çıkışta DB hemen bitti olur; doğrulama sürerken liste canlı göstermez, Sürdür bekleyip yeni kimliği açar', async () => {
    const a = await ac();
    const Y = randomUUID();
    let birak = (): void => undefined;
    geciktir.set(Y, new Promise<void>((coz) => { birak = coz; }));
    oturumEkle('claude-ana', Y);
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: Y });
    a.pty.cik(0);
    await vi.waitFor(() => expect(depo().getir(a.termId)?.durum).toBe('bitti'));
    expect(servis.liste().oturumlar.find((o) => o.termId === a.termId)?.durum).toBe('bitti');
    expect(yuvalar.canliSessionMi(Y)).toBe(true);
    const surdur = servis.surdur({ termId: a.termId });
    await bosalt();
    expect(ptyler).toHaveLength(1);
    birak();
    await expect(surdur).resolves.toEqual({ termId: a.termId, uzaktan: true });
    expect(ptyler[1]!.args.slice(0, 2)).toEqual(['--resume', Y]);
  });

  it('host kapanışı bekleyen /clear kimliğini kesildi yazmadan önce doğrular', async () => {
    const a = await ac();
    const Y = randomUUID();
    oturumEkle('claude-ana', Y);
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: Y });
    await servis.hepsiniKapat();
    expect(depo().getir(a.termId)).toMatchObject({ durum: 'kesildi', sessionId: Y });
    expect(yuvalar.canliSessionMi(Y)).toBe(false);
  });

  it('çıkışta doğrulama süre sınırını aşarsa yuva bırakılır, Sürdür açılır, geç sonuç DB\'ye yazılmaz', async () => {
    await servis.hepsiniKapat();
    servis = kur(gecmis, { cikisDogrulamaMs: 20 });
    const a = await ac();
    const Y = randomUUID();
    let birak = (): void => undefined;
    geciktir.set(Y, new Promise<void>((coz) => { birak = coz; }));
    oturumEkle('claude-ana', Y);
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: Y });
    await bitir(a.pty, a.termId);
    expect(yuvalar.canliSessionMi(Y)).toBe(false);
    expect(await servis.surdur({ termId: a.termId })).toEqual({ termId: a.termId, uzaktan: true });
    expect(ptyler[1]!.args.slice(0, 2)).toEqual(['--resume', a.sessionId]);
    birak();
    await bosalt();
    expect(depo().getir(a.termId)?.sessionId).toBe(a.sessionId);
  });

  it('host kapanışında doğrulama süre sınırını aşarsa eski kimlik kalır, kapanış takılmaz', async () => {
    await servis.hepsiniKapat();
    servis = kur(gecmis, { kapanisDogrulamaMs: 20 });
    const a = await ac();
    const Y = randomUUID();
    geciktir.set(Y, new Promise<void>(() => undefined));
    oturumEkle('claude-ana', Y);
    servis.kancaOlayi(a.termId, { olay: 'SessionStart', sessionId: Y });
    await servis.hepsiniKapat();
    expect(depo().getir(a.termId)).toMatchObject({ durum: 'kesildi', sessionId: a.sessionId });
    expect(yuvalar.canliSessionMi(Y)).toBe(false);
  });
});
