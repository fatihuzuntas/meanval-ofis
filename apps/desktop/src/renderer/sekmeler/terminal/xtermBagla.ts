// xterm kurulumu ve terminal akış bağlantısı.
import {
  TERMINAL_VERI_BAYT, TerminalAboneSonucuSemasi, TerminalBirakSonucuSemasi, TerminalOkSonucuSemasi, type TerminalCercevesi,
} from '@ofis/contracts';
import { hataMetni, type RpcIstemcisi } from '../../durum/istemci.js';
import { ekDogrula, ekYukle } from '../composer/ekYukle.js';
import { boyutSars, YenidenCizici } from './yenidenCizim.js';

export { girisOlaylariniBagla } from './girisOlaylari.js';

export const GIRDI_BIRLESME_MS = 16;
export const BOYUT_BEKLEME_MS = 80;
const YENI_SATIR = '\x1b\r';

export interface XtermYuzeyi {
  yaz(bayt: Uint8Array, bitti: () => void): void;
  sifirla(): void;
  odakla(): void;
  yapistir(metin: string): void;
  girdiDinle(cb: (veri: string) => void): () => void;
  sigdir(): { cols: number; rows: number } | null;
  /** Panel ekranda mı: WebGL çizici yalnız görünürken tutulur (sahte yüzeylerde yok). */
  gorunurluk?(gorunur: boolean): void;
  birak(): void;
}

export type TerminalPanelDurumu = 'canli' | 'bitti' | 'kesildi' | 'guvenReddi';

export interface BaglantiSecenegi {
  termId: string;
  yuzey: XtermYuzeyi;
  istemci: RpcIstemcisi;
  durumDegisti: (durum: TerminalPanelDurumu, cikisKodu?: number) => void;
  eksikDegisti: (eksik: boolean) => void;
  bildir: (mesaj: string | null) => void;
}

function base64Coz(b64: string): Uint8Array {
  const ham = atob(b64);
  const bayt = new Uint8Array(ham.length);
  for (let i = 0; i < ham.length; i++) bayt[i] = ham.charCodeAt(i);
  return bayt;
}

function kodNoktasiBayt(k: number): number {
  return k < 0x80 ? 1 : k < 0x800 ? 2 : k < 0x10000 ? 3 : 4;
}

/** Metni UTF-8 bayt sınırını aşmayan parçalara böler; kod noktası ortadan bölünmez. */
export function utf8Parcala(metin: string, sinir = TERMINAL_VERI_BAYT): string[] {
  const parcalar: string[] = [];
  let parca = '';
  let bayt = 0;
  for (const h of metin) {
    const b = kodNoktasiBayt(h.codePointAt(0) ?? 0);
    if (bayt + b > sinir) {
      parcalar.push(parca);
      parca = '';
      bayt = 0;
    }
    parca += h;
    bayt += b;
  }
  if (parca !== '') parcalar.push(parca);
  return parcalar;
}

function utf8Bayt(metin: string): number {
  let b = 0;
  for (const h of metin) b += kodNoktasiBayt(h.codePointAt(0) ?? 0);
  return b;
}

/** Kabuk için tek tırnaklı yol; güvenli karakterlerde olduğu gibi. */
export function kabukTirnak(yol: string): string {
  return /^[A-Za-z0-9_./@%+=:,-]+$/.test(yol) ? yol : `'${yol.replace(/'/g, `'\\''`)}'`;
}

export class TerminalBaglantisi {
  readonly #o: BaglantiSecenegi;
  #son: number | null = null;
  #onaylanan = 0;
  #nesil: number | null = null;
  #akim = 0;
  #aboneNo = 0;
  #tamAkisBekliyor = false;
  #gizli = true;
  #kapandi = false;
  #tampon = '';
  #girdiZamani: ReturnType<typeof setTimeout> | null = null;
  #gonderim: Promise<void> = Promise.resolve();
  #boyutZamani: ReturnType<typeof setTimeout> | null = null;
  #sonBoyut = '';
  #ekKuyrugu: Promise<void> = Promise.resolve();
  #yenidenZamani: ReturnType<typeof setTimeout> | null = null;
  #yenidenBekleme = 1000;
  #gorunur = true;
  #yenidenGerekli = false;
  #kayipKontrolu = false;
  /** Belge uzun süre gizli: abonelik bırakıldı, çerçeve ve ACK yok; görününce son seq ile yeniden abone. */
  #askida = false;
  // Tam akış oynatıldıktan sonra zorla yeniden çizim (boyut sarsma); gizli panelde görünene kadar bekler.
  readonly #cizim = new YenidenCizici({
    gecerli: () => !this.#kapandi && !this.#gizli, gorunur: () => this.#gorunur, boyutAl: () => this.#o.yuzey.sigdir(),
    ciz: (cols, rows) => {
      this.#sonBoyut = `${cols}x${rows}`;
      void boyutSars(this.#o.istemci, this.#o.termId, cols, rows).then((yok) => { if (yok) this.#kayipTerminal(); });
    },
  });

  constructor(o: BaglantiSecenegi) {
    this.#o = o;
  }

  get termId(): string {
    return this.#o.termId;
  }

  cerceve(c: TerminalCercevesi): void {
    if (this.#kapandi || this.#gizli || this.#askida || c.termId !== this.#o.termId || c.tur === 'terminal.sahne') return;
    if (this.#nesil !== null && c.nesil < this.#nesil) return;
    const degisti = this.#nesliIsle(c.nesil);
    if (degisti && !this.#tamAkisBekliyor) void this.abone(true);
    if (c.tur === 'terminal.durum') {
      if (c.durum !== 'canli') this.#cizim.iptal();
      this.#o.durumDegisti(c.durum, c.cikisKodu);
      return;
    }
    const son = this.#son;
    if (son !== null && c.seq <= son) {
      if (c.seq <= this.#onaylanan) this.#onayla(c.seq);
      return;
    }
    if (son !== null && c.seq !== son + 1) this.#o.eksikDegisti(true);
    this.#son = c.seq;
    const { seq } = c;
    const akim = this.#akim;
    let bayt: Uint8Array;
    try {
      bayt = base64Coz(c.veri);
    } catch {
      return;
    }
    // Onay yalnız xterm baytı işledikten sonra: host geri basıncı buna bağlı.
    this.#o.yuzey.yaz(bayt, () => {
      if (!this.#kapandi && akim === this.#akim) {
        this.#onaylanan = seq;
        if (!this.#askida) this.#onayla(seq);
      }
    });
  }

  #onayla(seq: number): void {
    const akim = this.#akim;
    void this.#o.istemci.cagir('terminal.onay', { termId: this.#o.termId, seq }, TerminalOkSonucuSemasi)
      .then((s) => { if (akim === this.#akim && s !== null && s.ok && !s.veri.ok) this.#kayipTerminal(); });
  }

  async abone(tumAkis = false): Promise<void> {
    if (this.#kapandi || this.#gizli || this.#askida) return;
    this.#yenidenIptal();
    const no = ++this.#aboneNo;
    const sonSeq = tumAkis ? null : this.#son;
    if (sonSeq === null) this.#cizim.iptal();
    this.#tamAkisBekliyor = sonSeq === null;
    const params = sonSeq === null ? { termId: this.#o.termId } : { termId: this.#o.termId, sonSeq };
    const s = await this.#o.istemci.cagir('terminal.abone', params, TerminalAboneSonucuSemasi);
    if (no !== this.#aboneNo || this.#kapandi || this.#gizli || this.#askida) return;
    this.#tamAkisBekliyor = false;
    if (s === null) return;
    if (!s.ok) {
      if (s.kod === 'terminal_yok') {
        this.#yenidenGerekli = false;
        this.#o.durumDegisti('kesildi');
      }
      // Uçuştaki abone soket koptuğunda baglanti_koptu alır; main onu yeniden abone listesine almaz.
      else if (s.kod === 'baglanti_yok' || s.kod === 'zaman_asimi' || s.kod === 'baglanti_koptu') {
        this.#o.bildir('Terminal bağlantısı kuruluyor…');
        this.#yenidenGerekli = true;
        this.#yenidenPlanla();
      } else this.#o.bildir(hataMetni(s));
      return;
    }
    this.#yenidenGerekli = false;
    this.#yenidenBekleme = 1000;
    this.#o.bildir(null);
    if (this.#nesil !== null && s.veri.nesil < this.#nesil) return;
    if (!s.veri.ok) {
      // Akış yok: host son kapanışı bildirdiyse o, yoksa kesildi.
      this.#nesil ??= s.veri.nesil;
      this.#o.durumDegisti(s.veri.kapanis?.durum ?? 'kesildi', s.veri.kapanis?.cikisKodu);
      return;
    }
    if (this.#nesliIsle(s.veri.nesil) && sonSeq !== null) {
      void this.abone(true);
      return;
    }
    if (s.veri.eksikGecmis) this.#o.eksikDegisti(true);
    if (sonSeq === null) this.#cizim.planla();
  }

  #yenidenIptal(): void {
    if (this.#yenidenZamani !== null) clearTimeout(this.#yenidenZamani);
    this.#yenidenZamani = null;
  }

  #yenidenPlanla(): void {
    if (this.#yenidenZamani !== null || this.#gizli || this.#kapandi || this.#askida || !this.#gorunur) return;
    const bekleme = this.#yenidenBekleme;
    this.#yenidenBekleme = Math.min(bekleme * 2, 30_000);
    this.#yenidenZamani = setTimeout(() => { this.#yenidenZamani = null; void this.abone(); }, bekleme);
  }

  gorunurluk(gorunur: boolean): void {
    this.#gorunur = gorunur;
    if (!gorunur) this.#yenidenIptal();
    else {
      this.#cizim.firsat();
      if (this.#yenidenGerekli) this.#yenidenPlanla();
    }
  }

  /**
   * Belge 5 sn gizli kalınca (`belgeAskisi.ts`) abonelik bırakılır: host bu panelin ACK'ini beklemez, PTY durmaz.
   * Görününce son işlenen seq ile yeniden abone olunur; halka taştıysa `eksikGecmis` uyarısı görünür.
   */
  askiya(askida: boolean): void {
    if (this.#kapandi || askida === this.#askida) return;
    this.#askida = askida;
    if (!askida) {
      if (!this.#gizli) void this.abone();
      return;
    }
    this.#yenidenIptal();
    // Uçuştaki abone yanıtı yok sayılır; sonraki abone #son'dan sürer.
    const abone = this.#aboneNo > 0;
    this.#aboneNo += 1;
    this.#tamAkisBekliyor = false;
    if (abone) void this.#o.istemci.cagir('terminal.birak', { termId: this.#o.termId }, TerminalBirakSonucuSemasi);
  }

  #kayipTerminal(): void {
    if (this.#kayipKontrolu || this.#kapandi || this.#gizli || this.#askida) return;
    this.#kayipKontrolu = true;
    void this.abone();
  }

  #nesliIsle(nesil: number): boolean {
    const onceki = this.#nesil;
    this.#nesil = nesil;
    if (onceki === null || onceki === nesil) return false;
    this.#akim += 1;
    this.#cizim.iptal();
    this.#kayipKontrolu = false;
    this.#son = null;
    this.#onaylanan = 0;
    this.#sonBoyut = '';
    this.#tampon = '';
    this.#o.yuzey.sifirla();
    this.#o.eksikDegisti(false);
    this.#o.bildir(null);
    this.#o.durumDegisti('canli');
    const boyut = this.#o.yuzey.sigdir();
    if (boyut !== null) this.boyut(boyut.cols, boyut.rows);
    return true;
  }

  /** xterm girdisi: 16 ms'de birleştirilir, 64 KiB'ı aşan parça bölünür, sıra korunur. */
  girdi(veri: string): void {
    if (this.#kapandi || this.#gizli || veri === '') return;
    this.#tampon += veri;
    if (utf8Bayt(this.#tampon) >= TERMINAL_VERI_BAYT) {
      this.#girdiGonder();
      return;
    }
    this.#girdiZamani ??= setTimeout(() => this.#girdiGonder(), GIRDI_BIRLESME_MS);
  }

  yeniSatir(): void {
    this.girdi(YENI_SATIR);
  }

  #girdiGonder(): void {
    if (this.#girdiZamani !== null) clearTimeout(this.#girdiZamani);
    this.#girdiZamani = null;
    const metin = this.#tampon;
    this.#tampon = '';
    if (metin === '' || this.#gizli || this.#kapandi) return;
    const akim = this.#akim;
    for (const parca of utf8Parcala(metin)) {
      this.#gonderim = this.#gonderim.then(async () => {
        if (this.#gizli || this.#kapandi || akim !== this.#akim) return;
        const s = await this.#o.istemci.cagir('terminal.yaz', { termId: this.#o.termId, veri: parca }, TerminalOkSonucuSemasi);
        if (s !== null && !s.ok) {
          if (s.kod === 'terminal_yok') this.#kayipTerminal();
          else this.#o.bildir(hataMetni(s));
        }
      });
    }
  }

  boyut(cols: number, rows: number): void {
    if (this.#kapandi || this.#gizli || cols < 2 || rows < 2) return;
    if (this.#boyutZamani !== null) clearTimeout(this.#boyutZamani);
    this.#boyutZamani = setTimeout(() => {
      this.#boyutZamani = null;
      const anahtar = `${cols}x${rows}`;
      if (this.#gizli || this.#kapandi || this.#cizim.boyutla(cols, rows) || anahtar === this.#sonBoyut) return;
      this.#sonBoyut = anahtar;
      void this.#o.istemci.cagir('terminal.boyut', { termId: this.#o.termId, cols, rows }, TerminalOkSonucuSemasi)
        .then((s) => { if (s !== null && !s.ok && s.kod === 'terminal_yok') this.#kayipTerminal(); });
    }, BOYUT_BEKLEME_MS);
  }

  /** Kayıt modu açılınca ekran ve tampon temizlenir; kapanınca sonSeq'siz abone ile yeniden çizilir. */
  kayitModu(acik: boolean): void {
    if (this.#kapandi) return;
    if (acik) {
      this.#yenidenIptal();
      this.#cizim.iptal();
      if (!this.#gizli) this.#aboneNo += 1;
      this.#gizli = true;
      this.#akim += 1;
      this.#tampon = '';
      if (this.#girdiZamani !== null) clearTimeout(this.#girdiZamani);
      if (this.#boyutZamani !== null) clearTimeout(this.#boyutZamani);
      this.#girdiZamani = null;
      this.#boyutZamani = null;
      this.#o.yuzey.sifirla();
      this.#o.eksikDegisti(false);
      this.#o.bildir(null);
      return;
    }
    if (!this.#gizli) return;
    this.#gizli = false;
    this.#son = null;
    this.#onaylanan = 0;
    this.#sonBoyut = '';
    this.#o.yuzey.sifirla();
    void this.abone();
  }

  /** Görsel: doğrula → `ek.yukle` (0600 dosya) → `terminal.ekle` (Enter'sız tırnaklı yol). Sırayla işlenir. */
  gorselEkle(dosya: File): Promise<void> {
    this.#ekKuyrugu = this.#ekKuyrugu.then(async () => {
      if (this.#gizli || this.#kapandi) return;
      const neden = ekDogrula(dosya, 0);
      if (neden !== null) {
        this.#o.bildir(neden);
        return;
      }
      const ekId = crypto.randomUUID();
      this.#o.bildir(`${dosya.name === '' ? 'Görsel' : dosya.name} yükleniyor…`);
      const hata = await ekYukle(this.#o.istemci, ekId, dosya, {
        ilerle: () => undefined, iptalMi: () => this.#gizli || this.#kapandi,
      });
      if (this.#gizli || this.#kapandi) return;
      if (hata !== null) {
        this.#o.bildir(hata);
        return;
      }
      const s = await this.#o.istemci.cagir('terminal.ekle', { termId: this.#o.termId, ekId }, TerminalOkSonucuSemasi);
      this.#o.bildir(s === null || s.ok ? null : hataMetni(s));
    });
    return this.#ekKuyrugu;
  }

  /** Görsel olmayan bırakılan dosya: yerel yolu (varsa) yapıştırma olarak terminale verir. */
  yolYapistir(yol: string): void {
    if (this.#gizli || this.#kapandi || yol === '') return;
    this.#o.yuzey.yapistir(`${kabukTirnak(yol)} `);
  }

  kapat(): void {
    if (this.#kapandi) return;
    this.#kapandi = true;
    this.#yenidenIptal();
    this.#cizim.iptal();
    if (this.#girdiZamani !== null) clearTimeout(this.#girdiZamani);
    if (this.#boyutZamani !== null) clearTimeout(this.#boyutZamani);
    this.#tampon = '';
    if (this.#aboneNo > 0) void this.#o.istemci.cagir('terminal.birak', { termId: this.#o.termId }, TerminalBirakSonucuSemasi);
  }
}


