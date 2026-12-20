// Terminal iş girişi (terminal.isVer, mesaj, durdur): aynı kökte canlı terminal yeniden kullanılır, yazma
// yalnız hazır ve onaysızken (bracketed paste + ayrı Enter), bitmiş oturum sürdürülür, kayıt modu kapalı tutar.
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTOKOL_SURUMU, TERMINAL_HATA_KODLARI as K, YanitSemasi, type OfisYaml, type TerminalKancaOlayi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalKur, type TerminalKatmani } from '../../src/baslat/terminal.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { metinTemizle } from '../../src/terminal/isGirisi.js';
import type { DisOturumKaydi } from '../../src/terminal/listeCocugu.js';
import type { PtyCikisi, PtySecenekleri, PtySureci } from '../../src/terminal/pty.js';
import { Istemci } from '../yardimci/istemci.js';
import { ofisYaml } from '../orkestrasyon/yardimci.js';

const TOKEN = 'c4'.repeat(32);
const PASTE_BAS = '\x1b[200~';
const PASTE_SON = '\x1b[201~';

class SahtePty implements PtySureci {
  readonly pid = 41_000 + Math.floor(Math.random() * 1000);
  readonly yazilan: string[] = [];
  #veri = new Set<(v: string | Uint8Array) => void>();
  #cikis = new Set<(c: PtyCikisi) => void>();
  constructor(readonly bin: string, readonly args: readonly string[], readonly sec: PtySecenekleri) {}
  onData(f: (v: string | Uint8Array) => void): () => void { this.#veri.add(f); return () => this.#veri.delete(f); }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(v: string): void { this.yazilan.push(v); }
  resize(): void {}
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
let bilinen: Map<string, DisOturumKaydi>;
const temizlik: (() => unknown)[] = [];

beforeEach(async () => {
  kok = await mkdtemp(join(tmpdir(), 'tisg-'));
  db = dbAc(':memory:');
  migrationUygula(db);
  kayitModu = new KayitModu();
  sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h.sock'), hostVersion: 'test', token: TOKEN, kayitModu });
  await sunucu.dinle();
  veri = await ofisYaml(kok);
  ptyler = [];
  bilinen = new Map();
  katman = terminalKur({
    sunucu, db, kayitModu, etkin: () => veri, runtime: { binler: { claude: '/usr/local/bin/claude' } },
    yollar: { veri: join(kok, 'veri'), hostSock: join(kok, 'h.sock'), ofisYaml: join(kok, 'ofis.yaml') },
    gm: { hedefOner: () => Promise.resolve({ durum: 'tamam', hedef: { tur: 'proje', projeId: 'kukla' } }) }, log: () => undefined,
    ekler: { terminaleBagla: (ekId, dizin) => Promise.resolve(join(dizin, `${ekId}.png`)) },
    isBekle: () => Promise.resolve(),
    gecmisKaynagi: { listele: () => Promise.resolve([...bilinen.values()]), bilgi: (_k, id) => Promise.resolve(bilinen.get(id) ?? null) },
    ptyBaslat: (bin, args, sec) => {
      const p = new SahtePty(bin, args, sec);
      ptyler.push(p);
      return p;
    },
  });
});

afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await katman.kapat();
  await sunucu.kapat();
  db.kapat();
  await rm(kok, { recursive: true, force: true });
});

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof IpcHatasi) return e.kod;
    throw e;
  }
  throw new Error('Hata beklenirdi');
}

/** Kanca istemcisiyle olay gönderir (servis ve telefon durumu birlikte görür). */
async function olay(pty: SahtePty, o: TerminalKancaOlayi): Promise<void> {
  const istemci = await Istemci.ac(pty.sec.env.OFIS_SOCK ?? '');
  temizlik.push(() => istemci.soket.destroy());
  istemci.gonder({ protocolVersion: PROTOKOL_SURUMU, token: pty.sec.env.OFIS_KANCA_TOKEN, rol: 'kanca' });
  await istemci.bekle(1);
  istemci.gonder({ v: PROTOKOL_SURUMU, id: randomUUID(), method: 'kanca.terminalOlay', params: { olay: o } });
  const satirlar = await istemci.bekle(2);
  expect(YanitSemasi.parse(satirlar[1])).toMatchObject({ ok: true });
}

const durumu = (termId: string): string | undefined => katman.mobil.oturumlar(0, 10).find((o) => o.termId === termId)?.durum;

/** Açık proje seçimiyle ilk iş; SessionStart ile hazır olur. */
async function hazirTerminal(): Promise<{ termId: string; sessionId: string; pty: SahtePty }> {
  const r = await katman.mobil.isVer({ soru: 'ilk iş', projeId: 'kukla' });
  const pty = ptyler.at(-1)!;
  await olay(pty, { olay: 'SessionStart', sessionId: r.sessionId });
  return { termId: r.termId, sessionId: r.sessionId, pty };
}

describe('terminal.isVer', () => {
  it('ilk iş yeni PTY açar; aynı kökteki ikinci iş ona bracketed paste + ayrı Enter ile yazılır', async () => {
    const ilk = await katman.mobil.isVer({ soru: 'ilk iş', projeId: 'kukla' });
    expect(ilk).toMatchObject({ yeni: true, hedef: { tur: 'proje', projeId: 'kukla' } });
    expect(ptyler).toHaveLength(1);
    expect(ptyler[0]?.args.at(-1)).toBe('ilk iş');
    await olay(ptyler[0]!, { olay: 'SessionStart', sessionId: ilk.sessionId });
    // Hedef boş: GM önerisi aynı kökü verir, yeni PTY açılmaz.
    const ikinci = await katman.mobil.isVer({ soru: 'ikinci\r\niş\x1b[201~' });
    expect(ikinci).toEqual({ termId: ilk.termId, sessionId: ilk.sessionId, yeni: false, hedef: ilk.hedef });
    expect(ptyler).toHaveLength(1);
    expect(ptyler[0]?.yazilan).toEqual([`${PASTE_BAS}ikinci\niş[201~${PASTE_SON}`, '\r']);
  });

  it('ekler önce yapıştırılır, sonra metin; ekler arası boşluk', async () => {
    const { termId, pty } = await hazirTerminal();
    await katman.mobil.isVer({ soru: 'bak', projeId: 'kukla', ekler: ['a1', 'b2'] });
    const dizin = join(kok, 'veri-ekler', termId);
    expect(pty.yazilan).toEqual([
      `${PASTE_BAS}'${join(dizin, 'a1.png')}'${PASTE_SON}`, ' ', `${PASTE_BAS}'${join(dizin, 'b2.png')}'${PASTE_SON}`, ' ',
      `${PASTE_BAS}bak${PASTE_SON}`, '\r',
    ]);
  });

  it('SessionStart öncesi oturum_mesgul, onay beklerken onay_bekliyor; hiçbir şey yazılmaz', async () => {
    const ilk = await katman.mobil.isVer({ soru: 'ilk iş', projeId: 'kukla' });
    const pty = ptyler[0]!;
    expect(await hataKodu(katman.mobil.isVer({ soru: 'x', projeId: 'kukla' }))).toBe(K.oturumMesgul);
    // Açılış diyaloğuna Esc gitmez.
    expect(await hataKodu(katman.mobil.durdur(ilk.termId))).toBe(K.oturumMesgul);
    await olay(pty, { olay: 'SessionStart', sessionId: ilk.sessionId });
    await olay(pty, { olay: 'PermissionRequest', sessionId: ilk.sessionId });
    expect(await hataKodu(katman.mobil.isVer({ soru: 'x', projeId: 'kukla' }))).toBe(K.onayBekliyor);
    expect(await hataKodu(katman.mobil.mesaj(ilk.termId, 'x'))).toBe(K.onayBekliyor);
    expect(pty.yazilan).toEqual([]);
    expect(ptyler).toHaveLength(1);
  });

  it('açık hesap canlı terminalinkinden farklıysa oturum_mesgul', async () => {
    await hazirTerminal();
    expect(await hataKodu(katman.mobil.isVer({ soru: 'x', projeId: 'kukla', hesapId: 'claude-yedek' }))).toBe(K.oturumMesgul);
    expect(ptyler).toHaveLength(1);
  });

  it('aynı klasöre çözülen başka proje canlı terminali devralmaz: oturum_mesgul', async () => {
    await hazirTerminal();
    const kukla = veri.projeler?.['kukla'];
    veri = { ...veri, projeler: { ...veri.projeler, ikiz: { ...kukla!, sorumlu: undefined } } } as OfisYaml;
    expect(await hataKodu(katman.mobil.isVer({ soru: 'x', projeId: 'ikiz' }))).toBe(K.oturumMesgul);
    expect(ptyler).toHaveLength(1);
    expect(ptyler[0]?.yazilan).toEqual([]);
  });

  it('eşzamanlı iki ekli iş sırayla yazılır: birinin eki ötekinin metnine karışmaz', async () => {
    const { termId, pty } = await hazirTerminal();
    await Promise.all([
      katman.mobil.isVer({ soru: 'bir', projeId: 'kukla', ekler: ['a1'] }),
      katman.mobil.isVer({ soru: 'iki', projeId: 'kukla', ekler: ['b2'] }),
    ]);
    const dizin = join(kok, 'veri-ekler', termId);
    expect(pty.yazilan).toEqual([
      `${PASTE_BAS}'${join(dizin, 'a1.png')}'${PASTE_SON}`, ' ', `${PASTE_BAS}bir${PASTE_SON}`, '\r',
      `${PASTE_BAS}'${join(dizin, 'b2.png')}'${PASTE_SON}`, ' ', `${PASTE_BAS}iki${PASTE_SON}`, '\r',
    ]);
  });

  it('kayıt modunda kayit_modu; PTY açılmaz', async () => {
    kayitModu.ayarla(true);
    expect(await hataKodu(katman.mobil.isVer({ soru: 'x', projeId: 'kukla' }))).toBe(K.kayitModu);
    expect(await hataKodu(katman.mobil.mesaj(randomUUID(), 'x'))).toBe(K.kayitModu);
    expect(await hataKodu(katman.mobil.durdur(randomUUID()))).toBe(K.kayitModu);
    expect(ptyler).toEqual([]);
  });

  it('GM yeni_proje önerirse doğrudan isVer (Cep yolu) kişisel konuya düşer', async () => {
    await katman.kapat();
    await sunucu.kapat();
    sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h2.sock'), hostVersion: 'test', token: TOKEN, kayitModu });
    await sunucu.dinle();
    katman = terminalKur({
      sunucu, db, kayitModu, etkin: () => veri, runtime: { binler: { claude: '/usr/local/bin/claude' } },
      yollar: { veri: join(kok, 'veri'), hostSock: join(kok, 'h2.sock'), ofisYaml: join(kok, 'ofis.yaml') },
      gm: { hedefOner: () => Promise.resolve({ durum: 'tamam', hedef: { tur: 'yeni_proje', id: 'yeni-fikir', ad: 'Yeni Fikir' } }) },
      ev: join(kok, 'ev'),
      log: () => undefined,
      isBekle: () => Promise.resolve(),
      ptyBaslat: (bin, args, sec) => {
        const p = new SahtePty(bin, args, sec);
        ptyler.push(p);
        return p;
      },
    });
    const r = await katman.mobil.isVer({ soru: 'yeni iş fikri araştır' });
    expect(r.hedef).toEqual({ tur: 'kisisel', konu: 'yeni-fikir' });
    expect(ptyler).toHaveLength(1);
    expect(ptyler[0]?.sec.cwd).toContain(join('Documents', 'Kisisel', 'yeni-fikir'));
  });
});

describe('mesaj ve durdur', () => {
  it('Stop → yanitBekliyor; yanıt yazılınca calisiyor; UserPromptSubmit de calisiyor yapar', async () => {
    const { termId, sessionId, pty } = await hazirTerminal();
    await olay(pty, { olay: 'Stop', sessionId });
    expect(durumu(termId)).toBe('yanitBekliyor');
    expect(await katman.mobil.mesaj(termId, 'devam')).toEqual({ termId, yeni: false });
    expect(durumu(termId)).toBe('calisiyor');
    await olay(pty, { olay: 'Stop', sessionId });
    await olay(pty, { olay: 'UserPromptSubmit', sessionId });
    expect(durumu(termId)).toBe('calisiyor');
  });

  it('bitmiş oturuma mesaj aynı termId ile sürdürür: --resume <id> … -- <metin>', async () => {
    const { termId, sessionId, pty } = await hazirTerminal();
    bilinen.set(sessionId, { sessionId, baslik: 'b', lastModified: 1, cwd: pty.sec.cwd });
    const esik = Date.now();
    pty.cik(0);
    await vi.waitFor(() => expect(katman.oturumDurumu(termId)).toBe('bitti'));
    expect(katman.mobil.kayitli(termId)).toBe(true);
    expect(await katman.mobil.mesaj(termId, 'yeniden bak')).toEqual({ termId, yeni: true });
    const yeni = ptyler.at(-1)!;
    expect(ptyler).toHaveLength(2);
    expect(yeni.args.slice(0, 2)).toEqual(['--resume', sessionId]);
    expect(yeni.args.slice(-2)).toEqual(['--', 'yeniden bak']);
    expect(katman.mobil.sonradanAcildi(esik)).toBe(true);
  });

  it('bilinmeyen termId: terminal_yok; kayitli false', async () => {
    const yok = randomUUID();
    expect(katman.mobil.kayitli(yok)).toBe(false);
    expect(await hataKodu(katman.mobil.mesaj(yok, 'x'))).toBe(K.terminalYok);
    expect(await katman.mobil.durdur(yok)).toEqual({ ok: false });
  });

  it('durdur tek Esc yazar; metinle Esc, bekleme, paste ve Enter', async () => {
    const { termId, pty } = await hazirTerminal();
    expect(await katman.mobil.durdur(termId)).toEqual({ ok: true });
    expect(pty.yazilan).toEqual(['\x1b']);
    expect(durumu(termId)).toBe('yanitBekliyor');
    vi.useFakeTimers();
    try {
      const sonuc = katman.mobil.durdur(termId, 'şunu yap');
      expect(pty.yazilan).toEqual(['\x1b', '\x1b']);
      await vi.advanceTimersByTimeAsync(300);
      expect(await sonuc).toEqual({ ok: true });
    } finally {
      vi.useRealTimers();
    }
    expect(pty.yazilan).toEqual(['\x1b', '\x1b', `${PASTE_BAS}şunu yap${PASTE_SON}`, '\r']);
    expect(durumu(termId)).toBe('calisiyor');
  });

  it('sonradanAcildi: eşikten sonra açılan terminal varsa true, yoksa false', async () => {
    const once = Date.now();
    expect(katman.mobil.sonradanAcildi(once)).toBe(false);
    await katman.mobil.isVer({ soru: 'x', projeId: 'kukla' });
    expect(katman.mobil.sonradanAcildi(once)).toBe(true);
    expect(katman.mobil.sonradanAcildi(Date.now() + 60_000)).toBe(false);
  });
});

describe('metinTemizle', () => {
  it('CR satır sonuna iner, kaçış ve kontrol karakterleri atılır, sekme kalır', () => {
    expect(metinTemizle('a\r\nb\rc\td\x1b[201~\x00\x7f')).toBe('a\nb\nc\td[201~');
  });
});

describe('Cep ekranı ve tuş', () => {
  it('güven diyaloğunda (SessionStart öncesi) ve onay beklerken tuş ham dizi olarak yazılır, onayı çözer', async () => {
    const ilk = await katman.mobil.isVer({ soru: 'ilk iş', projeId: 'kukla' });
    const pty = ptyler[0]!;
    expect(await katman.mobil.tus?.(ilk.termId, 'enter')).toEqual({ ok: true });
    await olay(pty, { olay: 'SessionStart', sessionId: ilk.sessionId });
    await olay(pty, { olay: 'PermissionRequest', sessionId: ilk.sessionId });
    expect(durumu(ilk.termId)).toBe('onayBekliyor');
    await katman.mobil.tus?.(ilk.termId, 'asagi');
    expect(durumu(ilk.termId)).toBe('onayBekliyor');
    await katman.mobil.tus?.(ilk.termId, '2');
    expect(durumu(ilk.termId)).not.toBe('onayBekliyor');
    expect(pty.yazilan).toEqual(['\r', '\x1b[B', '2']);
  });

  it('ekran PTY çıktısını düz metin verir; kapanınca ekran yok, tuş ok:false; kayıt modunda ret', async () => {
    const { termId, pty } = await hazirTerminal();
    pty.veriVer('\x1b[1mMerhaba\x1b[0m\r\n❯ 1. Evet');
    expect(await katman.mobil.ekran?.(termId)).toMatchObject({ satirlar: ['Merhaba', '❯ 1. Evet'], sutun: pty.sec.cols });
    kayitModu.ayarla(true);
    expect(await hataKodu(katman.mobil.ekran!(termId))).toBe(K.kayitModu);
    expect(await hataKodu(katman.mobil.tus!(termId, 'enter'))).toBe(K.kayitModu);
    kayitModu.ayarla(false);
    pty.cik(0);
    await vi.waitFor(() => expect(durumu(termId)).toBe('bitti'));
    expect(await katman.mobil.ekran?.(termId)).toBeUndefined();
    expect(await katman.mobil.tus?.(termId, 'enter')).toEqual({ ok: false });
    expect(pty.yazilan).toEqual([]);
  });
});

describe('Cep sonlandırma', () => {
  it('canlı terminal masaüstü kapatma yoluyla sonlanır; bitmişte ok:false; kayıt modunda ret', async () => {
    const { termId, pty } = await hazirTerminal();
    const kill = vi.spyOn(pty, 'kill');
    expect(katman.mobil.kapat?.(termId)).toEqual({ ok: true });
    expect(kill).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(durumu(termId)).toBe('bitti'));
    expect(katman.mobil.kapat?.(termId)).toEqual({ ok: false });
    kayitModu.ayarla(true);
    expect(() => katman.mobil.kapat!(randomUUID())).toThrow(IpcHatasi);
  });
});
