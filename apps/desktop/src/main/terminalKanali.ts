// Gömülü terminal kanalı (S16 §7): host'a ikinci `ui` HostVekili bağlantısı açar,
// `terminal.*` RPC'lerini bu soketten geçirir. Veri çerçevesi yalnız abonelik sahibine, sahipli durum
// sahibine ve ana pencereye, içeriksiz sahne ve sahipsiz durum çerçevesi (`terminal.izle`) iki yetkili
// pencereye (ana + ayrık terminal penceresi) gider; eski `modRev` çerçeveleri atılır.
import type { WebContents } from 'electron';
import {
  type TerminalCercevesi,
  TerminalAboneParamsSemasi,
  TerminalAboneSonucuSemasi,
  TerminalBirakParamsSemasi,
  TerminalCercevesiSemasi,
  TerminalOnayParamsSemasi,
  type Metod,
  type TerminalAboneParams,
  type TerminalKancaOlayi,
} from '@ofis/contracts';
import { KANALLAR, type BaglantiDurumu, type CagriSonucu } from '../ortak/kopru.js';
import { ModRevBekcisi } from '../ortak/modRevBekcisi.js';
import { HostVekili, VekilHatasi, type VekilYaniti } from './hostVekili.js';
import { gondericiIzinliMi, type IzinliKaynak } from './kopruDogrulama.js';

const YETKISIZ: CagriSonucu = { ok: false, hata: { kod: 'yetkisiz', mesaj: 'Çağıran çerçeve izinli değil' } };
const BAYAT_YANIT: CagriSonucu = { ok: false, hata: { kod: 'yanit_bayat', mesaj: 'Kayıt modu değişti' } };

export interface TerminalVekiliYuzu {
  readonly durum: BaglantiDurumu;
  baslat(): void;
  kapat(): void;
  yenidenBaglan(): void;
  cagir(method: Metod, params?: unknown): Promise<VekilYaniti>;
  durumDinle(fn: (d: BaglantiDurumu) => void): () => void;
  mainCercevesiDinle(fn: (cerceve: Record<string, unknown>) => void): () => void;
}

/** Bekleyen (izin/girdi) sahne olaylarını içeriksiz bildirime çeviren gözlemci. */
export interface TerminalBekleyenGozlemcisi {
  olay(termId: string, olay: TerminalKancaOlayi['olay']): void;
}

export type TerminalKanaliSecenekleri = {
  hedef: () => WebContents | null;
  /** Ayrık terminal penceresi; ana pencereyle aynı terminal yetkisini taşır. */
  terminalHedef?: () => WebContents | null;
  izinli: IzinliKaynak;
  bekleyen?: TerminalBekleyenGozlemcisi;
} & (
  | { vekili: TerminalVekiliYuzu }
  | { soketYolu: string; tokenYolu: string }
);

interface SahipKaydi {
  readonly wc: WebContents;
  readonly wcId: number;
  readonly kayitNo: number;
  /** Pencereye iletilen son `terminal.veri` seq'i; soket yenilenince buradan devam edilir. */
  sonSeq: number;
  nesil: number | null;
  /** Host aboneliği doğruladı mı; yalnız doğrulanmış kayıt soket yenilenince yeniden abone edilir. */
  kesin: boolean;
}

export class TerminalKanali {
  readonly #vekili: TerminalVekiliYuzu;
  readonly #hedef: () => WebContents | null;
  readonly #terminalHedef: () => WebContents | null;
  readonly #izinli: IzinliKaynak;
  readonly #bekleyen: TerminalBekleyenGozlemcisi | undefined;
  readonly #modRev = new ModRevBekcisi();
  readonly #sahipler = new Map<string, SahipKaydi>();
  // Soket koptuğunda doğrulanmış sahipler; yeniden bağlanınca sessizce yeniden abone edilir.
  readonly #yenidenAbone = new Map<string, SahipKaydi>();
  readonly #izlenen = new WeakSet<WebContents>();
  readonly #acikAboneler = new Map<number, number>();
  // Ayrık pencere kapanınca/yenilenince yalnız o pencerenin uçuştaki abonelikleri geçersizleşir.
  readonly #pencereNesli = new Map<number, number>();
  readonly #birakCerceve: () => void;
  readonly #birakDurum: () => void;
  #kayitSayaci = 0;
  #temizlikNesli = 0;
  #bagliydi = false;
  #kapali = false;

  constructor(sec: TerminalKanaliSecenekleri) {
    this.#hedef = sec.hedef;
    this.#terminalHedef = sec.terminalHedef ?? (() => null);
    this.#izinli = sec.izinli;
    this.#bekleyen = sec.bekleyen;
    this.#vekili = 'vekili' in sec
      ? sec.vekili
      : new HostVekili({ soketYolu: sec.soketYolu, tokenYolu: sec.tokenYolu });
    this.#birakCerceve = this.#vekili.mainCercevesiDinle((ham) => this.#cerceveIsle(ham));
    this.#birakDurum = this.#vekili.durumDinle((d) => this.#durumIsle(d));
  }

  baslat(): void {
    if (!this.#kapali) this.#vekili.baslat();
  }

  /** Ana vekil bağlandığında ya da sistem uyandığında kopuk/hatalı terminal soketini hemen dener. */
  baglanmayaCalis(): void {
    const d = this.#vekili.durum.durum;
    if (!this.#kapali && (d === 'kopuk' || d === 'hata')) this.#vekili.yenidenBaglan();
  }

  yenidenBaglan(): void {
    if (this.#kapali) return;
    this.#vekili.yenidenBaglan();
  }

  /** Ana kanaldan gelen güncel kayıt modu revizyonunu terminal bekçisine işler. */
  modRevGoruldu(modRev: number): void {
    this.#modRev.kabulEt(modRev);
  }

  kapat(): void {
    if (this.#kapali) return;
    this.#kapali = true;
    this.#birakCerceve();
    this.#birakDurum();
    this.#sahipler.clear();
    this.#yenidenAbone.clear();
    this.#acikAboneler.clear();
    this.#modRev.sifirla();
    this.#vekili.kapat();
  }

  async cagir(gonderen: WebContents, method: Metod, params: unknown): Promise<CagriSonucu> {
    if (this.#kapali) return { ok: false, hata: { kod: 'baglanti_yok', mesaj: 'Terminal kanalı kapalı' } };
    if (!this.#yetkiliMi(gonderen)) return YETKISIZ;

    if (method === 'terminal.onay') {
      const onay = TerminalOnayParamsSemasi.safeParse(params);
      if (!onay.success) return { ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Terminal onay isteği geçersiz' } };
      const sahip = this.#sahipler.get(onay.data.termId);
      if (sahip === undefined || sahip.wc !== gonderen) {
        return { ok: false, hata: { kod: 'yetkisiz', mesaj: 'Bu terminalin abonelik sahibi değil' } };
      }
      return this.#vekilCagir('terminal.onay', onay.data);
    }

    if (method === 'terminal.abone') {
      const istek = TerminalAboneParamsSemasi.safeParse(params);
      if (!istek.success) return { ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Terminal abonelik isteği geçersiz' } };
      return this.#aboneCagir(gonderen, istek.data);
    }

    if (method === 'terminal.birak') {
      const istek = TerminalBirakParamsSemasi.safeParse(params);
      if (!istek.success) return { ok: false, hata: { kod: 'gecersiz_istek', mesaj: 'Terminal bırakma isteği geçersiz' } };
      const { termId } = istek.data;
      const sahip = this.#sahipler.get(termId) ?? this.#yenidenAbone.get(termId);
      const modRev = Math.max(0, this.#modRev.guncelRev);
      if (sahip === undefined) return { ok: true, result: { ok: false }, modRev };
      if (sahip.wc !== gonderen) return YETKISIZ;
      this.#sahipler.delete(termId);
      this.#yenidenAbone.delete(termId);
      if (this.#vekili.durum.durum !== 'bagli') return { ok: true, result: { ok: true }, modRev };
      return this.#vekilCagir(method, istek.data);
    }

    return this.#vekilCagir(method, params);
  }

  /** `otomatik`: soket yenilemesinden gelen abonelik; yanıt beklenirken soket yine koparsa sıradaki bağlanmada tekrar denenir. */
  async #aboneCagir(gonderen: WebContents, params: TerminalAboneParams, otomatik = false): Promise<CagriSonucu> {
    const { termId } = params;
    const wcId = gonderen.id;
    this.#pencereIzle(gonderen);
    this.#yenidenAbone.delete(termId);
    const onceki = this.#sahipler.get(termId);
    const kayitNo = ++this.#kayitSayaci;
    const nesil = this.#temizlikNesli;
    const pencereNesli = this.#pencereNesli.get(wcId) ?? 0;
    // Yanıtla aynı okuma diliminde gelen ilk yeniden-oynatma çerçevelerini kaçırmamak için önce kaydet.
    const kayit: SahipKaydi = { wc: gonderen, wcId, kayitNo, sonSeq: params.sonSeq ?? 0, nesil: null, kesin: otomatik };
    this.#sahipler.set(termId, kayit);
    this.#acikAboneler.set(wcId, (this.#acikAboneler.get(wcId) ?? 0) + 1);

    let sonuc: CagriSonucu;
    try {
      sonuc = await this.#vekilCagir('terminal.abone', params);
    } finally {
      const kalan = (this.#acikAboneler.get(wcId) ?? 1) - 1;
      if (kalan <= 0) this.#acikAboneler.delete(wcId);
      else this.#acikAboneler.set(wcId, kalan);
    }

    const pencereGecersiz = (this.#pencereNesli.get(wcId) ?? 0) !== pencereNesli;
    const gecersizlesti = nesil !== this.#temizlikNesli || pencereGecersiz || !this.#yetkiliMi(gonderen);
    if (gecersizlesti) {
      const simdiki = this.#sahipler.get(termId);
      if (simdiki?.kayitNo === kayitNo) this.#sahipler.delete(termId);
      if (sonuc.ok && !this.#kapali) {
        // Yalnız ayrık pencere gittiyse soketi koparmadan bu aboneliği bırak; ana paneller etkilenmez.
        // Bu arada başka pencere aynı terminale abone olduysa host aboneliği artık onundur, bırakılmaz.
        if (pencereGecersiz && nesil === this.#temizlikNesli) {
          if (simdiki === undefined || simdiki.kayitNo === kayitNo) void this.#vekilCagir('terminal.birak', { termId });
        } else {
          this.#vekili.yenidenBaglan();
        }
      }
      return YETKISIZ;
    }

    const aboneSonucu = sonuc.ok ? TerminalAboneSonucuSemasi.safeParse(sonuc.result) : null;
    if (!sonuc.ok || aboneSonucu === null || !aboneSonucu.success || !aboneSonucu.data.ok) {
      if (this.#sahipler.get(termId)?.kayitNo === kayitNo) {
        if (onceki !== undefined && onceki.wc === gonderen && !onceki.wc.isDestroyed()) {
          this.#sahipler.set(termId, onceki);
        } else {
          this.#sahipler.delete(termId);
          if (sonuc === BAYAT_YANIT) void this.#vekilCagir('terminal.birak', { termId });
        }
      }
    } else {
      kayit.kesin = true;
      kayit.nesil ??= aboneSonucu.data.nesil;
    }
    return sonuc;
  }

  /** Soket yenilenince doğrulanmış sahipleri son iletilen seq'ten yeniden abone eder (renderer habersiz). */
  #yenidenAboneOl(): void {
    const liste = [...this.#yenidenAbone];
    this.#yenidenAbone.clear();
    for (const [termId, eski] of liste) {
      if (!this.#yetkiliMi(eski.wc) || this.#sahipler.has(termId)) continue;
      void this.#aboneCagir(eski.wc, { termId, sonSeq: eski.sonSeq }, true).then((sonuc) => {
        // Terminal kapandıysa host'un kapanış özeti, tanımıyorsa (host yeniden başladı) kesildi bildirilir. Kayıt
        // modunda host kayit_modu döner (sonuc.ok false): durum çerçevesi üretilmez. Çerçeve yanıtın modRev'ini taşır.
        const veri = sonuc.ok ? TerminalAboneSonucuSemasi.safeParse(sonuc.result).data : undefined;
        if (!sonuc.ok || veri?.ok !== false || this.#sahipler.has(termId)) return;
        const { kapanis } = veri;
        const cerceve: TerminalCercevesi = {
          tur: 'terminal.durum', termId, nesil: Math.max(veri.nesil, eski.nesil ?? 0), durum: kapanis?.durum ?? 'kesildi',
          ...(kapanis?.cikisKodu === undefined ? {} : { cikisKodu: kapanis.cikisKodu }),
          ...(sonuc.modRev === undefined ? {} : { modRev: sonuc.modRev }),
        };
        this.#pencereyeGonder(eski.wc, cerceve);
        this.#anayaYansit(eski.wc, cerceve);
      });
    }
  }

  async #vekilCagir(method: Metod, params: unknown): Promise<CagriSonucu> {
    try {
      const { result, modRev } = await this.#vekili.cagir(method, params);
      if (!this.#modRev.kabulEt(modRev)) return BAYAT_YANIT;
      return { ok: true, result, modRev };
    } catch (hata) {
      if (hata instanceof VekilHatasi) {
        if (hata.modRev !== undefined && !this.#modRev.kabulEt(hata.modRev)) return BAYAT_YANIT;
        return {
          ok: false,
          hata: { kod: hata.kod, mesaj: hata.message },
          ...(hata.modRev !== undefined ? { modRev: hata.modRev } : {}),
        };
      }
      return { ok: false, hata: { kod: 'ic_hata', mesaj: 'İç hata' } };
    }
  }

  /** Ana pencere ya da ayrık terminal penceresi, yaşıyorsa. */
  #yetkiliMi(wc: WebContents): boolean {
    if (wc.isDestroyed()) return false;
    return wc === this.#hedef() || wc === this.#terminalHedef();
  }

  #pencereIzle(wc: WebContents): void {
    if (this.#izlenen.has(wc)) return;
    this.#izlenen.add(wc);
    // Rol izlemeye başlarken saptanır: kapanış anında pencere başvurusu çoktan bırakılmış olabilir.
    const ayrik = wc !== this.#hedef() && wc === this.#terminalHedef();
    const temizle = (): void => (ayrik ? this.#ayrikTemizle(wc) : this.#pencereTemizle(wc));
    wc.once('destroyed', temizle);
    wc.on('did-start-navigation', (ayrinti) => {
      if (ayrinti.isMainFrame && !ayrinti.isSameDocument) temizle();
    });
  }

  /**
   * Ayrık pencere kapanınca/yenilenince yalnız onun abonelikleri bırakılır; soket kopmaz, ana pencerenin
   * panelleri ve modRev bekçisi yerinde kalır. Uçuştaki abonelikler pencere nesliyle geçersizleşir.
   */
  #ayrikTemizle(wc: WebContents): void {
    const wcId = wc.id;
    this.#pencereNesli.set(wcId, (this.#pencereNesli.get(wcId) ?? 0) + 1);
    const birakilacak: string[] = [];
    for (const [termId, kayit] of this.#sahipler) {
      if (kayit.wc === wc || kayit.wcId === wcId) {
        this.#sahipler.delete(termId);
        if (kayit.kesin) birakilacak.push(termId);
      }
    }
    for (const [termId, kayit] of this.#yenidenAbone) {
      if (kayit.wc === wc || kayit.wcId === wcId) this.#yenidenAbone.delete(termId);
    }
    if (this.#kapali || this.#vekili.durum.durum !== 'bagli') return;
    for (const termId of birakilacak) void this.#vekilCagir('terminal.birak', { termId });
  }

  #pencereTemizle(wc: WebContents): void {
    const wcId = wc.id;
    let kaldirildi = false;
    for (const [termId, kayit] of this.#sahipler) {
      if (kayit.wc === wc || kayit.wcId === wcId) {
        this.#sahipler.delete(termId);
        kaldirildi = true;
      }
    }
    // Yeni sayfa abone olmadan eski sayfanın terminallerini almamalı.
    for (const [termId, kayit] of this.#yenidenAbone) {
      if (kayit.wc === wc || kayit.wcId === wcId) this.#yenidenAbone.delete(termId);
    }
    const bekleyenVar = (this.#acikAboneler.get(wcId) ?? 0) > 0;
    if (!kaldirildi && !bekleyenVar) return;
    this.#temizlikNesli += 1;
    this.#modRev.sifirla();
    // Pencere yenilenince soketi kapatıp bütün abonelikleri bırak.
    if (!this.#kapali) this.#vekili.yenidenBaglan();
  }

  #durumIsle(durum: BaglantiDurumu): void {
    if (durum.durum === 'bagli') {
      this.#bagliydi = true;
      this.#yenidenAboneOl();
      // Bağlantı başına sahne ve sahipsiz durum yayını; aboneliklerden sonra istenir ki çift durum gelmesin.
      if (!this.#kapali) void this.#vekilCagir('terminal.izle', {});
      return;
    }
    if (!this.#bagliydi) return;
    this.#bagliydi = false;
    // Host abonelikleri bağlantıyla düştü; doğrulanmışlar yeniden bağlanınca geri alınır.
    for (const [termId, kayit] of this.#sahipler) if (kayit.kesin) this.#yenidenAbone.set(termId, kayit);
    this.#sahipler.clear();
    this.#modRev.sifirla();
  }

  #cerceveIsle(ham: Record<string, unknown>): void {
    if (this.#kapali) return;
    const cozum = TerminalCercevesiSemasi.safeParse(ham);
    if (!cozum.success) return;
    const cerceve = cozum.data;
    if (cerceve.modRev !== undefined && !this.#modRev.kabulEt(cerceve.modRev)) return;
    if (cerceve.tur === 'terminal.sahne') {
      // İçeriksiz sahne karesi abonelikten bağımsız; sekmesi kapalı terminal de sahnede güncel kalır.
      this.#bekleyen?.olay(cerceve.termId, cerceve.olay.olay);
      this.#yetkililereGonder(cerceve);
      return;
    }
    const sahip = this.#sahipler.get(cerceve.termId);
    if (sahip === undefined) {
      // Abonesiz terminalin durumu sahnenin uzlaştırması için; veri asla sahipsiz gitmez.
      if (cerceve.tur === 'terminal.durum') this.#yetkililereGonder(cerceve);
      return;
    }
    if (sahip.nesil !== null && cerceve.nesil < sahip.nesil) return;
    if (sahip.nesil !== null && cerceve.nesil > sahip.nesil) sahip.sonSeq = 0;
    sahip.nesil = cerceve.nesil;
    if (this.#pencereyeGonder(sahip.wc, cerceve) && cerceve.tur === 'terminal.veri') sahip.sonSeq = cerceve.seq;
    if (cerceve.tur === 'terminal.durum') this.#anayaYansit(sahip.wc, cerceve);
  }

  /** Ayrık pencerenin terminal durumu ana pencerenin sahnesine de gider; veri gitmez. */
  #anayaYansit(sahip: WebContents, cerceve: TerminalCercevesi): void {
    const ana = this.#hedef();
    if (ana !== null && ana !== sahip && sahip === this.#terminalHedef()) this.#pencereyeGonder(ana, cerceve);
  }

  #yetkililereGonder(cerceve: TerminalCercevesi): void {
    for (const wc of [this.#hedef(), this.#terminalHedef()]) {
      if (wc !== null) this.#pencereyeGonder(wc, cerceve);
    }
  }

  /** Yalnız yetkili (ana ya da ayrık), yaşayan ve izinli kaynaktaki pencereye iletir. */
  #pencereyeGonder(wc: WebContents, cerceve: TerminalCercevesi): boolean {
    if (!this.#yetkiliMi(wc)) return false;
    if (!gondericiIzinliMi(wc.mainFrame?.url, this.#izinli)) return false;
    wc.send(KANALLAR.terminal, cerceve);
    return true;
  }
}
