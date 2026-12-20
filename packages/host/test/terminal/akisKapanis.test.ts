// Terminal akışı kapanış, kapanış hafızası, nesil tabanı ve kayıt modu tamponu testleri.
import { TerminalCercevesiSemasi, type TerminalCercevesi } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BIRLESME_BAYT, TerminalAkisi, type PtyAkis, type TerminalBaglantisi } from '../../src/terminal/akis.js';
import { KapanisHafizasi } from '../../src/terminal/kapanisHafizasi.js';

const termId = '11111111-1111-4111-8111-111111111111';

class SahtePty implements PtyAkis {
  #dinleyici: ((veri: string | Uint8Array) => void) | undefined;
  onData(dinleyici: (veri: string | Uint8Array) => void): () => void {
    this.#dinleyici = dinleyici;
    return () => { this.#dinleyici = undefined; };
  }
  pause = vi.fn();
  resume = vi.fn();
  yay(veri: string | Uint8Array): void { this.#dinleyici?.(veri); }
}

class SahteBaglanti implements TerminalBaglantisi {
  readonly cerceveler: TerminalCercevesi[] = [];
  constructor(readonly baglantiNo: number) {}
  kapaninca = vi.fn();
  cerceveGonder = vi.fn((cerceve: { readonly tur: string }): boolean => {
    this.cerceveler.push(TerminalCercevesiSemasi.parse(cerceve));
    return true;
  });
  seqler(): number[] {
    return this.cerceveler.filter((cerceve) => cerceve.tur === 'terminal.veri').map((cerceve) => cerceve.seq);
  }
  metin(): string {
    return Buffer.concat(this.cerceveler.filter((cerceve) => cerceve.tur === 'terminal.veri')
      .map((cerceve) => Buffer.from(cerceve.veri, 'base64'))).toString('utf8');
  }
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('TerminalAkisi kapanışı', () => {
  it('onaysız veri kalınca süre sonunda durumu gönderir ve kapanış özetini döner', async () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false, modRev: () => 7 });
    const pty = new SahtePty();
    const abone = new SahteBaglanti(1);
    abone.cerceveGonder.mockImplementation((cerceve) => {
      expect(akis.varMi(termId)).toBe(true);
      abone.cerceveler.push(TerminalCercevesiSemasi.parse(cerceve));
      return true;
    });
    akis.ekle(termId, pty);
    akis.abone(termId, abone);
    for (let sira = 0; sira < 10; sira += 1) pty.yay(Buffer.alloc(BIRLESME_BAYT));

    const kapanis = akis.kapanisaGec(termId, 'bitti', 3, 200);
    vi.advanceTimersByTime(199);
    expect(akis.varMi(termId)).toBe(true);
    expect(abone.seqler()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(abone.cerceveler.every((cerceve) => cerceve.tur === 'terminal.veri')).toBe(true);
    vi.advanceTimersByTime(1);
    await kapanis;

    expect(abone.cerceveler.slice(8)).toEqual([
      { tur: 'terminal.durum', termId, nesil: 1, durum: 'bitti', cikisKodu: 3, modRev: 7 },
    ]);
    expect(akis.varMi(termId)).toBe(false);
    expect(akis.onay(termId, 1, 8)).toBe(false);
    expect(akis.abone(termId, new SahteBaglanti(2))).toEqual({
      ok: false, nesil: 1, eksikGecmis: false, kapanis: { durum: 'bitti', cikisKodu: 3 },
    });
  });

  it('süre sonunda hazır olmayan ve soketi dolu abonelere düz yazımla durum gönderir', async () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const pty = new SahtePty();
    const dolu = new SahteBaglanti(1);
    const hazirDegil = new SahteBaglanti(2);
    const hazir = new SahteBaglanti(3);
    const basincliGonder = vi.fn(() => 'bekle' as const);
    akis.ekle(termId, pty);
    akis.izle(dolu);
    akis.izle(hazirDegil);
    akis.abone(termId, { ...dolu, cerceveGonderBasincli: basincliGonder, bosalinca: () => () => undefined });
    const yanittanSonra = vi.fn<(fn: () => void) => void>();
    akis.abone(termId, { ...hazirDegil, yanittanSonra });
    akis.abone(termId, hazir);
    pty.yay('son veri');
    const kapanis = akis.kapanisaGec(termId, 'kesildi', undefined, 200);
    expect(basincliGonder).toHaveBeenCalledTimes(1);
    expect(dolu.cerceveler).toEqual([]);
    expect(hazirDegil.cerceveler).toEqual([]);
    expect(hazir.cerceveler.map((cerceve) => cerceve.tur)).toEqual(['terminal.veri', 'terminal.durum']);

    vi.advanceTimersByTime(200);
    await kapanis;
    yanittanSonra.mock.calls[0]?.[0]();
    const durum = { tur: 'terminal.durum', termId, nesil: 1, durum: 'kesildi' };
    expect(dolu.cerceveler).toEqual([durum]);
    expect(hazirDegil.cerceveler).toEqual([durum]);
    expect(hazir.cerceveler.filter((cerceve) => cerceve.tur === 'terminal.durum')).toEqual([durum]);
    expect(basincliGonder).toHaveBeenCalledTimes(1);
  });

  it('Sürdür bekleyen kapanışı çözer, eski zamanlayıcıyı ve kapanış özetini siler', async () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const pty = new SahtePty();
    const abone = new SahteBaglanti(1);
    akis.ekle(termId, pty);
    akis.abone(termId, abone);
    pty.yay('eski veri');
    const kapanis = akis.kapanisaGec(termId, 'bitti', 3, 200);
    expect(akis.varMi(termId)).toBe(true);

    akis.kaldir(termId);
    akis.ekle(termId, new SahtePty());
    await kapanis;
    vi.advanceTimersByTime(200);
    expect(akis.abone(termId, abone)).toEqual({ ok: true, nesil: 2, eksikGecmis: false });
    akis.kaldir(termId);
    expect(akis.abone(termId, abone)).toEqual({ ok: false, nesil: 2, eksikGecmis: false });
  });

  it.each([true, false])('kayıt modu kapanış penceresi içinde kapanırsa (%s) aboneliği uzlaştırır', async (icinde) => {
    let kayitModu = true;
    const akis = new TerminalAkisi({ kayitModuAcik: () => kayitModu });
    const pty = new SahtePty();
    const abone = new SahteBaglanti(1);
    akis.ekle(termId, pty);
    akis.abone(termId, abone);
    pty.yay('kapanış çıktısı');
    const kapanis = akis.kapanisaGec(termId, 'bitti', 4, 200);
    vi.advanceTimersByTime(icinde ? 199 : 200);
    expect(abone.cerceveler).toEqual([]);

    kayitModu = false;
    akis.kayitModuDegisti();
    const sonuc = akis.abone(termId, abone);
    if (icinde) {
      expect(sonuc).toEqual({ ok: true, nesil: 1, eksikGecmis: false });
      expect(abone.cerceveler.map((cerceve) => cerceve.tur)).toEqual(['terminal.veri', 'terminal.durum']);
      expect(abone.metin()).toBe('kapanış çıktısı');
      expect(abone.cerceveler.at(-1)).toMatchObject({ durum: 'bitti', cikisKodu: 4 });
      expect(akis.onay(termId, 1, 1)).toBe(true);
    } else {
      expect(sonuc).toEqual({ ok: false, nesil: 1, eksikGecmis: false, kapanis: { durum: 'bitti', cikisKodu: 4 } });
      expect(abone.cerceveler).toEqual([]);
    }
    await kapanis;
  });

  it.each([['guvenReddi', 1], ['bitti', 0]] as const)('abonesiz %s çıkışını hemen bitirir ve özeti süreli tutar', async (durum, cikisKodu) => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => true });
    const abone = new SahteBaglanti(1);
    akis.ekle(termId, new SahtePty());
    const kapanis = akis.kapanisaGec(termId, durum, cikisKodu);
    expect(akis.varMi(termId)).toBe(false);
    await kapanis;
    expect(akis.abone(termId, abone)).toEqual({
      ok: false, nesil: 1, eksikGecmis: false, kapanis: { durum, cikisKodu },
    });
    vi.advanceTimersByTime(10 * 60_000);
    expect(akis.abone(termId, abone)).toEqual({ ok: false, nesil: 1, eksikGecmis: false });
  });
});

describe('TerminalAkisi nesli ve kayıt tamponu', () => {
  it('host nesil tabanı ilerleyince aynı termId daha büyük nesil alır', () => {
    const abone = new SahteBaglanti(1);
    const nesiller = [undefined, 1000, 2000].map((nesilTabani) => {
      const akis = new TerminalAkisi({
        kayitModuAcik: () => false, ...(nesilTabani === undefined ? {} : { nesilTabani }),
      });
      akis.ekle(termId, new SahtePty());
      const { nesil } = akis.abone(termId, abone);
      akis.hepsiniKaldir();
      return nesil;
    });
    expect(nesiller).toEqual([1, 1001, 2001]);
  });

  it.each([-1, 0.5, Infinity, NaN])('geçersiz nesil tabanını (%s) reddeder', (nesilTabani) => {
    expect(() => new TerminalAkisi({ kayitModuAcik: () => false, nesilTabani })).toThrow(RangeError);
  });

  it('kayıt modundaki izin istemini çerçevelemez ve sonSeq verilmezse baştan oynatır', () => {
    let kayitModu = false;
    const akis = new TerminalAkisi({ kayitModuAcik: () => kayitModu });
    const pty = new SahtePty();
    const abone = new SahteBaglanti(1);
    akis.ekle(termId, pty);
    akis.abone(termId, abone);
    pty.yay('ilk çıktı');
    akis.bosalt(termId);
    kayitModu = true;
    akis.kayitModuDegisti();
    const istem = 'İzin verilsin mi? (y/n)';
    pty.yay(istem);
    akis.bosalt(termId);
    expect(abone.seqler()).toEqual([1]);

    kayitModu = false;
    akis.kayitModuDegisti();
    abone.cerceveler.length = 0;
    expect(akis.abone(termId, abone)).toEqual({ ok: true, nesil: 1, eksikGecmis: false });
    expect(abone.seqler()).toEqual([1, 2]);
    expect(abone.metin()).toBe('ilk çıktı' + istem);
    expect(abone.cerceveler.at(-1)).toMatchObject({ seq: 2, veri: Buffer.from(istem).toString('base64') });
    akis.hepsiniKaldir();
  });
});

describe('KapanisHafizasi', () => {
  it('süresi dolan kaydı atar, sınır aşımında en eski kaydı düşürür', () => {
    let simdi = 100;
    const hafiza = new KapanisHafizasi({ saat: () => simdi, sureMs: 20, sinir: 2 });
    hafiza.kaydet('ilk', { durum: 'bitti', nesil: 1 });
    hafiza.kaydet('ikinci', { durum: 'kesildi', nesil: 2 });
    simdi += 1;
    hafiza.kaydet('son', { durum: 'guvenReddi', cikisKodu: 1, nesil: 3 });
    expect(hafiza.al('ilk')).toBeUndefined();
    simdi = 120;
    expect(hafiza.al('ikinci')).toBeUndefined();
    expect(hafiza.al('son')).toEqual({ durum: 'guvenReddi', cikisKodu: 1, nesil: 3 });
    hafiza.temizle();
    expect(hafiza.al('son')).toBeUndefined();
  });
});
