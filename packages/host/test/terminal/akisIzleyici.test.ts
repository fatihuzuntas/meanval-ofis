// terminal.izle: izleyici bağlantılara sahne/durum yayını ve RPC kaydı testleri.
import { TerminalCercevesiSemasi, type Metod, type TerminalCercevesi } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { IpcHatasi, type CerceveBasincSonucu, type Isleyici, type IstekBaglami, type MetotSecenekleri } from '../../src/ipc/tipler.js';
import { BIRLESME_BAYT, TerminalAkisi, type PtyAkis, type TerminalBaglantisi } from '../../src/terminal/akis.js';
import { terminalRpcKaydet } from '../../src/terminal/rpc.js';

const termId = '11111111-1111-4111-8111-111111111111';
const olay = { olay: 'PermissionRequest', sessionId: termId, kategori: 'dosya', hedef: 'ornek.txt' } as const;

class SahtePty implements PtyAkis {
  #dinleyici: ((veri: string | Uint8Array) => void) | undefined;
  onData(dinleyici: (veri: string | Uint8Array) => void): () => void {
    this.#dinleyici = dinleyici;
    return () => { this.#dinleyici = undefined; };
  }
  pause = vi.fn();
  resume = vi.fn();
  yay(veri: string): void { this.#dinleyici?.(veri); }
}

class SahteBaglanti implements TerminalBaglantisi {
  readonly cerceveler: TerminalCercevesi[] = [];
  sonuc: CerceveBasincSonucu = 'gonderildi';
  #kapanis: (() => void)[] = [];
  #drain: (() => void) | undefined;
  constructor(readonly baglantiNo: number) {}
  kapaninca = vi.fn((fn: () => void): void => { this.#kapanis.push(fn); });
  cerceveGonder = vi.fn((cerceve: { readonly tur: string }): boolean => {
    if (this.sonuc === 'yazilamaz') return false;
    this.cerceveler.push(TerminalCercevesiSemasi.parse(cerceve));
    return true;
  });
  cerceveGonderBasincli = vi.fn((cerceve: { readonly tur: string }): CerceveBasincSonucu => {
    if (this.sonuc !== 'yazilamaz') this.cerceveler.push(TerminalCercevesiSemasi.parse(cerceve));
    return this.sonuc;
  });
  bosalinca = (fn: () => void): (() => void) => {
    this.#drain = fn;
    return () => { this.#drain = undefined; };
  };
  bosalt(): void {
    const fn = this.#drain;
    this.#drain = undefined;
    this.sonuc = 'gonderildi';
    fn?.();
  }
  kopar(): void { for (const fn of this.#kapanis.splice(0)) fn(); }
}

describe('TerminalAkisi izleyicileri', () => {
  it('PTY aboneliği olmayan izleyici sahneyi alır ve her bağlantıya tek kopya gider', () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false, modRev: () => 5 });
    const pty = new SahtePty();
    const izleyici = new SahteBaglanti(1);
    const abone = new SahteBaglanti(2);
    akis.ekle(termId, pty);
    expect(akis.izle(izleyici)).toEqual({ ok: true });
    akis.izle(new SahteBaglanti(1));
    akis.izle(abone);
    akis.abone(termId, abone);

    pty.yay('PTY verisi');
    akis.bosalt(termId);
    akis.sahneGonder(termId, olay, 'ozel');
    const sahne = {
      tur: 'terminal.sahne', termId, modRev: 5,
      olay: { olay: 'PermissionRequest', sessionId: termId, kategori: 'dosya' },
    };
    expect(izleyici.cerceveler).toEqual([sahne]);
    expect(izleyici.kapaninca).toHaveBeenCalledTimes(1);
    expect(izleyici.cerceveGonderBasincli).not.toHaveBeenCalled();
    expect(abone.cerceveler.map((cerceve) => cerceve.tur)).toEqual(['terminal.veri', 'terminal.sahne']);
    expect(abone.cerceveler.at(-1)).toEqual(sahne);
    expect(abone.cerceveGonder).not.toHaveBeenCalled();

    expect(akis.birak(abone, termId)).toBe(true);
    akis.sahneGonder(termId, olay, 'ozel');
    expect(abone.cerceveGonder).toHaveBeenCalledExactlyOnceWith(sahne);
    akis.hepsiniKaldir();
  });

  it('kapanış durumunu izleyiciye hemen, aboneye son veriden sonra bir kez yazar', async () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const pty = new SahtePty();
    const izleyici = new SahteBaglanti(1);
    const abone = new SahteBaglanti(2);
    akis.ekle(termId, pty);
    akis.izle(izleyici);
    akis.izle(abone);
    akis.abone(termId, abone);
    abone.sonuc = 'bekle';
    pty.yay('x'.repeat(BIRLESME_BAYT) + 'son');

    const kapanis = akis.kapanisaGec(termId, 'bitti', 3);
    const durum = { tur: 'terminal.durum', termId, nesil: 1, durum: 'bitti', cikisKodu: 3 };
    expect(izleyici.cerceveler).toEqual([durum]);
    expect(abone.cerceveler).toEqual([expect.objectContaining({ tur: 'terminal.veri', seq: 1 })]);
    abone.bosalt();
    expect(abone.cerceveler).toEqual([
      expect.objectContaining({ tur: 'terminal.veri', seq: 1 }),
      expect.objectContaining({ tur: 'terminal.veri', seq: 2 }),
      durum,
    ]);
    expect(akis.onay(termId, 2, 2)).toBe(true);
    await kapanis;
    expect(izleyici.cerceveler).toEqual([durum]);
  });

  it('durumGonder izleyiciyi bekletmez ve abonenin veri sırasını korur', () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const pty = new SahtePty();
    const izleyici = new SahteBaglanti(1);
    const abone = new SahteBaglanti(2);
    akis.ekle(termId, pty);
    akis.izle(izleyici);
    akis.izle(abone);
    akis.abone(termId, abone);
    abone.sonuc = 'bekle';
    pty.yay('x'.repeat(BIRLESME_BAYT) + 'önceki veri');

    akis.durumGonder(termId, 'canli');
    const durum = { tur: 'terminal.durum', termId, nesil: 1, durum: 'canli' };
    expect(izleyici.cerceveler).toEqual([durum]);
    expect(abone.cerceveler).toHaveLength(1);
    pty.yay('sonraki veri');
    akis.bosalt(termId);
    abone.bosalt();
    expect(abone.cerceveler).toEqual([
      expect.objectContaining({ tur: 'terminal.veri', seq: 1 }),
      expect.objectContaining({ tur: 'terminal.veri', seq: 2 }),
      durum,
      expect.objectContaining({ tur: 'terminal.veri', seq: 3 }),
    ]);
    akis.hepsiniKaldir();
  });

  it('kayıt modunda izleyiciye ve aboneye sahne ya da durum yayınlamaz', async () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => true });
    const izleyici = new SahteBaglanti(1);
    const abone = new SahteBaglanti(2);
    akis.ekle(termId, new SahtePty());
    akis.izle(izleyici);
    akis.izle(abone);
    akis.abone(termId, abone);

    akis.sahneGonder(termId, olay, 'is');
    akis.durumGonder(termId, 'canli');
    const kapanis = akis.kapanisaGec(termId, 'bitti', 0);
    expect(izleyici.cerceveler).toEqual([]);
    expect(abone.cerceveler).toEqual([]);
    akis.birak(abone, termId);
    await kapanis;
  });

  it('kapanan ve yazılamayan izleyicileri düşürür, toplu kaldırmada tüm belleği temizler', async () => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const kopan = new SahteBaglanti(1);
    const yazilamayan = new SahteBaglanti(2);
    const acik = new SahteBaglanti(3);
    akis.ekle(termId, new SahtePty());
    for (const baglanti of [kopan, yazilamayan, acik]) akis.izle(baglanti);
    kopan.kopar();
    yazilamayan.sonuc = 'yazilamaz';
    akis.sahneGonder(termId, olay, 'is');
    akis.sahneGonder(termId, olay, 'is');
    expect(kopan.cerceveGonder).not.toHaveBeenCalled();
    expect(yazilamayan.cerceveGonder).toHaveBeenCalledTimes(1);
    expect(acik.cerceveler).toHaveLength(2);

    await akis.kapanisaGec(termId, 'bitti');
    expect(acik.cerceveler).toHaveLength(3);
    expect(akis.abone(termId, acik).kapanis).toEqual({ durum: 'bitti' });
    akis.hepsiniKaldir();
    expect(akis.abone(termId, acik)).toEqual({ ok: false, nesil: 0, eksikGecmis: false });
    akis.ekle(termId, new SahtePty());
    akis.sahneGonder(termId, olay, 'is');
    expect(acik.cerceveler).toHaveLength(3);
    akis.hepsiniKaldir();
  });
});

describe('terminal.izle RPC', () => {
  it.each([true, false])('yalnız ui rolüne açılır ve akış varsa (%s) bağlantıyı izlemeye alır', (akisVar) => {
    const akis = new TerminalAkisi({ kayitModuAcik: () => false });
    const metotlar = new Map<Metod, { isleyici: Isleyici; secenekler: MetotSecenekleri }>();
    const sunucu = {
      metotKaydet(ad: Metod, isleyici: Isleyici, secenekler: MetotSecenekleri = {}): void {
        metotlar.set(ad, { isleyici, secenekler });
      },
    };
    terminalRpcKaydet(sunucu, {
      secim: vi.fn(), baslat: vi.fn(), liste: vi.fn(), disGecmis: vi.fn(), surdur: vi.fn(),
      abone: vi.fn(), onay: vi.fn(), yaz: vi.fn(), boyut: vi.fn(), ekle: vi.fn(), kapat: vi.fn(),
    }, akisVar ? akis : undefined);
    const izleyici = new SahteBaglanti(1);
    const baglam: IstekBaglami = {
      ...izleyici, rol: 'ui', runId: null, olayGonder: () => 'gonderildi', yanittanSonra: vi.fn(),
    };
    const kayit = metotlar.get('terminal.izle');
    expect(kayit?.secenekler.roller).toEqual(['ui']);
    expect(kayit?.isleyici({}, baglam)).toEqual({ ok: akisVar });
    expect(() => kayit?.isleyici({ termId }, baglam)).toThrow(IpcHatasi);
    akis.ekle(termId, new SahtePty());
    akis.sahneGonder(termId, olay, 'is');
    expect(izleyici.cerceveler).toHaveLength(akisVar ? 1 : 0);
    akis.hepsiniKaldir();
  });
});
