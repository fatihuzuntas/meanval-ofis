// Gömülü zsh kabuğu: kayıtlı proje ya da kişisel konu kökünde `/bin/zsh -l` açılır, akışı TerminalAkisi'ni paylaşır
// (kayıt modu perdesi, geri basınç, halka). Kalkan, kanca, DB, yuva ve Cep yok; oturumlar yalnız bellekte tutulur.
// Ortam host ortamının kara listeden süzülmüş hâlidir: OFIS_*, CLAUDE*, ANTHROPIC_*, ELECTRON_* geçmez.
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import {
  TERMINAL_HATA_KODLARI as K,
  type OfisYaml, type TerminalHedef, type TerminalKabukBaslatSonucu, type TerminalKabukListeSonucu,
} from '@ofis/contracts';
import { IpcHatasi } from '../ipc/tipler.js';
import type { KaynakKoruma } from '../kaynak/izleyici.js';
import type { TerminalAkisi } from './akis.js';
import { kisiselKonuKanonik, konuGecerliMi } from './calismaAlani.js';
import { terminalBellekDenetle } from './kaynakKapisi.js';
import { dinlemeyiBirak, type PtyBaslatici, type PtyDinlemeBirak, type PtySureci } from './pty.js';

/** Aynı anda açık kabuk üst sınırı. */
export const KABUK_SINIRI = 8;
export const KABUK_BIN = '/bin/zsh';
const BASLANGIC_BOYUTU = { cols: 120, rows: 32 } as const;
/** Kabuğa geçmeyen anahtar önekleri (kanca token'ı OFIS_KANCA_TOKEN dahil). */
const YASAK_ONEKLER = ['OFIS_', 'CLAUDE', 'ANTHROPIC_', 'ELECTRON_'] as const;

export interface KabukServisSecenekleri {
  akis: Pick<TerminalAkisi, 'ekle' | 'kapanisaGec' | 'kaldir'>;
  /** Ham PTY başlatıcı (ayna ve çıktı kanıtı sarmalayıcısı olmadan). */
  ptyBaslat: PtyBaslatici;
  /** Hedefin çalışma kökü (calismaKokuCoz); serbest yol yok. */
  kokCoz: (hedef: TerminalHedef) => Promise<string>;
  etkin: () => OfisYaml | null;
  kayitModuAcik: () => boolean;
  ortam?: NodeJS.ProcessEnv;
  /** Testte kişisel kökün ev dizini. */
  ev?: string;
  saat?: () => number;
  idUret?: () => string;
  log?: (satir: string) => void;
  /** Disk/bellek koruması (yoksa testlerde devre dışı). */
  kaynak?: KaynakKoruma;
}

interface CanliKabuk {
  termId: string;
  hedef: TerminalHedef;
  baslangic: number;
  /** Son PTY çıktısı anı (uyanık tutma: boşta bekleyen etkileşimli süreç Mac'i uyanık tutmaz). */
  sonCikti: number;
  pty: PtySureci;
  cikisBirak: PtyDinlemeBirak | (() => void) | void;
  veriBirak: PtyDinlemeBirak | (() => void) | void;
}

/** Kabuk yalnız ön planı zsh dışıyken ve bu süre içinde çıktı verdiyse etkin sayılır. */
export const KABUK_ETKIN_CIKTI_MS = 10 * 60_000;

/** Host ortamı kara listeyle süzülür; TERM, COLORTERM ve PWD kabuk için ayarlanır. */
export function kabukOrtami(kaynak: NodeJS.ProcessEnv, kok: string): Record<string, string> {
  if (!isAbsolute(kok)) throw new Error('Çalışma kökü mutlak olmalı');
  const ortam: Record<string, string> = {};
  for (const [ad, deger] of Object.entries(kaynak)) {
    if (deger === undefined || deger.includes('\0') || ad.includes('\0')) continue;
    if (YASAK_ONEKLER.some((onek) => ad.toUpperCase().startsWith(onek))) continue;
    ortam[ad] = deger;
  }
  ortam.TERM = 'xterm-256color';
  ortam.COLORTERM = 'truecolor';
  ortam.PWD = kok;
  return ortam;
}

/** Ön plan süreç adı boşsa ya da düz/login `zsh` ise kabuk boştadır; başka süreç etkin sayılır. */
export function kabukOnPlanEtkinMi(surecAdi: string | undefined): boolean {
  if (surecAdi === undefined) return false;
  const temiz = surecAdi.trim();
  if (temiz.length === 0) return false;
  const taban = (temiz.startsWith('-') ? temiz.slice(1) : temiz).split('/').pop() ?? '';
  return taban.length > 0 && taban !== 'zsh';
}

function hedefHatasi(mesaj: string): IpcHatasi {
  return new IpcHatasi(K.hedefGecersiz, mesaj);
}

export class KabukServisi {
  readonly #s: KabukServisSecenekleri;
  readonly #saat: () => number;
  readonly #canli = new Map<string, CanliKabuk>();
  /** Kökü çözülmekte olan açılışlar; üst sınıra sayılır. */
  #acilan = 0;

  constructor(sec: KabukServisSecenekleri) {
    this.#s = sec;
    this.#saat = sec.saat ?? Date.now;
  }

  get sayi(): number {
    return this.#canli.size;
  }

  /** Ön planında `zsh`/`-zsh` dışı süreç çalışan ve son 10 dk'da çıktı veren canlı kabuk sayısı (uyanık tutma). */
  etkinSayisi(): number {
    let n = 0;
    const simdi = this.#saat();
    for (const c of this.#canli.values()) {
      try {
        if (simdi - c.sonCikti <= KABUK_ETKIN_CIKTI_MS && kabukOnPlanEtkinMi(c.pty.process)) n += 1;
      } catch {
        // kapanan PTY okunamazsa atla
      }
    }
    return n;
  }

  /** Fail-closed: kayıt modu okunamazsa açık sayılır. */
  #kayitAcik(): boolean {
    try { return this.#s.kayitModuAcik() !== false; } catch { return true; }
  }

  #kayitDenetle(): void {
    if (this.#kayitAcik()) throw new IpcHatasi(K.kayitModu, 'Kayıt modunda terminal kapalı');
  }

  /** Hedef kayıtlı yapılandırmadan yeniden kurulur: proje adı ofis.yaml'dan, konu diskteki yazımına indirgenir. */
  #hedefDogrula(hedef: TerminalHedef): TerminalHedef {
    const veri = this.#s.etkin();
    if (hedef.tur === 'proje') {
      const projeler = veri?.projeler;
      const proje = projeler !== undefined && Object.hasOwn(projeler, hedef.projeId) ? projeler[hedef.projeId] : undefined;
      if (proje === undefined) throw hedefHatasi('Proje kayıtlı değil');
      return { tur: 'proje', projeId: hedef.projeId, ad: (proje.ad ?? hedef.projeId).slice(0, 200) };
    }
    if (!konuGecerliMi(hedef.konu)) throw hedefHatasi('Konu adı yalnız harf, rakam, - ve _ içerebilir');
    return { tur: 'kisisel', konu: kisiselKonuKanonik(hedef.konu, veri, this.#s.ev) };
  }

  async baslat(istek: TerminalHedef, sec: { kaynakOnayi?: true } = {}): Promise<TerminalKabukBaslatSonucu> {
    this.#kayitDenetle();
    // Disk kritikte kabuk reddedilmez (yer açmak için gerekir); bellek kritikte onay ister.
    terminalBellekDenetle(this.#s.kaynak, sec.kaynakOnayi, false, 'kabuk');
    const hedef = this.#hedefDogrula(istek);
    if (this.#canli.size + this.#acilan >= KABUK_SINIRI) {
      throw new IpcHatasi(K.oturumMesgul, `En çok ${KABUK_SINIRI} kabuk açık olabilir`);
    }
    this.#acilan += 1;
    let kok: string;
    try { kok = await this.#s.kokCoz(hedef); } finally { this.#acilan -= 1; }
    this.#kayitDenetle();
    if (this.#canli.size >= KABUK_SINIRI) throw new IpcHatasi(K.oturumMesgul, `En çok ${KABUK_SINIRI} kabuk açık olabilir`);
    const termId = this.#s.idUret?.() ?? randomUUID();
    let pty: PtySureci;
    try {
      pty = this.#s.ptyBaslat(KABUK_BIN, ['-l'], { cwd: kok, env: kabukOrtami(this.#s.ortam ?? process.env, kok), ...BASLANGIC_BOYUTU });
    } catch {
      throw new IpcHatasi(K.ptyYok, 'Kabuk açılamadı');
    }
    try {
      this.#s.akis.ekle(termId, pty);
    } catch {
      try { pty.kill(); } catch { /* süreç zaten yok */ }
      throw new IpcHatasi(K.ptyYok, 'Kabuk açılamadı');
    }
    const simdi = this.#saat();
    const c: CanliKabuk = { termId, hedef, baslangic: simdi, sonCikti: simdi, pty, cikisBirak: undefined, veriBirak: undefined };
    this.#canli.set(termId, c);
    c.veriBirak = pty.onData(() => { c.sonCikti = this.#saat(); });
    c.cikisBirak = pty.onExit(({ exitCode }) => this.#cikti(c, exitCode));
    this.#s.log?.('terminal: kabuk açıldı');
    return { termId };
  }

  #cikti(c: CanliKabuk, cikisKodu: number): void {
    if (this.#canli.get(c.termId) !== c) return;
    this.#canli.delete(c.termId);
    dinlemeyiBirak(c.cikisBirak);
    dinlemeyiBirak(c.veriBirak);
    void this.#s.akis.kapanisaGec(c.termId, 'bitti', cikisKodu);
  }

  /** Yalnız bellekteki canlı kabuklar; kayıt modunda boş. */
  liste(): TerminalKabukListeSonucu {
    if (this.#kayitAcik()) return { oturumlar: [] };
    return {
      oturumlar: [...this.#canli.values()].map((c) => ({ termId: c.termId, hedef: c.hedef, baslangic: c.baslangic })),
    };
  }

  sahipMi(termId: string): boolean {
    return this.#canli.has(termId);
  }

  #kabuk(termId: string): CanliKabuk {
    const c = this.#canli.get(termId);
    if (c === undefined) throw new IpcHatasi(K.terminalYok, 'Kabuk açık değil');
    return c;
  }

  yaz(termId: string, veri: string): { ok: boolean } {
    this.#kayitDenetle();
    this.#kabuk(termId).pty.write(veri);
    return { ok: true };
  }

  boyut(termId: string, cols: number, rows: number): { ok: boolean } {
    this.#kabuk(termId).pty.resize(cols, rows);
    return { ok: true };
  }

  /** zsh sonlandırılır; temizlik çıkış dinleyicisinde. */
  kapat(termId: string): { ok: boolean } {
    const c = this.#canli.get(termId);
    if (c === undefined) return { ok: false };
    try { c.pty.kill(); } catch { return { ok: false }; }
    return { ok: true };
  }

  /** Host kapanışı: tüm kabuklar sonlandırılır, akışları kaldırılır. */
  hepsiniKapat(): void {
    const hepsi = [...this.#canli.values()];
    this.#canli.clear();
    for (const c of hepsi) {
      dinlemeyiBirak(c.cikisBirak);
      dinlemeyiBirak(c.veriBirak);
      try { c.pty.kill(); } catch { /* süreç zaten yok */ }
      this.#s.akis.kaldir(c.termId);
    }
  }
}
