// Gömülü Claude terminali yaşam döngüsü (plan 8; S16 kesin kararlar 2, 3, 4, 7, 8): seçim yeniden doğrulanır
// (açık seçim, sıfır token), kök çözülür, yuva alınır, kanca token'ı ve 0600 ayar dosyası yazılır, PTY kabuksuz
// açılır ve akışa bağlanır. SessionStart "hazır" sinyalidir. Çıkış: akış boşaltılır → durum çerçevesi → aboneler
// onaylayınca kaldırılır; yuva, token, ayar dizini ve ekler temizlenir. Bayt, prompt ve başlık DB'ye/loga gitmez.
// Açılış gövdesi acilis.ts'te, oturum kimliği doğrulaması oturumKimligi.ts'te, sahne özeti sahneOzeti.ts'tedir.
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import {
  TERMINAL_HATA_KODLARI as K,
  type OfisYaml, type TerminalAboneSonucu, type TerminalBaslatParams, type TerminalBaslatSonucu, type TerminalDisGecmisParams,
  type TerminalDisGecmisSonucu, type TerminalHedef, type TerminalKancaOlayi,
  type TerminalListeSonucu, type TerminalSecimParams, type TerminalSecimSonucu, type TerminalSurdurParams,
  type TerminalSurdurSonucu,
} from '@ofis/contracts';
import { IpcHatasi } from '../ipc/tipler.js';
import type { KaynakKoruma } from '../kaynak/izleyici.js';
import { terminalAc, terminalDizinleri, type AcmaGirdisi, type CanliTerminal } from './acilis.js';
import type { TerminalAkisi, TerminalBaglantisi } from './akis.js';
import type { TerminalAyarSecenekleri } from './ayar.js';
import { terminalBellekDenetle, terminalDiskDenetle } from './kaynakKapisi.js';
import { HOST_KAPANISI_KODU, type TerminalDepo } from './depo.js';
import { ofisOturumlari, type TerminalGecmisi } from './gecmis.js';
import type { TerminalKancaBagi, TerminalKancaBaglamaSecenekleri } from './kancaRpc.js';
import { GecmisOkunamadiHatasi } from './listeCocugu.js';
import type { TerminalMcpCozucu } from './mcp.js';
import type { TerminalDinleyici } from './mobilDurum.js';
import { TerminalOturumKimligi } from './oturumKimligi.js';
import type { PtyBaslatici } from './pty.js';
import { TerminalSahneOzetleri } from './sahneOzeti.js';
import { terminalSecimi, type SecimBagimliliklari } from './secim.js';
import { sinirli } from './sinirli.js';
import type { SdkYuvasi, TerminalYuvalari } from './yuva.js';

export const KAPANIS_BEKLEME_MS = 5000;
/** Host kapanışında bekleyen /clear kimliğinin doğrulanması için üst sınır. */
export const KAPANIS_DOGRULAMA_MS = 1500;
/** PTY çıkışında doğrulama üst sınırı: aşılırsa yuva bırakılır, geç sonuç DB'ye yazılmaz. */
export const CIKIS_DOGRULAMA_MS = 15_000;
const ETKINLIK_ARALIGI_MS = 30_000;
const LISTE_SINIRI = 200;
// eslint-disable-next-line no-control-regex
const KONTROL = /[\x00-\x1f\x7f]/;
/** S16 §güven: diyalogda "No, exit" seçilince claude 1 ile çıkar. */
const GUVEN_REDDI_KODU = 1;
/** Bundan kısa ömürlü exit 1 (başlatma hatası, erken Kapat) güven reddi sayılmaz. */
export const GUVEN_REDDI_ESIK_MS = 1000;

export interface TerminalServisSecenekleri {
  depo: TerminalDepo;
  akis: TerminalAkisi;
  /** oturumDogrula yoksa oturum içi yeni kimlik DB'ye hiç yazılmaz (fail-closed). */
  gecmis: Pick<TerminalGecmisi, 'disGecmis' | 'surdurDogrula'> & Partial<Pick<TerminalGecmisi, 'oturumDogrula'>>;
  kanca: { bagla(sec: TerminalKancaBaglamaSecenekleri): TerminalKancaBagi };
  yuvalar: TerminalYuvalari;
  /** SDK'nın yuva tutan koşuları (DB + sabit profil). */
  sdkYuvalari: () => Promise<SdkYuvasi[]>;
  kayitModuAcik: () => boolean;
  etkin: () => OfisYaml | null;
  secim: SecimBagimliliklari;
  /** Hedefin çalışma kökü (calismaKokuCoz); kişiselde klasörü 0700 açar. */
  kokCoz: (hedef: TerminalHedef) => Promise<string>;
  /** Kişisel opak hedef kimliği → konu adı (diskteki klasörlerden; DB'de konu adı yok). */
  kisiselKonular?: () => ReadonlyMap<string, string>;
  mcp?: TerminalMcpCozucu;
  /** Hesabın CLAUDE_CONFIG_DIR'i (kosuHesapDizini); bilinmeyen hesapta fırlatır. */
  hesapDizini: (hesapId: string) => string | undefined;
  /** runtime.json'daki mutlak claude ikilisi; yoksa fırlatır. */
  claudeBin: () => string;
  veriDizini: string;
  /** ofis.yaml dizini (kurum kartı ve çalışan talimatı salt okunur). */
  ofisKoku: string;
  ptyBaslat: PtyBaslatici;
  ayarYaz: (sec: TerminalAyarSecenekleri) => Promise<string>;
  /** kosular/<termId> silme (varsayılan rm recursive force). */
  dizinSil?: (dizin: string) => Promise<void>;
  /** ekId → terminal dizininde doğrulanmış 0600 görsel yolu (EkServisi.terminaleBagla). */
  ekBagla?: (ekId: string, dizin: string) => Promise<string>;
  /** Yuva boşalınca SDK kuyruğu yeniden değerlendirilir. */
  yuvaBirakildi?: () => void;
  ortam?: NodeJS.ProcessEnv;
  saat?: () => number;
  idUret?: () => string;
  kapanisBeklemeMs?: number;
  /** Host kapanışında kimlik doğrulaması üst sınırı (varsayılan KAPANIS_DOGRULAMA_MS). */
  kapanisDogrulamaMs?: number;
  /** PTY çıkışında kimlik doğrulaması üst sınırı (varsayılan CIKIS_DOGRULAMA_MS). */
  cikisDogrulamaMs?: number;
  log?: (satir: string) => void;
  /** Telefon görünümü (mobilDurum.ts): açılış, girdi ve kapanış; hatası akışı bozmaz. */
  dinleyici?: TerminalDinleyici;
  /** Disk/bellek koruması (yoksa testlerde devre dışı). */
  kaynak?: KaynakKoruma;
}

export class TerminalServisi {
  readonly #s: TerminalServisSecenekleri;
  readonly #saat: () => number;
  readonly #canli = new Map<string, CanliTerminal>();
  /** termId → süren kosular/<termId> silmesi; aynı termId'nin açılışı bunu bekler. */
  readonly #temizlikler = new Map<string, Promise<void>>();
  /** termId → çıkıştaki kimlik doğrulaması (yuva bitene dek tutulur); aynı termId'nin açılışı bunu bekler. */
  readonly #kapanislar = new Map<string, Promise<void>>();
  readonly #sahne = new TerminalSahneOzetleri();
  readonly #oturum: TerminalOturumKimligi;
  readonly #dizinSil: (dizin: string) => Promise<void>;

  constructor(sec: TerminalServisSecenekleri) {
    this.#s = sec;
    this.#saat = sec.saat ?? Date.now;
    this.#dizinSil = sec.dizinSil ?? ((dizin) => rm(dizin, { recursive: true, force: true }));
    this.#oturum = new TerminalOturumKimligi({
      yuvalar: sec.yuvalar, depo: sec.depo, gecmis: sec.gecmis, ...(sec.log === undefined ? {} : { log: sec.log }),
    });
  }

  get canliSayisi(): number { return this.#canli.size; }
  /** Canlı PTY PID'leri (Şu An ziyaretçi süzgeci). */
  pidler(): ReadonlySet<number> { return new Set([...this.#canli.values()].map((c) => c.pty.pid)); }
  /** Fail-closed: kayıt modu okunamazsa açık sayılır. */
  #kayitAcik(): boolean { try { return this.#s.kayitModuAcik() !== false; } catch { return true; } }

  #kayitDenetle(): void { if (this.#kayitAcik()) throw new IpcHatasi(K.kayitModu, 'Kayıt modunda terminal kapalı'); }
  #id(): string { return this.#s.idUret?.() ?? randomUUID(); }

  /** Renderer'dan gelen hedef ve hesap kayıtlı yapılandırmayla yeniden doğrulanır (açık seçim, GM yok). */
  async #dogrula(hedef: TerminalHedef, hesapId: string): Promise<Omit<TerminalSecimSonucu, 'hedef'> & { hedef: TerminalHedef }> {
    const s = await terminalSecimi({ ...(hedef.tur === 'proje' ? { projeId: hedef.projeId } : { kisiselKonu: hedef.konu }), hesapId }, this.#s.secim);
    if (s.hedef.tur === 'yeni_proje') throw new IpcHatasi(K.hedefGecersiz, 'Yeni proje önce onaylanmalıdır');
    return { ...s, hedef: s.hedef };
  }
  #terminal(termId: string): CanliTerminal {
    const c = this.#canli.get(termId);
    if (c === undefined || c.bitti) throw new IpcHatasi(K.terminalYok, 'Terminal açık değil');
    return c;
  }

  async secim(p: TerminalSecimParams): Promise<TerminalSecimSonucu> {
    this.#kayitDenetle();
    return terminalSecimi(p, this.#s.secim);
  }

  /** `ic` yalnız host içinden (iş taraması / Cep); RPC yalnız `p` verir, elle açılan terminal ilan kipine giremez. */
  async baslat(p: TerminalBaslatParams, ic: Pick<AcmaGirdisi, 'ilanKipi' | 'chromeZorunlu'> & { bellekMuaf?: true } = {}): Promise<TerminalBaslatSonucu> {
    this.#kayitDenetle();
    terminalDiskDenetle(this.#s.kaynak);
    terminalBellekDenetle(this.#s.kaynak, p.kaynakOnayi, ic.ilanKipi !== undefined || ic.bellekMuaf === true);
    const s = await this.#dogrula(p.hedef, p.hesapId);
    const kok = await this.#s.kokCoz(s.hedef);
    return this.#ac({
      termId: this.#id(), sessionId: this.#id(), hedef: s.hedef, hesapId: s.hesapId, hassasiyet: s.hassasiyet, kok,
      mevcut: false, baslangic: { tur: 'yeni', soru: p.soru, baslik: p.baslik }, ...(p.ekler === undefined ? {} : { ekler: p.ekler }),
      ...(ic.ilanKipi === undefined ? {} : { ilanKipi: ic.ilanKipi }), ...(ic.chromeZorunlu === undefined ? {} : { chromeZorunlu: ic.chromeZorunlu }),
    });
  }

  /**
   * Sürdürme: `{termId}` verilince depodaki güncel session_id ve kayıtlı hedef/hesap kullanılır (/clear sonrası
   * eski konuşma açılmaz); `{sessionId, hedef, hesapId}` dış geçmişten gelir. İkisi de yeniden doğrulanır. İş girişi `soru`/`ekler` verir.
   * Disk kritikte ret aşılmaz; bellek kritikte `kaynakOnayi` ya da `ic.bellekMuaf` (Cep) gerekir.
   */
  async surdur(
    istek: TerminalSurdurParams | { termId: string; soru?: string; ekler?: readonly string[] }, ic: { bellekMuaf?: true } = {},
  ): Promise<TerminalSurdurSonucu> {
    this.#kayitDenetle();
    terminalDiskDenetle(this.#s.kaynak);
    terminalBellekDenetle(this.#s.kaynak, 'kaynakOnayi' in istek ? istek.kaynakOnayi : undefined, ic.bellekMuaf === true);
    // Kapanan terminalin /clear kimliği doğrulanıp yazılmadan depodaki kimlik okunmaz.
    if ('termId' in istek) await this.#kapanislar.get(istek.termId);
    const p = 'termId' in istek ? this.#kayittanSurdur(istek.termId) : istek;
    const s = await this.#dogrula(p.hedef, p.hesapId);
    const onay = await this.#gecmisle(() => this.#s.gecmis.surdurDogrula(p.sessionId, s.hedef, s.hesapId));
    const mevcut = 'termId' in istek ? this.#s.depo.getir(istek.termId) : this.#s.depo.sessiondanGetir(p.sessionId);
    const { termId, uzaktan } = await this.#ac({
      termId: mevcut?.termId ?? this.#id(), sessionId: onay.sessionId, hedef: s.hedef, hesapId: s.hesapId,
      hassasiyet: s.hassasiyet, kok: onay.kok, mevcut: mevcut !== undefined, ...('ekler' in istek && istek.ekler !== undefined ? { ekler: istek.ekler } : {}),
      baslangic: { tur: 'surdur', ...('soru' in istek && istek.soru !== undefined ? { soru: istek.soru } : {}) },
    });
    return { termId, uzaktan };
  }

  /** Ofis kaydından sürdürme isteği; kişisel konu adı diskteki klasörden çözülür. */
  #kayittanSurdur(termId: string): { sessionId: string; hedef: TerminalHedef; hesapId: string } {
    const k = this.#s.depo.getir(termId);
    if (k === undefined) throw new IpcHatasi(K.terminalYok, 'Oturum bulunamadı');
    const konu = k.hedefTur === 'kisisel' ? this.#konular().get(k.hedefId) : undefined;
    if (k.hedefTur === 'kisisel' && konu === undefined) throw new IpcHatasi(K.hedefGecersiz, 'Kişisel konu klasörü bulunamadı');
    const hedef: TerminalHedef = konu === undefined
      ? { tur: 'proje', projeId: k.hedefId, ad: this.#projeAdi(k.hedefId) ?? k.hedefId } : { tur: 'kisisel', konu };
    return { sessionId: k.sessionId, hedef, hesapId: k.hesapId };
  }

  #projeAdi(id: string): string | undefined {
    const projeler = this.#s.etkin()?.projeler;
    return projeler !== undefined && Object.hasOwn(projeler, id) ? projeler[id]?.ad : undefined;
  }

  #konular(): ReadonlyMap<string, string> {
    try { return this.#s.kisiselKonular?.() ?? new Map<string, string>(); } catch { return new Map<string, string>(); }
  }

  liste(): TerminalListeSonucu {
    if (this.#kayitAcik()) return { oturumlar: [] };
    const konular = this.#konular();
    const oturumlar = ofisOturumlari(this.#s.depo, { sinir: LISTE_SINIRI }, (id) => this.#projeAdi(id), (id) => konular.get(id));
    return {
      canliSayisi: this.canliSayisi,
      oturumlar: oturumlar.map((o) => {
        const c = this.#canli.get(o.termId);
        const canli = c !== undefined && !c.bitti;
        const sahne = canli ? this.#sahne.ozet(o.termId) : undefined;
        return { ...o, ...(sahne === undefined ? {} : { sahne }), ...(canli && c.uzaktan ? { uzaktan: true } : {}) };
      }),
    };
  }

  async disGecmis(p: TerminalDisGecmisParams): Promise<TerminalDisGecmisSonucu> {
    this.#kayitDenetle();
    const s = await this.#dogrula(p.hedef, p.hesapId);
    return { oturumlar: await this.#gecmisle(() => this.#s.gecmis.disGecmis(s.hedef, s.hesapId, p.sinir)) };
  }

  async #gecmisle<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof GecmisOkunamadiHatasi) throw new IpcHatasi('gecmis_okunamadi', e.message);
      throw e;
    }
  }

  /**
   * Akış yoksa kapanış DB'den bildirilir (DB'de güven reddi yok: bitti + kod). Kayıt modunda akışsız abone
   * `kayit_modu` alır: main kapanış özetinden durum çerçevesi üretmez, mod kapanınca panel yeniden abone olur.
   */
  abone(termId: string, baglanti: TerminalBaglantisi, sonSeq?: number): TerminalAboneSonucu {
    const sonuc = this.#s.akis.abone(termId, baglanti, sonSeq);
    if (sonuc.ok) return sonuc;
    this.#kayitDenetle();
    if (sonuc.kapanis !== undefined) return sonuc;
    let k: ReturnType<TerminalDepo['getir']>;
    try { k = this.#s.depo.getir(termId); } catch { return sonuc; }
    if (k?.durum === 'bitti') {
      return { ...sonuc, kapanis: { durum: 'bitti', ...(k.cikisKodu === null ? {} : { cikisKodu: k.cikisKodu }) } };
    }
    if (k?.durum === 'kesildi') return { ...sonuc, kapanis: { durum: 'kesildi' } };
    return sonuc;
  }

  onay(termId: string, baglantiNo: number, seq: number): { ok: boolean } {
    return { ok: this.#s.akis.onay(termId, baglantiNo, seq) };
  }

  yaz(termId: string, veri: string): { ok: boolean } {
    this.#kayitDenetle();
    this.#terminal(termId).pty.write(veri);
    this.#dinle((d) => d.girdi(termId, veri));
    return { ok: true };
  }

  boyut(termId: string, cols: number, rows: number): { ok: boolean } {
    this.#terminal(termId).pty.resize(cols, rows);
    return { ok: true };
  }

  /** Görsel: doğrulanmış 0600 dosyanın tırnaklı yolu Enter'sız bracketed paste ile yazılır (S16 §4). */
  async ekle(termId: string, ekId: string): Promise<{ ok: boolean }> {
    this.#kayitDenetle();
    const c = this.#terminal(termId);
    if (this.#s.ekBagla === undefined) throw new IpcHatasi('ek_gecersiz', 'Görsel ek kullanılamıyor');
    const yol = await this.#s.ekBagla(ekId, c.ekDizini);
    this.#kayitDenetle();
    if (KONTROL.test(yol) || c.bitti) throw new IpcHatasi('ek_gecersiz', 'Ek yolu kullanılamıyor');
    c.pty.write(`\x1b[200~'${yol.replaceAll("'", "'\\''")}'\x1b[201~`);
    return { ok: true };
  }

  kapat(termId: string): { ok: boolean } {
    const c = this.#canli.get(termId);
    if (c === undefined || c.bitti) return { ok: false };
    c.kapatildi = true;
    try { c.pty.kill(); } catch { return { ok: false }; }
    return { ok: true };
  }

  /**
   * Kanca olayı (kanca.terminalOlay): SessionStart hazır sinyali; /clear ya da /resume kimliği bellekte hemen,
   * DB'de doğrulanınca (Stop ya da çıkış) güncellenir. Her olay sahne özetine de işlenir.
   */
  kancaOlayi(termId: string, olay: TerminalKancaOlayi): void {
    const c = this.#canli.get(termId);
    if (c === undefined || c.bitti) return;
    if (olay.olay === 'SessionStart') {
      c.hazir = true;
      this.#oturum.oturumBasladi(c, olay.sessionId);
    }
    if (olay.olay === 'Stop') this.#oturum.durdu(c);
    const simdi = this.#saat();
    if (simdi - c.sonEtkinlik >= ETKINLIK_ARALIGI_MS) {
      c.sonEtkinlik = simdi;
      try { this.#s.depo.etkinlik(termId, simdi); } catch { this.#log('terminal etkinliği yazılamadı'); }
    }
    this.#sahne.olay(termId, olay);
    this.#s.akis.sahneGonder(termId, olay, c.hassasiyet);
  }

  #log(satir: string): void {
    this.#s.log?.(satir);
  }

  /** Dinleyici çağrısı; hatası yutulur. */
  #dinle(fn: (d: TerminalDinleyici) => void): void {
    const d = this.#s.dinleyici;
    if (d !== undefined) { try { fn(d); } catch { /* telefon durumu akışı bozmaz */ } }
  }

  async #ac(g: AcmaGirdisi): Promise<TerminalBaslatSonucu> {
    // Aynı termId'nin süren kapanışı (kimlik doğrulaması) yuvayı tutar: Sürdür oturum_mesgul almasın.
    await this.#kapanislar.get(g.termId);
    const c = await terminalAc({
      s: this.#s, saat: this.#saat, kayitDenetle: () => this.#kayitDenetle(), kayitAcik: () => this.#kayitAcik(), dizinSil: this.#dizinSil,
      temizlikBekle: async (termId) => { await this.#temizlikler.get(termId); },
      kaydet: (c) => {
        this.#canli.set(c.termId, c);
        c.pty.onExit((cikis) => { void this.#cikti(c, cikis.exitCode); });
      },
    }, g);
    return { termId: g.termId, sessionId: g.sessionId, uzaktan: c.uzaktan };
  }

  /** kosular/<termId> ve ek dizini silmesi kaydedilir; bitince kayıt düşer. Hata yutulur. */
  #dizinTemizle(c: CanliTerminal): Promise<void> {
    const silmeler = terminalDizinleri(c).map(dizin => this.#dizinSil(dizin).catch(() => undefined));
    const sil: Promise<void> = Promise.all(silmeler).then(() => undefined).finally(() => {
      if (this.#temizlikler.get(c.termId) === sil) this.#temizlikler.delete(c.termId);
    });
    this.#temizlikler.set(c.termId, sil);
    return sil;
  }

  /**
   * PTY çıkışı: SessionStart görülmeden, Kapat'a basılmadan ve en az GUVEN_REDDI_ESIK_MS yaşamış exit 1 → güven
   * reddi (S16: "No, exit"). Diğer her çıkış 'bitti' + kod. DB durumu hemen yazılır (liste ve sahne uzlaştırması
   * bitmiş terminali canlı saymaz); bekleyen oturum kimliği ardından doğrulanır, yuva o bitene dek tutulur.
   */
  async #cikti(c: CanliTerminal, cikisKodu: number): Promise<void> {
    if (c.bitti) return;
    c.bitti = true;
    if (this.#canli.get(c.termId) === c) this.#canli.delete(c.termId);
    this.#sahne.sil(c.termId);
    const guvenReddi = !c.hazir && cikisKodu === GUVEN_REDDI_KODU && !c.kapatildi
      && this.#saat() - c.acilis >= GUVEN_REDDI_ESIK_MS;
    const kapanis = this.#s.akis.kapanisaGec(
      c.termId, guvenReddi ? 'guvenReddi' : 'bitti', cikisKodu, this.#s.kapanisBeklemeMs ?? KAPANIS_BEKLEME_MS,
    );
    try { this.#s.depo.durumGuncelle(c.termId, 'bitti', cikisKodu, this.#saat()); } catch { this.#log('terminal durumu yazılamadı'); }
    this.#dinle((d) => d.kapandi(c.termId, guvenReddi ? 'guvenReddi' : 'bitti', c.kapatildi));
    const sil = this.#dizinTemizle(c);
    try { c.bag.temizle(); } catch { /* token zaten yok */ }
    // Yuva doğrulama bitene dek tutulur: aynı kimlik bu arada ikinci PTY'de açılmaz.
    const dogrulama: Promise<void> = this.#kapanisDogrula(c, this.#s.cikisDogrulamaMs ?? CIKIS_DOGRULAMA_MS).finally(() => {
      c.birak();
      if (this.#kapanislar.get(c.termId) === dogrulama) this.#kapanislar.delete(c.termId);
      this.#s.yuvaBirakildi?.();
    });
    this.#kapanislar.set(c.termId, dogrulama);
    await Promise.all([sil, kapanis, dogrulama]);
  }

  /** Bekleyen kimlik en çok `ms` doğrulanır; süre aşılırsa bekleyen kimlik düşer, geç sonuç DB'ye yazılmaz. */
  async #kapanisDogrula(c: CanliTerminal, ms: number): Promise<void> {
    if (!(await sinirli(this.#oturum.kapanista(c), ms))) c.bekleyenSessionId = undefined;
  }

  /**
   * Host kapanışı: PTY'ler sonlandırılır, bekleyen /clear kimliği kısa süre doğrulanır (Sürdür eski konuşmayı
   * açmasın), kayıtlar kesildi olur, yuva/token/dizin temizlenir.
   */
  async hepsiniKapat(): Promise<void> {
    const hepsi = [...this.#canli.values()];
    this.#canli.clear();
    for (const c of hepsi) {
      c.bitti = true;
      this.#sahne.sil(c.termId);
      try { c.pty.kill(); } catch { /* süreç zaten yok */ }
      try { c.bag.temizle(); } catch { /* token zaten yok */ }
    }
    await Promise.all(hepsi.map((c) => this.#kapanisDogrula(c, this.#s.kapanisDogrulamaMs ?? KAPANIS_DOGRULAMA_MS)));
    for (const c of hepsi) {
      c.birak();
      // Telefona bildirilmedi işareti: sonraki açılışta acilistaKesilen'e sayılır (kesilme push'u).
      try { this.#s.depo.durumGuncelle(c.termId, 'kesildi', HOST_KAPANISI_KODU, this.#saat()); } catch { this.#log('terminal durumu yazılamadı'); }
    }
    this.#s.akis.hepsiniKaldir();
    await Promise.all([
      ...hepsi.map((c) => this.#dizinTemizle(c)),
      sinirli(Promise.all(this.#kapanislar.values()).then(() => undefined), this.#s.kapanisDogrulamaMs ?? KAPANIS_DOGRULAMA_MS),
    ]);
  }
}
