// Disk ve bellek kritik koruma testleri: terminal açılış/sürdürme/kabuk reddi, Cep ve iş ilanı muafiyeti,
// kaynakOnayi geçişi, canlı oturumların sürmesi ve SDK kuyruk ertelemesi (hesap değişimi yok).
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  GOREV_HATA_KODLARI as GK,
  PROTOKOL_SURUMU,
  TERMINAL_HATA_KODLARI as TK,
  YanitSemasi,
  type OfisYaml,
  type TerminalHedef,
} from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { terminalKur, type TerminalKatmani } from '../../src/baslat/terminal.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { dbAc, type Db } from '../../src/db.js';
import { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import {
  BELLEK_KRITIK_CIKIS_MS,
  GIB,
  KaynakIzleyici,
  type HamKaynakOlcumu,
  type KaynakKoruma,
} from '../../src/kaynak/index.js';
import { migrationUygula } from '../../src/migrations/index.js';
import { kuyrukKarari } from '../../src/orkestrasyon/kuyruk.js';
import type { PtyCikisi, PtySecenekleri, PtySureci } from '../../src/terminal/pty.js';
import { Istemci } from '../yardimci/istemci.js';
import { bekle, durum, kayit, kur, ofisYaml, SahteAdaptor } from '../orkestrasyon/yardimci.js';

const TOKEN = 'e5'.repeat(32);

class SahtePty implements PtySureci {
  readonly pid = 60_000 + Math.floor(Math.random() * 1000);
  oldu = false;
  #cikis = new Set<(c: PtyCikisi) => void>();
  constructor(readonly bin: string, readonly args: readonly string[], readonly sec: PtySecenekleri) {}
  onData(): () => void { return () => undefined; }
  onExit(f: (c: PtyCikisi) => void): () => void { this.#cikis.add(f); return () => this.#cikis.delete(f); }
  pause(): void {}
  resume(): void {}
  write(): void {}
  resize(): void {}
  kill(): void { this.oldu = true; for (const f of [...this.#cikis]) f({ exitCode: 0 }); }
}

const temizlik: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (temizlik.length > 0) await temizlik.pop()?.();
});

/** Gerçek EkServisi gibi tüketen sahte ek deposu: bağlanan ek `gelen`den düşer, ikinci bağlama ek_gecersiz. */
function tuketenEkler() {
  const gelen = new Set(['ek_a', 'ek_b']);
  const baglanan: string[] = [];
  return {
    baglanan,
    terminaleBagla(id: string, dizin: string): Promise<string> {
      if (!gelen.delete(id)) return Promise.reject(new IpcHatasi('ek_gecersiz', 'Ek terminale bağlanamadı'));
      baglanan.push(id);
      return Promise.resolve(join(dizin, `${id}.png`));
    },
  };
}

async function terminalOrtamiKur(kaynak?: KaynakKoruma, ekler?: ReturnType<typeof tuketenEkler>) {
  const kok = await realpath(await mkdtemp(join(tmpdir(), 'kkor-')));
  const db: Db = dbAc(':memory:');
  migrationUygula(db);
  const kayitModu = new KayitModu();
  const sunucu = new IpcSunucusu({ soketYolu: join(kok, 'h.sock'), hostVersion: 'test', token: TOKEN, kayitModu });
  await sunucu.dinle();
  const veri: OfisYaml = await ofisYaml(kok);
  const ptyler: SahtePty[] = [];
  const katman: TerminalKatmani = terminalKur({
    sunucu,
    db,
    kayitModu,
    etkin: () => veri,
    runtime: { binler: { claude: '/usr/local/bin/claude' } },
    yollar: { veri: join(kok, 'veri'), hostSock: join(kok, 'h.sock'), ofisYaml: join(kok, 'ofis.yaml') },
    gm: { hedefOner: () => Promise.resolve({ durum: 'hata' }) },
    log: () => undefined,
    isBekle: () => Promise.resolve(),
    gecmisKaynagi: { listele: () => Promise.resolve([]), bilgi: () => Promise.resolve(null) },
    ptyBaslat: (bin, args, sec) => { const p = new SahtePty(bin, args, sec); ptyler.push(p); return p; },
    ...(kaynak === undefined ? {} : { kaynak }),
    ...(ekler === undefined ? {} : { ekler }),
  });
  const ui = await Istemci.ac(join(kok, 'h.sock'));
  ui.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
  await ui.bekle(1);
  temizlik.push(async () => {
    ui.soket.destroy();
    await katman.kapat();
    await sunucu.kapat();
    db.kapat();
    await rm(kok, { recursive: true, force: true });
  });

  async function cagir(method: string, params: unknown) {
    const id = randomUUID();
    ui.gonder({ v: PROTOKOL_SURUMU, id, method, params });
    return YanitSemasi.parse(await ui.bul((s) => typeof s === 'object' && s !== null && (s as { id?: string }).id === id));
  }
  return { kok, katman, ptyler, cagir };
}

/** Kanca rolüyle SessionStart: terminal hazır olur (canlıya iş yazılabilir). */
async function hazir(pty: SahtePty | undefined, sessionId: string): Promise<void> {
  const istemci = await Istemci.ac(pty?.sec.env.OFIS_SOCK ?? '');
  temizlik.push(() => { istemci.soket.destroy(); });
  istemci.gonder({ protocolVersion: PROTOKOL_SURUMU, token: pty?.sec.env.OFIS_KANCA_TOKEN, rol: 'kanca' });
  await istemci.bekle(1);
  istemci.gonder({ v: PROTOKOL_SURUMU, id: randomUUID(), method: 'kanca.terminalOlay', params: { olay: { olay: 'SessionStart', sessionId } } });
  expect(YanitSemasi.parse((await istemci.bekle(2))[1])).toMatchObject({ ok: true });
}

async function hataKodu(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof IpcHatasi) return e.kod;
    throw e;
  }
  throw new Error('Hata beklenirdi');
}

describe('terminal disk ve bellek koruması', () => {
  const proje: TerminalHedef = { tur: 'proje', projeId: 'kukla', ad: 'kukla' };

  const kod = (y: { ok: boolean; hata?: { kod: string } }): string => (y.ok ? 'ok' : y.hata?.kod ?? 'kodsuz');
  const ilanKipi = { anaMakineler: [] };

  it('disk kritikte yeni terminal/sürdürme/ilan reddedilir (onayla da); canlı terminale iş ve zsh kabuğu serbest', async () => {
    let diskKritik = false;
    const { katman, ptyler, cagir } = await terminalOrtamiKur({
      diskKritikMi: () => diskKritik,
      bellekKritikMi: () => false,
    });
    const acilan = await cagir('terminal.baslat', { hedef: proje, hesapId: 'claude-ana' });
    expect(acilan.ok).toBe(true);
    const { termId, sessionId } = (acilan as { result: { termId: string; sessionId: string } }).result;
    await hazir(ptyler[0], sessionId);

    diskKritik = true;
    expect(kod(await cagir('terminal.baslat', { hedef: proje, hesapId: 'claude-ana', kaynakOnayi: true }))).toBe(TK.diskDolu);
    expect(kod(await cagir('terminal.isVer', { soru: 'konu', kisiselKonu: 'notlar', kaynakOnayi: true }))).toBe(TK.diskDolu);
    expect(kod(await cagir('terminal.surdur', { termId, kaynakOnayi: true }))).toBe(TK.diskDolu);
    expect(await hataKodu(katman.mobil.isVer({ soru: 'cep', kisiselKonu: 'notlar' }))).toBe(TK.diskDolu);
    expect(await hataKodu(katman.baslat({ hedef: proje, hesapId: 'claude-ana' }, { ilanKipi }))).toBe(TK.diskDolu);

    // Canlı terminale iş (Mac ve Cep) yeni süreç açmaz, reddedilmez.
    expect(await cagir('terminal.isVer', { soru: 'canlıya', projeId: 'kukla' })).toMatchObject({ ok: true, result: { termId, yeni: false } });
    expect(await katman.mobil.isVer({ soru: 'cepten canlıya', projeId: 'kukla' })).toMatchObject({ termId, yeni: false });
    // Yer açmak için zsh kabuğu disk kritikte de açılır.
    expect(kod(await cagir('terminal.kabukBaslat', { hedef: proje }))).toBe('ok');

    expect(ptyler[0]?.oldu).toBe(false);
    expect(await cagir('terminal.yaz', { termId, veri: 'merhaba' })).toMatchObject({ ok: true });
  });

  it('bellek kritikte Mac onay ister (baslat/isVer/kabuk/surdur); canlıya iş, Cep ve ilan kipi muaf', async () => {
    const { katman, ptyler, cagir } = await terminalOrtamiKur({ diskKritikMi: () => false, bellekKritikMi: () => true });

    expect(kod(await cagir('terminal.baslat', { hedef: proje, hesapId: 'claude-ana' }))).toBe(TK.bellekKritik);
    expect(kod(await cagir('terminal.isVer', { soru: 'test', projeId: 'kukla' }))).toBe(TK.bellekKritik);
    expect(kod(await cagir('terminal.kabukBaslat', { hedef: proje }))).toBe(TK.bellekKritik);
    expect(kod(await cagir('terminal.kabukBaslat', { hedef: proje, kaynakOnayi: true }))).toBe('ok');

    const onayli = await cagir('terminal.isVer', { soru: 'onayli', projeId: 'kukla', kaynakOnayi: true });
    expect(onayli).toMatchObject({ ok: true, result: { yeni: true } });
    const { termId, sessionId } = (onayli as { result: { termId: string; sessionId: string } }).result;
    await hazir(ptyler.at(-1), sessionId);
    // Canlı terminale yazma onaysız da geçer.
    expect(await cagir('terminal.isVer', { soru: 'ikinci', projeId: 'kukla' })).toMatchObject({ ok: true, result: { termId, yeni: false } });

    // Sürdürme de bellek kapısına tabi; onayla kapıyı geçer (sonraki doğrulama ayrı konu).
    expect(kod(await cagir('terminal.surdur', { termId }))).toBe(TK.bellekKritik);
    expect(kod(await cagir('terminal.surdur', { termId, kaynakOnayi: true }))).not.toBe(TK.bellekKritik);

    // Cep yeni terminali ve ilan kipi muaf; ilan kipi olmadan host içi açılış da onay ister.
    expect(await katman.mobil.isVer({ soru: 'cepten', kisiselKonu: 'notlar' })).toMatchObject({ yeni: true });
    expect(await hataKodu(katman.baslat({ hedef: { tur: 'kisisel', konu: 'ilan' }, hesapId: 'claude-ana' }))).toBe(TK.bellekKritik);
    const ilan = await katman.baslat({ hedef: { tur: 'kisisel', konu: 'ilan' }, hesapId: 'claude-ana' }, { ilanKipi });
    expect(ilan.termId).toBeTruthy();
  });

  it('bellek kritikte reddedilen açılış eki tüketmez; onaylı tekrar aynı eki terminale bağlar (isVer ve baslat)', async () => {
    const ekler = tuketenEkler();
    const { ptyler, cagir } = await terminalOrtamiKur({ diskKritikMi: () => false, bellekKritikMi: () => true }, ekler);

    const isVer = { soru: 'görsele bak', kisiselKonu: 'notlar', ekler: ['ek_a'] };
    expect(kod(await cagir('terminal.isVer', isVer))).toBe(TK.bellekKritik);
    expect(ekler.baglanan).toEqual([]);
    expect(await cagir('terminal.isVer', { ...isVer, kaynakOnayi: true })).toMatchObject({ ok: true, result: { yeni: true } });
    expect(ekler.baglanan).toEqual(['ek_a']);
    expect(ptyler.at(-1)?.args.at(-1)).toContain('ek_a.png');

    const baslat = { hedef: proje, hesapId: 'claude-ana', soru: 'bak', ekler: ['ek_b'] };
    expect(kod(await cagir('terminal.baslat', baslat))).toBe(TK.bellekKritik);
    expect(ekler.baglanan).toEqual(['ek_a']);
    expect(kod(await cagir('terminal.baslat', { ...baslat, kaynakOnayi: true }))).toBe('ok');
    expect(ekler.baglanan).toEqual(['ek_a', 'ek_b']);
    expect(ptyler.at(-1)?.args.at(-1)).toContain('ek_b.png');
  });
});

describe('SDK koşu koruması ve kuyruk ertelemesi', () => {
  it('kuyrukKarari kaynakEngeli true iken hiçbir öğe seçmez ve hesap değiştirmez', () => {
    const bekleyen = [
      { runId: 'r1', calisanId: 'yazar', saglayici: 'claude', hesapId: 'claude-ana', cwd: '/p', yazar: true },
      { runId: 'r2', calisanId: 'arastirmaci', saglayici: 'claude', hesapId: 'claude-ana', cwd: '/p', yazar: false },
    ];
    const karar = kuyrukKarari(bekleyen, [], { genel: 3, saglayici: { claude: 2 } }, () => true, () => false, true);
    expect(karar.secilen).toEqual([]);
    // Kuyruktaki koşu nedenli bekler (kartta "Bellek kritik" görünür).
    expect(karar.bekleyenler.map((b) => [b.runId, b.tur])).toEqual([['r1', 'kaynakKritik'], ['r2', 'kaynakKritik']]);
    const serbest = kuyrukKarari(bekleyen, [], { genel: 3, saglayici: { claude: 2 } }, () => true, () => false, false);
    expect(serbest.secilen.map((o) => o.runId)).toEqual(['r1', 'r2']);
    expect(serbest.secilen.map((o) => o.hesapId)).toEqual(['claude-ana', 'claude-ana']);
  });

  it('disk kritikte yeni SDK koşusu disk_dolu döner; bellek kritikte kuyrukta bekleyip kritik bitince sırayla başlar', async () => {
    const kok = await realpath(await mkdtemp(join(tmpdir(), 'kork-')));
    let simdi = Date.parse('2026-12-10T14:00:00.000Z');
    let olcum: HamKaynakOlcumu = {
      basincDuzeyi: 4,
      takasKullanilanBayt: 100,
      takasToplamBayt: 1000,
      bosBayt: 3 * GIB,
      rssBayt: 50_000_000,
    };
    const izleyici = new KaynakIzleyici({ veriDizini: kok, saat: () => simdi, olc: async () => olcum });
    await izleyici.olcumYap();

    const claude = new SahteAdaptor('claude', (t) => ({
      olaylar: [{ type: 'started' }, { type: 'done', rapor: `ok:${t.prompt}` }],
    }));
    const k = await kur(kok, kayit(claude), { kaynak: izleyici, saat: () => simdi });
    const birak = izleyici.kademeDegisince(() => k.servis.pompala());
    await k.servis.baslat();
    temizlik.push(async () => {
      birak();
      await k.servis.durdur();
      k.yazici.kapat();
      k.db.kapat();
      await rm(kok, { recursive: true, force: true });
    });

    // Disk kritikken yeni SDK koşusu reddedilir.
    expect(await hataKodu(k.servis.olustur({ calisanId: 'yazar', prompt: 'disk-test' }))).toBe(GK.diskDolu);
    expect(claude.tanimlar).toHaveLength(0);

    // Disk normale dönsün (≥ 11 GiB), ama bellek hâlâ kritik kalsın.
    simdi += 30_000;
    olcum = { ...olcum, bosBayt: 12 * GIB, basincDuzeyi: 4 };
    await izleyici.olcumYap();
    expect(izleyici.diskKritikMi()).toBe(false);
    expect(izleyici.bellekKritikMi()).toBe(true);

    // İki SDK koşusu kuyruğa alınır, bellek kritikken başlamaz.
    const g1 = await k.servis.olustur({ calisanId: 'yazar', prompt: 'birinci' });
    const g2 = await k.servis.olustur({ calisanId: 'arastirmaci', prompt: 'ikinci' });
    expect(g1.durum).toBe('kuyrukta');
    expect(g2.durum).toBe('kuyrukta');
    expect(claude.tanimlar).toHaveLength(0);

    // Bellek normal ölçümü: 60 sn dolmadan hâlâ kritik, başlamaz.
    simdi += 30_000;
    olcum = { ...olcum, basincDuzeyi: 1 };
    await izleyici.olcumYap();
    expect(izleyici.bellekKritikMi()).toBe(true);
    expect(claude.tanimlar).toHaveLength(0);

    // 60 sn kesintisiz kritik-dışı dolunca kritik biter ve koşular sırayla aynı hesapla başlar.
    simdi += BELLEK_KRITIK_CIKIS_MS;
    await izleyici.olcumYap();
    expect(izleyici.bellekKritikMi()).toBe(false);

    await bekle(() => durum(k.db, g1.kosuId) === 'bitti' && durum(k.db, g2.kosuId) === 'bitti');
    expect(claude.tanimlar.map((t) => t.hesapId)).toEqual(['claude-ana', 'claude-ana']);
    expect(claude.tanimlar.map((t) => t.calisanId)).toEqual(['yazar', 'arastirmaci']);
  });

  it('zincir adımı disk kritikte hata olmaz, kaynakKritik bekler; kademe dinleyicisi olmasa da motor tiki başlatır', async () => {
    const kok = await realpath(await mkdtemp(join(tmpdir(), 'korz-')));
    let diskKritik = false;
    const claude = new SahteAdaptor('claude', () => ({ olaylar: [{ type: 'started' }, { type: 'done', rapor: 'ok' }] }));
    const k = await kur(kok, kayit(claude), { kaynak: { diskKritikMi: () => diskKritik, bellekKritikMi: () => false }, tikMs: 20 });
    await k.servis.baslat();
    temizlik.push(async () => {
      await k.servis.durdur();
      k.yazici.kapat();
      k.db.kapat();
      await rm(kok, { recursive: true, force: true });
    });
    const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'ilk' });
    await bekle(() => durum(k.db, g.kosuId) === 'bitti');
    const adim = k.servis.depo.gorevinAdimi(g.gorevId);
    if (adim === undefined) throw new Error('adım yok');

    diskKritik = true;
    // Elle devam yolu reddedilir; zincir yolu (diskBekle) kuyruğa alır ve nedenli bekletir.
    expect(await hataKodu(k.servis.adimKuyrugaAl(g.gorevId, adim))).toBe(GK.diskDolu);
    const zincir = await k.servis.adimKuyrugaAl(g.gorevId, adim, { diskBekle: true });
    expect(durum(k.db, zincir.kosuId)).toBe('kuyrukta');
    expect(k.servis.bekleme.kuyruktaki(zincir.kosuId)?.tur).toBe('kaynakKritik');
    expect(claude.tanimlar).toHaveLength(1);

    diskKritik = false; // dinleyici yok: yalnız motor tiki pompalar
    await bekle(() => durum(k.db, zincir.kosuId) === 'bitti');
    expect(claude.tanimlar).toHaveLength(2);
  });
});
