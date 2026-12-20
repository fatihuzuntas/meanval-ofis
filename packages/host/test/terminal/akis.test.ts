// Host terminal akışı, halka tampon ve geri basınç testleri (Kalem 6, S16 §7).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOKOL_SURUMU, TERMINAL_VERI_BAYT, TerminalDurumCercevesiSemasi,
  TerminalSahneCercevesiSemasi, TerminalVeriCercevesiSemasi, type TerminalVeriCercevesi,
} from '@ofis/contracts';
import { IpcSunucusu, type CerceveBasincSonucu } from '../../src/ipc/sunucu.js';
import {
  BIRLESME_BAYT, BIRLESME_MS, DURAKLAT_BAYT, TerminalAkisi, type PtyAkis, type TerminalBaglantisi,
} from '../../src/terminal/akis.js';
import { TerminalHalkasi, VARSAYILAN_HALKA_BAYT } from '../../src/terminal/halka.js';
import { terminalRpcKaydet } from '../../src/terminal/rpc.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

const TERM_A = '11111111-1111-4111-8111-111111111111';
const TERM_B = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'ab'.repeat(32);

class SahtePty implements PtyAkis {
  #dinleyici: ((veri: string | Uint8Array) => void) | null = null;
  duraklatSayisi = 0;
  surdurSayisi = 0;
  duraklatildi = false;
  onData(dinleyici: (veri: string | Uint8Array) => void): { dispose(): void } {
    this.#dinleyici = dinleyici;
    return { dispose: () => { this.#dinleyici = null; } };
  }
  pause(): void { this.duraklatSayisi += 1; this.duraklatildi = true; }
  resume(): void { this.surdurSayisi += 1; this.duraklatildi = false; }
  yay(veri: string | Uint8Array): void { this.#dinleyici?.(veri); }
}

class SahteBaglanti implements TerminalBaglantisi {
  readonly cerceveler: { readonly tur: string }[] = [];
  sonuc: CerceveBasincSonucu = 'gonderildi';
  #kapanis: (() => void)[] = [];
  #drainler: (() => void)[] = [];
  constructor(readonly baglantiNo: number) {}
  cerceveGonder(c: { readonly tur: string }): boolean {
    if (this.sonuc === 'yazilamaz') return false;
    this.cerceveler.push(c);
    return true;
  }
  cerceveGonderBasincli(c: { readonly tur: string }): CerceveBasincSonucu {
    if (this.sonuc === 'yazilamaz') return 'yazilamaz';
    this.cerceveler.push(c);
    return this.sonuc;
  }
  bosalinca(fn: () => void): () => void {
    this.#drainler.push(fn);
    return () => { const i = this.#drainler.indexOf(fn); if (i !== -1) this.#drainler.splice(i, 1); };
  }
  kapaninca(fn: () => void): void { this.#kapanis.push(fn); }
  drainTetikle(): void { this.sonuc = 'gonderildi'; for (const fn of this.#drainler.splice(0)) fn(); }
  kopar(): void { this.sonuc = 'yazilamaz'; for (const fn of this.#kapanis.splice(0)) fn(); }
  get drainDinleyiciSayisi(): number { return this.#drainler.length; }
  veriCerceveleri(): TerminalVeriCercevesi[] {
    return this.cerceveler.filter((c): c is TerminalVeriCercevesi => c.tur === 'terminal.veri');
  }
  metinBirlestir(): string {
    return Buffer.concat(this.veriCerceveleri().map((c) => Buffer.from(c.veri, 'base64'))).toString('utf8');
  }
}

const veriSeqleri = (satirlar: readonly unknown[]): number[] => satirlar
  .filter((s): s is TerminalVeriCercevesi => typeof s === 'object' && s !== null && (s as { tur?: string }).tur === 'terminal.veri')
  .map((c) => c.seq);

afterEach(() => { vi.useRealTimers(); });

describe('TerminalHalkasi', () => {
  it('varsayılan kapasite 2 MiB; boş parça eklemez ve sonSeq sonrası sıralı döner', () => {
    const h = new TerminalHalkasi();
    expect(h.kapasite).toBe(VARSAYILAN_HALKA_BAYT);
    expect(VARSAYILAN_HALKA_BAYT).toBe(2 * 1024 * 1024);
    expect(h.ekle(new Uint8Array(0))).toBeNull();
    const kaynak = Buffer.from('ilk');
    expect(h.ekle(kaynak)?.seq).toBe(1);
    kaynak.fill(0x78); // dış değişiklik halkayı bozmaz
    expect(h.ekle(Buffer.from('iki'))?.seq).toBe(2);
    expect(h.ekle(Buffer.from('uc'))?.seq).toBe(3);
    const tum = h.sonrasi();
    expect(tum.eksikGecmis).toBe(false);
    expect(tum.parcalar.map((p) => [p.seq, Buffer.from(p.veri).toString('utf8')])).toEqual([
      [1, 'ilk'], [2, 'iki'], [3, 'uc'],
    ]);
    expect(h.sonrasi(1).parcalar.map((p) => p.seq)).toEqual([2, 3]);
    expect(h.sonrasi(3)).toEqual({ parcalar: [], eksikGecmis: false, sonSeq: 3 });
  });

  it('kapasite aşılınca en eskiyi düşürür ve yalnız kaybedilen aralıkta eksikGecmis=true döner', () => {
    const h = new TerminalHalkasi(10);
    h.ekle(Buffer.from('aaaa')); // seq 1
    h.ekle(Buffer.from('bbbb')); // seq 2
    h.ekle(Buffer.from('cccc')); // seq 3 → 1 düşer
    expect(h.bayt).toBe(8);
    expect(h.sonrasi(0).eksikGecmis).toBe(true);
    expect(h.sonrasi(0).parcalar.map((p) => p.seq)).toEqual([2, 3]);
    expect(h.sonrasi(1).eksikGecmis).toBe(false); // 1'i almış abone için 2..3 eksiksiz
    h.ekle(Buffer.from('0123456789ABCDEF')); // seq 4 (>10 B)
    expect(h.bayt).toBe(10);
    const dilim = h.sonrasi(3);
    expect(dilim.eksikGecmis).toBe(true);
    expect(Buffer.from(dilim.parcalar[0]?.veri ?? []).toString('utf8')).toBe('6789ABCDEF');
    expect(h.sonrasi(4).eksikGecmis).toBe(false);
  });
});

describe('TerminalAkisi — birleştirme, geri basınç ve kayıt modu', () => {
  it('16 ms veya 32 KiB dolunca base64 terminal.veri çerçevesi üretir', () => {
    vi.useFakeTimers();
    const akis = new TerminalAkisi({ kayitModuAcik: () => false, modRev: () => 3 });
    const pty = new SahtePty();
    const b = new SahteBaglanti(1);
    akis.ekle(TERM_A, pty);
    expect(akis.abone(TERM_A, b)).toEqual({ ok: true, nesil: 1, eksikGecmis: false });
    pty.yay('\x1b[32mmerhaba ');
    pty.yay('dünya ⏺\x1b[0m');
    expect(b.veriCerceveleri()).toHaveLength(0);
    vi.advanceTimersByTime(BIRLESME_MS);
    expect(b.veriCerceveleri()).toHaveLength(1);
    const ilk = TerminalVeriCercevesiSemasi.parse(b.veriCerceveleri()[0]);
    expect(ilk.seq).toBe(1);
    expect(ilk.modRev).toBe(3);
    expect(Buffer.from(ilk.veri, 'base64').toString('utf8')).toBe('\x1b[32mmerhaba dünya ⏺\x1b[0m');
    pty.yay('x'.repeat(70 * 1024)); // 32 + 32 KiB anında, 6 KiB 16 ms sonra
    expect(b.veriCerceveleri()).toHaveLength(3);
    for (const c of b.veriCerceveleri()) expect(c.veri.length).toBeLessThanOrEqual(TERMINAL_VERI_BAYT);
    vi.advanceTimersByTime(BIRLESME_MS);
    expect(b.veriCerceveleri().map((c) => c.seq)).toEqual([1, 2, 3, 4]);
    const son = b.veriCerceveleri()[3];
    expect(son !== undefined ? Buffer.from(son.veri, 'base64').byteLength : -1).toBe(70 * 1024 - 2 * BIRLESME_BAYT);
    akis.hepsiniKaldir();
  });

  it('onaylanmamış bayt 256 KiB olunca pause, 64 KiB altına inince resume (histerezis)', () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const pty = new SahtePty();
    const b = new SahteBaglanti(1);
    akis.ekle(TERM_A, pty);
    akis.abone(TERM_A, b);
    for (let i = 0; i < 7; i += 1) pty.yay('a'.repeat(BIRLESME_BAYT));
    expect(pty.duraklatildi).toBe(false);
    pty.yay('a'.repeat(BIRLESME_BAYT)); // 256 KiB
    expect(akis.onaylanmamisBayt(TERM_A, 1)).toBe(DURAKLAT_BAYT);
    expect(pty.duraklatildi).toBe(true);
    expect(pty.duraklatSayisi).toBe(1);
    expect(akis.onay(TERM_A, 1, 5)).toBe(true); // 96 KiB kalır (>= 64 KiB)
    expect(pty.duraklatildi).toBe(true);
    akis.onay(TERM_A, 1, 7); // 32 KiB (< 64 KiB)
    expect(pty.duraklatildi).toBe(false);
    expect(pty.surdurSayisi).toBe(1);
    akis.hepsiniKaldir();
  });

  it('soket bekle dönünce o bağlantıdaki tüm pty duraklar, drain sonrası sıralı sürer', () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const ptyA = new SahtePty();
    const ptyB = new SahtePty();
    const b = new SahteBaglanti(1);
    akis.ekle(TERM_A, ptyA);
    akis.ekle(TERM_B, ptyB);
    akis.abone(TERM_A, b);
    akis.abone(TERM_B, b);
    b.sonuc = 'bekle';
    ptyA.yay('A'.repeat(2 * BIRLESME_BAYT));
    expect(ptyA.duraklatildi).toBe(true);
    expect(ptyB.duraklatildi).toBe(true);
    expect(b.drainDinleyiciSayisi).toBe(1);
    expect(b.veriCerceveleri()).toHaveLength(1);
    b.drainTetikle();
    expect(ptyA.duraklatildi).toBe(false);
    expect(ptyB.duraklatildi).toBe(false);
    expect(b.veriCerceveleri().map((c) => c.seq)).toEqual([1, 2]);
    akis.hepsiniKaldir();
  });

  it.each(['birak', 'kopar'] as const)('yavaş abone ayrılınca (%s) basınç sayacı temizlenir ve pty sürer', (yontem) => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const pty = new SahtePty();
    const yavas = new SahteBaglanti(1);
    const hizli = new SahteBaglanti(2);
    akis.ekle(TERM_A, pty);
    akis.abone(TERM_A, yavas);
    akis.abone(TERM_A, hizli);
    for (let i = 1; i <= 8; i += 1) { pty.yay('z'.repeat(BIRLESME_BAYT)); akis.onay(TERM_A, 2, i); }
    expect(pty.duraklatildi).toBe(true);
    if (yontem === 'birak') expect(akis.birak(yavas, TERM_A)).toBe(true);
    else yavas.kopar();
    expect(akis.aboneSayisi(TERM_A)).toBe(1);
    expect(akis.onaylanmamisBayt(TERM_A, 1)).toBe(0);
    expect(pty.duraklatildi).toBe(false);
    akis.hepsiniKaldir();
  });

  it('kayıt modunda çerçeve göndermez (halka ve pty yaşar); kapanınca sonSeq ile devam eder', () => {
    const mod = { acik: false, rev: 1 };
    const akis = new TerminalAkisi({ kayitModuAcik: () => mod.acik, modRev: () => mod.rev });
    const pty = new SahtePty();
    const b1 = new SahteBaglanti(1);
    akis.ekle(TERM_A, pty);
    akis.abone(TERM_A, b1);
    pty.yay('once');
    akis.bosalt(TERM_A);
    expect(b1.veriCerceveleri()).toHaveLength(1);
    mod.acik = true;
    mod.rev = 2;
    akis.kayitModuDegisti();
    pty.yay('gizli-1');
    akis.bosalt(TERM_A);
    pty.yay('gizli-2');
    akis.bosalt(TERM_A);
    akis.durumGonder(TERM_A, 'canli');
    akis.sahneGonder(TERM_A, { olay: 'SessionStart', sessionId: TERM_A }, 'is');
    expect(b1.cerceveler).toHaveLength(1);
    mod.acik = false;
    mod.rev = 3;
    const b2 = new SahteBaglanti(2);
    expect(akis.abone(TERM_A, b2, 1)).toEqual({ ok: true, nesil: 1, eksikGecmis: false });
    expect(b2.veriCerceveleri().map((c) => c.seq)).toEqual([2, 3]);
    expect(b2.veriCerceveleri().every((c) => c.modRev === 3)).toBe(true);
    expect(b2.metinBirlestir()).toBe('gizli-1gizli-2');
    pty.yay('son');
    akis.durumGonder(TERM_A, 'bitti', 0);
    akis.sahneGonder(TERM_A, { olay: 'PreToolUse', sessionId: TERM_A, kategori: 'dosya', hedef: 'gizli.txt' }, 'ozel');
    const durum = TerminalDurumCercevesiSemasi.parse(b2.cerceveler.find((c) => c.tur === 'terminal.durum'));
    expect(durum).toMatchObject({ termId: TERM_A, durum: 'bitti', cikisKodu: 0, modRev: 3 });
    expect(TerminalSahneCercevesiSemasi.parse(b2.cerceveler.find((c) => c.tur === 'terminal.sahne')).olay.hedef).toBeUndefined();
    expect(b2.metinBirlestir()).toBe('gizli-1gizli-2son');
    akis.hepsiniKaldir();
  });

  it('halka taşmasında eksikGecmis=true bildirir ve büyük yeniden bağlanmayı 256 KiB pencerede akıtır', () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false, halkaBayt: 512 * 1024 });
    const pty = new SahtePty();
    akis.ekle(TERM_A, pty);
    for (let i = 0; i < 20; i += 1) pty.yay('m'.repeat(BIRLESME_BAYT)); // 640 KiB → 1..4 düşer, 5..20 kalır
    const b = new SahteBaglanti(1);
    expect(akis.abone(TERM_A, b, 2)).toEqual({ ok: true, nesil: 1, eksikGecmis: true });
    expect(b.veriCerceveleri().map((c) => c.seq)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    expect(pty.duraklatildi).toBe(true);
    akis.onay(TERM_A, 1, 11);
    expect(b.veriCerceveleri().map((c) => c.seq)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    akis.onay(TERM_A, 1, 18);
    expect(b.veriCerceveleri().map((c) => c.seq)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(pty.duraklatildi).toBe(false);
    akis.hepsiniKaldir();
  });
});

describe('TerminalAkisi — doğrulayıcı kenar durumları', () => {
  it('kayıt modunda taşan halka sessiz boşluk açmaz: abone düşer, yeniden abone eksikGecmis alır', () => {
    const mod = { acik: false };
    const akis = new TerminalAkisi({ kayitModuAcik: () => mod.acik, halkaBayt: 128 * 1024 });
    const pty = new SahtePty();
    const b = new SahteBaglanti(1);
    akis.ekle(TERM_A, pty);
    akis.abone(TERM_A, b);
    pty.yay('a'); akis.bosalt(TERM_A);
    akis.onay(TERM_A, 1, 1);
    mod.acik = true;
    for (let i = 0; i < 6; i += 1) pty.yay('k'.repeat(BIRLESME_BAYT)); // seq 2..7; 'z' (8) ile 1..4 düşer
    expect(pty.duraklatildi).toBe(false);
    mod.acik = false;
    akis.kayitModuDegisti();
    pty.yay('z'); akis.bosalt(TERM_A);
    expect(veriSeqleri(b.cerceveler)).toEqual([1]);
    expect(akis.aboneSayisi(TERM_A)).toBe(0);
    expect(akis.abone(TERM_A, b, 1)).toEqual({ ok: true, nesil: 1, eksikGecmis: true });
    expect(veriSeqleri(b.cerceveler)).toEqual([1, 5, 6, 7, 8]);
    akis.hepsiniKaldir();
  });

  it('her PTY bağlandığında nesil artar ve sıra baştan başlar', () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const b = new SahteBaglanti(1);
    for (const nesil of [1, 2]) {
      const pty = new SahtePty();
      akis.ekle(TERM_A, pty);
      expect(akis.abone(TERM_A, b)).toMatchObject({ ok: true, nesil });
      pty.yay('x');
      akis.durumGonder(TERM_A, 'bitti', 2);
      expect(b.veriCerceveleri().at(-1)).toMatchObject({ nesil, seq: 1 });
      expect(b.cerceveler.at(-1)).toMatchObject({ nesil, durum: 'bitti', cikisKodu: 2 });
      akis.kaldir(TERM_A);
    }
  });
  it('host sonSeq\'inden ileri istek imleci sona çeker ve eksikGecmis bildirir', () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const pty = new SahtePty();
    const b = new SahteBaglanti(1);
    akis.ekle(TERM_A, pty);
    pty.yay('x'); akis.bosalt(TERM_A);
    expect(akis.abone(TERM_A, b, 999)).toEqual({ ok: true, nesil: 1, eksikGecmis: true });
    pty.yay('y'); akis.bosalt(TERM_A);
    expect(veriSeqleri(b.cerceveler)).toEqual([2]);
    akis.hepsiniKaldir();
  });

  it('drain dinlenemeyen bağlantıda bekle pty\'yi kalıcı duraklatmaz; kaldir duraklatılmış pty\'yi sürdürür', () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const pty = new SahtePty();
    const b = new SahteBaglanti(1);
    b.sonuc = 'bekle';
    const yalin: TerminalBaglantisi = { baglantiNo: 1, cerceveGonder: (c) => b.cerceveGonder(c),
      cerceveGonderBasincli: (c) => b.cerceveGonderBasincli(c), kapaninca: (fn) => b.kapaninca(fn) };
    akis.ekle(TERM_A, pty);
    akis.abone(TERM_A, yalin);
    pty.yay('q'); akis.bosalt(TERM_A);
    expect(pty.duraklatildi).toBe(false);
    pty.yay('w'.repeat(DURAKLAT_BAYT)); akis.bosalt(TERM_A);
    expect(pty.duraklatildi).toBe(true);
    akis.kaldir(TERM_A);
    expect(pty.duraklatildi).toBe(false);
    akis.hepsiniKaldir();
  });
});

describe('IpcSunucusu entegrasyon — geri basınç ve RPC yalıtımı', () => {
  it('yavaş akış bağlantısı diğer RPC bağlantısını tıkamaz; sonSeq ile sıralı yeniden bağlanır', async () => {
    const dizin = await mkdtemp(join(tmpdir(), 'ta-'));
    const soketYolu = join(dizin, 's', 'host.sock');
    const sunucu = new IpcSunucusu({ soketYolu, token: TOKEN, hostVersion: '1' });
    const akis = new TerminalAkisi({
      kayitModuAcik: () => sunucu.kayitModu.acik,
      modRev: () => sunucu.kayitModu.rev,
      duraklatBayt: 16 * 1024 * 1024, // soket drain testinde ACK penceresi araya girmesin
    });
    const pty = new SahtePty();
    akis.ekle(TERM_A, pty);
    let cerceveOlaySonuc: boolean | null = null;
    terminalRpcKaydet(sunucu, {
      abone: (termId, baglam, sonSeq) => {
        cerceveOlaySonuc = baglam.cerceveGonder({ tur: 'olay' });
        return akis.abone(termId, baglam, sonSeq);
      },
      onay: (termId, baglantiNo, seq) => ({ ok: akis.onay(termId, baglantiNo, seq) }),
      liste: () => ({ oturumlar: [] }),
      secim: vi.fn(), baslat: vi.fn(), disGecmis: vi.fn(), surdur: vi.fn(),
      yaz: vi.fn(), boyut: vi.fn(), ekle: vi.fn(), kapat: vi.fn(),
    });
    await sunucu.dinle();
    const akisIstemci = await Istemci.ac(soketYolu);
    const rpcIstemci = await Istemci.ac(soketYolu);
    try {
      for (const c of [akisIstemci, rpcIstemci]) {
        c.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
        await c.bekle(1);
      }
      pty.yay('baslangic');
      akis.bosalt(TERM_A);
      akisIstemci.gonder({ v: PROTOKOL_SURUMU, id: 'ab1', method: 'terminal.abone', params: { termId: TERM_A } });
      await akisIstemci.bekle(3); // el sıkışma + abone yanıtı + seq 1
      expect(cerceveOlaySonuc).toBe(false);
      expect(akisIstemci.satirlar[1]).toMatchObject({ id: 'ab1', ok: true, result: { ok: true, nesil: 1, eksikGecmis: false } });
      expect(akisIstemci.satirlar[2]).toMatchObject({ tur: 'terminal.veri', termId: TERM_A, nesil: 1, seq: 1 });
      akisIstemci.soket.pause();
      let uretilen = 0;
      while (!pty.duraklatildi && uretilen < 300) { pty.yay('K'.repeat(BIRLESME_BAYT)); uretilen += 1; }
      expect(pty.duraklatildi).toBe(true);
      rpcIstemci.gonder({ v: PROTOKOL_SURUMU, id: 'l1', method: 'terminal.liste', params: {} });
      expect(await rpcIstemci.bul(idIle('l1'))).toMatchObject({ id: 'l1', ok: true, result: { oturumlar: [] } });
      akisIstemci.soket.resume();
      const beklenenSonSeq = 1 + uretilen;
      await akisIstemci.bul((s) => typeof s === 'object' && s !== null && (s as { seq?: number }).seq === beklenenSonSeq);
      expect(pty.duraklatildi).toBe(false);
      expect(veriSeqleri(akisIstemci.satirlar)).toEqual(Array.from({ length: beklenenSonSeq }, (_, i) => i + 1));

      const yeni = await Istemci.ac(soketYolu);
      try {
        yeni.gonder({ protocolVersion: PROTOKOL_SURUMU, token: TOKEN, rol: 'ui' });
        await yeni.bekle(1);
        yeni.gonder({
          v: PROTOKOL_SURUMU, id: 'ab2', method: 'terminal.abone',
          params: { termId: TERM_A, sonSeq: beklenenSonSeq - 2 },
        });
        await yeni.bekle(4);
        expect(veriSeqleri(yeni.satirlar)).toEqual([beklenenSonSeq - 1, beklenenSonSeq]);
      } finally {
        yeni.soket.destroy();
      }
      const birak = (c: Istemci, id: string) => {
        c.gonder({ v: PROTOKOL_SURUMU, id, method: 'terminal.birak', params: { termId: TERM_A } });
        return c.bul(idIle(id));
      };
      sunucu.kayitModu.ayarla(true);
      expect(await birak(rpcIstemci, 'b1')).toMatchObject({ ok: true, result: { ok: false } });
      expect(await birak(akisIstemci, 'b2')).toMatchObject({ ok: true, result: { ok: true } });
    } finally {
      akis.hepsiniKaldir();
      akisIstemci.soket.destroy();
      rpcIstemci.soket.destroy();
      await sunucu.kapat();
      await rm(dizin, { recursive: true, force: true });
    }
  });
});
