// Terminal iş girişi (terminal.isVer, Cep yanıt/durdur): hedef terminalSecimi ile seçilir (açık seçim sıfır
// token, boşsa GM önerisi), aynı kökte canlı terminal varsa yenisi açılmaz, iş ona yazılır. Yazma yalnız hazır
// (SessionStart görüldü) ve onay beklemeyen terminale; hazır değilse sınırlı süre (yoklama sayısıyla) beklenir.
// Ekler yapıştırılır ve CLI görseli girdiye ekleyene dek beklenir; metin bracketed paste, kısa beklemeden sonra
// ayrı Enter. Yarıda kalan giriş Ctrl+U ile temizlenir. Enter'dan önce teslim izi (UserPromptSubmit beklenir).
// Cep tuşu (terminal.tus) ham dizi olarak aynı sıradan geçer; onay ya da güven diyaloğunu çözmek için hazır beklemez.
// Bitmiş terminale mesaj `--resume <id> … -- <metin>` ile sürdürülür. Metin DB'ye ve loga gitmez.
import {
  TERMINAL_HATA_KODLARI as K, type TerminalHedef, type TerminalIsVerParams, type TerminalIsVerSonucu,
} from '@ofis/contracts';
import type { TerminalTusu } from '@ofis/mobil-protokol';
import { IpcHatasi } from '../ipc/tipler.js';
import { konuSlug } from './calismaAlani.js';
import type { TerminalDepo } from './depo.js';
import { tusDizisi, type TerminalEkranAynasi, type TerminalEkrani } from './ekranAyna.js';
import { hedefKimligi } from './gecmis.js';
import type { TerminalMobilDurumu } from './mobilDurum.js';
import type { DurdurKosulu } from './mobilMesgul.js';
import type { TerminalServisi } from './servis.js';
import { depoAnahtari, type TerminalYuvalari } from './yuva.js';

/** Durdurda Esc ile yeni metin arası: CLI kesmeyi işlesin. */
export const DURDUR_BEKLEME_MS = 300;
/** SessionStart beklemesi üst sınırı ve yoklama aralığı (yineleme sayısı = bölüm). */
export const HAZIR_BEKLEME_MS = 20_000;
export const HAZIR_YOKLAMA_MS = 250;
/** Ek sonrası `[Image #N]` etiketi beklemesi (ayna varsa) ve aynasız sabit bekleme. */
export const EK_GORSEL_BEKLEME_MS = 3_000;
export const EK_GORSEL_YOKLAMA_MS = 100;
export const EK_SABIT_BEKLEME_MS = 1_000;
/** Metin paste'i ile Enter arası (CLI paste'i işlerken gelen Enter düşebilir). */
export const ENTER_BEKLEME_MS = 100;
export const ENTER_BEKLEME_EKLI_MS = 300;
const HAZIR_YOKLAMA_SAYISI = HAZIR_BEKLEME_MS / HAZIR_YOKLAMA_MS;
const GORSEL_YOKLAMA_SAYISI = EK_GORSEL_BEKLEME_MS / EK_GORSEL_YOKLAMA_MS;
const GUVEN_DIYALOGU = /\btrust\b/i;
const GORSEL_ETIKETI = /\[Image #\d+\]/g;
/** Kurtarma taraması: son açılan oturumlar (son etkinliğe göre sıralı). */
const KURTARMA_TARAMA = 200;
// Metinde yalnız satır sonu ve sekme kalır: kaçış dizisi (C1 CSI dahil) paste'ten taşıp tuş olarak işlenmesin.
// eslint-disable-next-line no-control-regex
const KONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

export interface TerminalIsKapisi {
  isVer(p: TerminalIsVerParams, ic?: { bellekMuaf?: true }): Promise<TerminalIsVerSonucu>;
  mesaj(termId: string, metin: string, ekler?: readonly string[], ic?: { bellekMuaf?: true }): Promise<{ termId: string; yeni: boolean }>;
  /** `kosul` (Cep "Kes ve işlet"): gördüğü tur değiştiyse Esc yazılmaz, `degisti` döner. */
  durdur(termId: string, metin?: string, kosul?: DurdurKosulu): Promise<{ ok: boolean; degisti?: true }>;
  /** terminal_oturumu'nda var mı (dagit yönlendirmesi). */
  kayitli(termId: string): boolean;
  /** Kurtarma: eşikten sonra açılmış ya da sürdürülmüş terminal var mı. */
  sonradanAcildi(esik: number): boolean;
  /** Cep ekran aynası (yoksa telefon ekranı desteklenmez). */
  ekran?(termId: string): Promise<TerminalEkrani | undefined>;
  /** Tek tuş; canlı değilse ok:false. */
  tus?(termId: string, tus: TerminalTusu): Promise<{ ok: boolean }>;
  /** Canlı terminali sonlandırır (masaüstü terminal.kapat yolu); canlı değilse ok:false. */
  kapat?(termId: string): { ok: boolean };
}

export interface TerminalIsGirisiSecenekleri {
  servis: Pick<TerminalServisi, 'secim' | 'baslat' | 'surdur' | 'yaz' | 'ekle' | 'kapat'>;
  /** `teslimBekle` yapısal ve opsiyonel: Enter'dan önce ('mesaj') ya da metinsiz kesmeden sonra ('kesme'). */
  mobil: Pick<TerminalMobilDurumu, 'yazilabilirlik'> & Partial<Pick<TerminalMobilDurumu, 'enterSayaci' | 'durdurKosuluTutar'>>
    & { teslimBekle?(termId: string, neden: 'mesaj' | 'kesme'): void };
  yuvalar: Pick<TerminalYuvalari, 'cwdTutan'>;
  depo: Pick<TerminalDepo, 'getir' | 'liste'>;
  /** Hedefin çalışma kökü (calismaKokuCoz). */
  kokCoz: (hedef: TerminalHedef) => Promise<string>;
  kayitModuAcik: () => boolean;
  ayna?: Pick<TerminalEkranAynasi, 'ekran'>;
  saat?: () => number;
  bekle?: (ms: number) => Promise<void>;
  /** İçeriksiz host günlüğü satırı. */
  log?: (satir: string) => void;
}

/** Metin bracketed paste içinde kalır: CRLF/CR satır sonuna iner, diğer kontrol karakterleri atılır. */
export function metinTemizle(metin: string): string {
  return metin.replace(/\r\n?/g, '\n').replace(KONTROL, '');
}

export class TerminalIsGirisi implements TerminalIsKapisi {
  readonly #s: TerminalIsGirisiSecenekleri;
  readonly #saat: () => number;
  readonly #bekle: (ms: number) => Promise<void>;
  /** Bu süreçte son sürdürme anı (sürdürülen satırın başlangıcı DB'de eski kalır). */
  #sonSurdur = Number.NEGATIVE_INFINITY;
  /** Terminal başına yazma sırası: iki işin ek yolu ve metni birbirine karışmasın. */
  readonly #sira = new Map<string, Promise<void>>();
  /** Terminal başına paylaşılan hazır bekleme sözü: bekleyen mesajlar çağrı sırasıyla yazılır. */
  readonly #hazirSoz = new Map<string, Promise<void>>();
  /** Yarım girişi kalan (Ctrl+U bekleyen) terminaller. */
  readonly #kirli = new Set<string>();

  constructor(s: TerminalIsGirisiSecenekleri) {
    this.#s = s;
    this.#saat = s.saat ?? Date.now;
    this.#bekle = s.bekle ?? ((ms) => new Promise((coz) => { setTimeout(coz, ms); }));
  }

  /** Fail-closed: kayıt modu okunamazsa açık sayılır. */
  #kayitDenetle(): void {
    let acik: boolean;
    try { acik = this.#s.kayitModuAcik() !== false; } catch { acik = true; }
    if (acik) throw new IpcHatasi(K.kayitModu, 'Kayıt modunda terminal kapalı');
  }

  #kayit(termId: string): ReturnType<TerminalDepo['getir']> {
    try { return this.#s.depo.getir(termId); } catch { return undefined; }
  }

  async isVer(p: TerminalIsVerParams, ic: { bellekMuaf?: true } = {}): Promise<TerminalIsVerSonucu> {
    this.#kayitDenetle();
    const ilk = await this.#s.servis.secim({
      soru: p.soru, ...(p.projeId === undefined ? {} : { projeId: p.projeId }),
      ...(p.kisiselKonu === undefined ? {} : { kisiselKonu: p.kisiselKonu }), ...(p.hesapId === undefined ? {} : { hesapId: p.hesapId }),
    });
    // Doğrudan terminal.isVer (Cep dahil) yeni proje açmaz; yeni_proje önerisi kişisel konuya düşer.
    const s = ilk.hedef.tur === 'yeni_proje'
      ? await this.#s.servis.secim({ soru: p.soru, kisiselKonu: konuSlug(ilk.hedef.id), hesapId: ilk.hesapId })
      : ilk;
    if (s.hedef.tur === 'yeni_proje') throw new IpcHatasi(K.hedefGecersiz, 'Hedef çözülemedi');
    const hedef: TerminalHedef = s.hedef;
    const kok = await this.#s.kokCoz(hedef);
    const termId = this.#s.yuvalar.cwdTutan(depoAnahtari(kok));
    if (termId !== undefined) {
      const k = this.#kayit(termId);
      if (k === undefined) throw new IpcHatasi(K.oturumMesgul, 'Bu klasördeki terminal kapanıyor');
      if (p.hesapId !== undefined && p.hesapId !== k.hesapId) {
        throw new IpcHatasi(K.oturumMesgul, 'Bu klasörde başka hesapla açık terminal var');
      }
      // Aynı klasöre çözülen başka proje/konu o oturumun bağlamını (MCP paneli, hassasiyet) devralmasın.
      const h = hedefKimligi(hedef);
      if (h.hedefTur !== k.hedefTur || h.hedefId !== k.hedefId) {
        throw new IpcHatasi(K.oturumMesgul, 'Bu klasörde başka hedefle açık terminal var');
      }
      await this.#yaz(termId, p.soru, p.ekler);
      return { termId, sessionId: k.sessionId, yeni: false, hedef };
    }
    // Disk/bellek kapısı yalnız yeni terminal açılırken (servis.baslat); canlı terminale yazma engellenmez.
    const r = await this.#s.servis.baslat({
      hedef, hesapId: s.hesapId, soru: metinTemizle(p.soru),
      ...(p.ekler === undefined ? {} : { ekler: p.ekler }),
      ...(p.kaynakOnayi === true ? { kaynakOnayi: true } : {}),
    }, ic);
    return { ...r, yeni: true, hedef };
  }

  async mesaj(
    termId: string, metin: string, ekler?: readonly string[], ic: { bellekMuaf?: true } = {},
  ): Promise<{ termId: string; yeni: boolean }> {
    this.#kayitDenetle();
    if (this.#s.mobil.yazilabilirlik(termId) !== 'yok') {
      await this.#yaz(termId, metin, ekler);
      return { termId, yeni: false };
    }
    if (this.#kayit(termId) === undefined) throw new IpcHatasi(K.terminalYok, 'Oturum bulunamadı');
    const r = await this.#s.servis.surdur(
      { termId, soru: metinTemizle(metin), ...(ekler === undefined ? {} : { ekler }) },
      ic,
    );
    this.#sonSurdur = this.#saat();
    return { termId: r.termId, yeni: true };
  }

  /**
   * Tek Esc turu keser; metin varsa kısa bekleme sonra yazılır. Canlı değilse ok:false. Koşul verilmişse ve tur
   * değiştiyse (başka araç, döngü bitti, onay ya da yanıt bekliyor) bayat istek Esc yazmaz.
   */
  async durdur(termId: string, metin?: string, kosul?: DurdurKosulu): Promise<{ ok: boolean; degisti?: true }> {
    this.#kayitDenetle();
    const y = this.#s.mobil.yazilabilirlik(termId);
    if (y === 'yok') return { ok: false };
    // Açılış (güven) diyaloğu Esc'i çıkış sayabilir: SessionStart öncesi yazılmaz.
    if (y === 'hazirDegil') throw new IpcHatasi(K.oturumMesgul, 'Terminal henüz hazır değil');
    if (kosul !== undefined && this.#s.mobil.durdurKosuluTutar?.(termId, kosul) !== true) return { ok: false, degisti: true };
    this.#s.servis.yaz(termId, '\x1b');
    if (metin === undefined) {
      this.#teslimBekle(termId, 'kesme');
      return { ok: true };
    }
    await this.#bekle(DURDUR_BEKLEME_MS);
    await this.#yaz(termId, metin);
    return { ok: true };
  }

  kayitli(termId: string): boolean {
    return this.#kayit(termId) !== undefined;
  }

  async ekran(termId: string): Promise<TerminalEkrani | undefined> {
    this.#kayitDenetle();
    return this.#s.ayna?.ekran(termId);
  }

  kapat(termId: string): { ok: boolean } {
    this.#kayitDenetle();
    return this.#s.servis.kapat(termId);
  }

  /** Onay ve hazır olma denetimi yok (tuşun amacı o diyalogları çözmek); yalnız canlı terminale yazılır. */
  async tus(termId: string, tus: TerminalTusu): Promise<{ ok: boolean }> {
    this.#kayitDenetle();
    return this.#sirada(termId, () => {
      if (this.#s.mobil.yazilabilirlik(termId) === 'yok') return { ok: false };
      this.#s.servis.yaz(termId, tusDizisi(tus));
      return { ok: true };
    });
  }

  sonradanAcildi(esik: number): boolean {
    if (this.#sonSurdur >= esik) return true;
    try {
      return this.#s.depo.liste({ sinir: KURTARMA_TARAMA }).some((o) => o.baslangic >= esik);
    } catch {
      // Okunamazsa belirsiz sayılır (ikinci kez yazılmaz).
      return true;
    }
  }

  /**
   * Canlı terminale yazma: onay diyaloğunu ya da güven diyaloğunu yanıtlamasın diye yalnız hazırken. Hazır değilse
   * sıraya girmeden önce beklenir (tuşlar sıradan geçer, bekleme onları tıkamaz). Not: telefon yolunda mobil/gelen.ts
   * yükleri seri işler; bu bekleme aynı telefonun sonraki yüklerini geciktirir, güven diyaloğunda erken çıkılır.
   */
  #yaz(termId: string, metin: string, ekler?: readonly string[]): Promise<void> {
    const soz = this.#hazirBeklemesi(termId);
    const yaz = (): Promise<void> => this.#sirada(termId, () => this.#yazSirali(termId, metin, ekler));
    return soz === undefined ? yaz() : soz.then(yaz);
  }

  /** Söz varken durum 'hazir' olsa da beklenir (sıra bozulmasın). */
  #hazirBeklemesi(termId: string): Promise<void> | undefined {
    const mevcut = this.#hazirSoz.get(termId);
    if (mevcut !== undefined || this.#s.mobil.yazilabilirlik(termId) !== 'hazirDegil') return mevcut;
    const soz: Promise<void> = this.#hazirBekle(termId).catch(() => undefined).finally(() => {
      if (this.#hazirSoz.get(termId) === soz) this.#hazirSoz.delete(termId);
    });
    this.#hazirSoz.set(termId, soz);
    return soz;
  }

  /** Karar #yazSirali'deki #yazilabilir'de; burada yalnız beklenir. Güven diyaloğu ekrandaysa hemen biter. */
  async #hazirBekle(termId: string): Promise<void> {
    for (let i = 0; i < HAZIR_YOKLAMA_SAYISI; i += 1) {
      if (this.#s.mobil.yazilabilirlik(termId) !== 'hazirDegil') return;
      if ((await this.#ekranSatirlari(termId))?.some((x) => GUVEN_DIYALOGU.test(x)) === true) return;
      await this.#bekle(HAZIR_YOKLAMA_MS);
    }
  }

  /** Ayna ekranı; ayna yoksa ya da okunamazsa undefined. */
  async #ekranSatirlari(termId: string): Promise<string[] | undefined> {
    try { return (await this.#s.ayna?.ekran(termId))?.satirlar; } catch { return undefined; }
  }

  async #gorselSayisi(termId: string): Promise<number | undefined> {
    const satirlar = await this.#ekranSatirlari(termId);
    return satirlar === undefined ? undefined : (satirlar.join('\n').match(GORSEL_ETIKETI) ?? []).length;
  }

  /** CLI görsel yolunu asenkron okur: etiket sayısı artana dek (en çok 3 sn) ya da aynasız sabit 1 sn. */
  async #gorselBekle(termId: string, onceki: number | undefined): Promise<void> {
    if (onceki === undefined) return this.#bekle(EK_SABIT_BEKLEME_MS);
    for (let i = 0; i < GORSEL_YOKLAMA_SAYISI; i += 1) {
      await this.#bekle(EK_GORSEL_YOKLAMA_MS);
      if ((await this.#gorselSayisi(termId) ?? 0) > onceki) return;
    }
    this.#s.log?.('terminal: görsel etiketi görülmedi');
  }

  #enterSayaci(termId: string): number | undefined {
    try { return this.#s.mobil.enterSayaci?.(termId); } catch { return undefined; }
  }

  #teslimBekle(termId: string, neden: 'mesaj' | 'kesme'): void {
    try { this.#s.mobil.teslimBekle?.(termId, neden); } catch { /* durum hatası yazmayı bozmaz */ }
  }

  /** Yarım giriş: hazırsa hemen Ctrl+U, değilse sonraki yazımın başına (diyaloğa yazılmaz); kapanmışsa yok. */
  #yarimTemizle(termId: string): void {
    let y: string;
    try { y = this.#s.mobil.yazilabilirlik(termId); } catch { y = 'yok'; }
    if (y === 'yok') return;
    try {
      if (y === 'hazir') { this.#s.servis.yaz(termId, '\x15'); return; }
    } catch { /* aşağıda kirli */ }
    this.#kirli.add(termId);
  }

  /** Terminal başına yazma sırası (iş metni ve tuşlar birbirine karışmaz). */
  async #sirada<T>(termId: string, fn: () => T | Promise<T>): Promise<T> {
    const onceki = this.#sira.get(termId) ?? Promise.resolve();
    const is = onceki.then(fn);
    const kuyruk = is.then(() => undefined, () => undefined);
    this.#sira.set(termId, kuyruk);
    try {
      return await is;
    } finally {
      if (this.#sira.get(termId) === kuyruk) this.#sira.delete(termId);
    }
  }

  /** Her PTY yazısından hemen önce durum yeniden denetlenir (ek bağlanırken onay açılabilir). */
  async #yazSirali(termId: string, metin: string, ekler?: readonly string[]): Promise<void> {
    if (this.#s.mobil.yazilabilirlik(termId) === 'yok') this.#kirli.delete(termId);
    this.#yazilabilir(termId);
    // Kirli işareti ancak Ctrl+U PTY'ye yazıldıktan sonra kalkar (yazım reddedilirse sonraki işe kalır).
    if (this.#kirli.has(termId)) {
      this.#s.servis.yaz(termId, '\x15');
      this.#kirli.delete(termId);
    }
    const temiz = metinTemizle(metin);
    const ekli = (ekler?.length ?? 0) > 0;
    let yazildi = false;
    try {
      for (const ekId of ekler ?? []) {
        const onceki = await this.#gorselSayisi(termId);
        this.#yazilabilir(termId);
        await this.#s.servis.ekle(termId, ekId);
        yazildi = true;
        await this.#gorselBekle(termId, onceki);
        this.#yazilabilir(termId);
        this.#s.servis.yaz(termId, ' ');
      }
      this.#yazilabilir(termId);
      const enter = this.#enterSayaci(termId);
      this.#s.servis.yaz(termId, `\x1b[200~${temiz}\x1b[201~`);
      yazildi = true;
      await this.#bekle(ekli ? ENTER_BEKLEME_EKLI_MS : ENTER_BEKLEME_MS);
      this.#yazilabilir(termId);
      // Beklerken Mac'ten Enter basıldıysa metin gönderildi: ikinci Enter yazılmaz.
      if (enter !== undefined && this.#enterSayaci(termId) !== enter) return;
      // Yerleşik komut (/clear…) UserPromptSubmit atmaz: teslim izlenmez.
      if (!temiz.trimStart().startsWith('/')) this.#teslimBekle(termId, 'mesaj');
      this.#s.servis.yaz(termId, '\r');
    } catch (e) {
      if (yazildi) this.#yarimTemizle(termId);
      throw e;
    }
  }

  #yazilabilir(termId: string): void {
    const y = this.#s.mobil.yazilabilirlik(termId);
    if (y === 'onayda') throw new IpcHatasi(K.onayBekliyor, 'Terminal bir onay bekliyor; önce onu yanıtla');
    if (y === 'hazirDegil') throw new IpcHatasi(K.oturumMesgul, 'Terminal henüz hazır değil');
    if (y === 'yok') throw new IpcHatasi(K.oturumMesgul, 'Terminal kapanıyor');
  }
}
