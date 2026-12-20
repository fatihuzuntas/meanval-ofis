// Çekirdek modülleri birbirine bağlayan istemci: depo, röle WS/HTTP, giden kutusu, gelen işleyici, durum.
// React'ten bağımsızdır; bileşenler CepBaglami üzerinden kullanır.
import {
  kimlikUret, RoleDurumYanitiSemasi, ROLE_YOLLARI, TamamYanitiSemasi, ZarfGonderYanitiSemasi, ZarflarYanitiSemasi,
  type IsDurdurYuku, type RoleCercevesi, type SoruKaynak, type TelYuk, type TerminalTusu,
} from '@ofis/mobil-protokol';
import { onbellekAnahtariHazirla } from '../cekirdek/anahtarlar.js';
import type { CepDepo, GidenKayit } from '../cekirdek/depo.js';
import { BOS_ANLIK, DurumDeposu, fotoIlerlet, SON_DURUMLAR, gidenKaydiUygula, islemKaydiEkle, isYanitiEkle, type BaglantiDurumu, type CepAnlik } from '../cekirdek/durum.js';
import { ekliIsPlani, fotoIlerlemesiniOnar, fotoOzeti, type FotoPlani, type GonderilecekFoto } from '../cekirdek/fotoGonder.js';
import { GidenKutusu, httpZamanAsimiMs } from '../cekirdek/gidenKutusu.js';
import { GelenIsleyici } from '../cekirdek/isleyici.js';
import { masaGorduAlani, masaYanitiEkle, terminalGorunurMu, yerelKayitGorunurMu } from '../cekirdek/masaIsleri.js';
import { kaliciDilimYaz, kaliciDurumYukle, SifreliOnbellek } from '../cekirdek/onbellek.js';
import { arkaPlanEsitle, ertelemeleriYenidenDene, hatirlatmaEylemiGonder, pushAbone, type PushYoneticisi } from '../cekirdek/push.js';
import { RoleHttp, RoleWs, roleHatasiMi, type FetchFn, type WsDurumu, type WsFabrikasi, type Zamanlayici } from '../cekirdek/roleIstemci.js';
import { TerminalEkranDeposu } from '../cekirdek/terminalEkran.js';
import { YoneticiGonderici } from '../cekirdek/yoneticiGonder.js';
import { yukGonder, type GondericiBaglami, type KartGirdisi } from '../cekirdek/yukGonderici.js';
import { butceAl, SORU_GECMISI_EN_COK, SoruGecmisiSemasi, soruSor, type SoruButcesi, type SoruKaydi, type SoruMesaji, type SoruSonucu } from '../cekirdek/soru.js';

/** Görev düzenleme alanları: yalnız değişenler; `not`/`vadeGun` null temizler, `tamamlandi: false` geri alır. */
export type GorevAlanlari = Omit<Extract<TelYuk, { tur: 'gorev.guncelle' }>, 'tur' | 'islemId' | 'gorevId'>;
export type CepOrtami = {
  depo: CepDepo;
  fetch: FetchFn;
  wsFabrikasi: WsFabrikasi;
  zaman: Zamanlayici;
  saat: () => number;
  /** Röle kökü (üretimde sayfa kökeni). */
  kok: string;
  swKaydi?: () => Promise<ServiceWorkerRegistration | null>;
};

const TIK_MS = 5_000;
const HTTP_YOKLAMA_MS = 60_000;

function baglantiDurumu(d: WsDurumu): BaglantiDurumu {
  if (d === 'dogrulaniyor') return 'baglaniyor';
  return d;
}

export class CepIstemcisi {
  readonly durum = new DurumDeposu();
  readonly ekran = new TerminalEkranDeposu();
  readonly http: RoleHttp;
  readonly giden: GidenKutusu;
  /** Yönetici (kök) komutu onay/ret ve anahtar gönderimi. */
  readonly yonetici: YoneticiGonderici;
  private readonly gonderici: GondericiBaglami;
  private onbellek: SifreliOnbellek | null = null;
  private isleyici: GelenIsleyici | null = null;
  private ws: RoleWs | null = null;
  private tikId: unknown = null;
  private sonHttpYoklama = 0;
  private esitlendi = false;
  /** Eşzamanlı baslat/durdur çağrılarında yalnız sonuncusu bağlanır. */
  private nesil = 0;

  constructor(private readonly o: CepOrtami) {
    this.http = new RoleHttp(o.kok, o.fetch, o.saat, async () => {
      const [a, e] = await Promise.all([o.depo.anahtarlarAl(), o.depo.eslemeAl()]);
      return a === null || e === null ? null : { cihazId: e.cihazId, edGizli: a.e.gizli };
    });
    this.giden = new GidenKutusu({
      depo: o.depo,
      saat: o.saat,
      isTtlSaat: () => this.durum.anlik().bugun?.isTtlSaat ?? 72,
      tasiyici: {
        wsGonder: (zarf) => this.ws?.gonder({ t: 'zarf', zarf }) ?? false,
        httpGonder: async (zarf) => {
          await this.http.json('POST', ROLE_YOLLARI.zarf, ZarfGonderYanitiSemasi, { govde: zarf, signal: AbortSignal.timeout(httpZamanAsimiMs(zarf)) });
        },
      },
      olay: (k) => this.gidenOlayi(k),
    });
    this.gonderici = {
      durum: this.durum, giden: this.giden, saat: o.saat, islerYaz: () => this.islerYaz(), wsAcikMi: () => this.ws?.acikMi() === true, swKaydi: o.swKaydi,
    };
    this.yonetici = new YoneticiGonderici({ depo: o.depo, saat: o.saat, gonder: (yuk) => this.yukGonder(yuk) });
  }

  /** Depodan eşleme ve önbelleği yükler; eşleme etkinse röleye bağlanır. */
  async baslat(): Promise<void> {
    this.durdur();
    const nesil = this.nesil;
    const [e, a, b] = await Promise.all([this.o.depo.eslemeAl(), this.o.depo.anahtarlarAl(), this.o.depo.bekleyenEslemeAl()]);
    if (nesil !== this.nesil) return;
    // SAS onayı bekleyen yeni eşleme varken eşleme ekranı sürer; eski eşlemeyle bağlanılmaz.
    if (b !== null) {
      this.durum.guncelle(() => ({ ...BOS_ANLIK, hazir: true, eslesme: 'bekliyor' }));
      return;
    }
    if (e === null || a === null) {
      this.durum.guncelle(() => ({ ...BOS_ANLIK, hazir: true, eslesme: 'yok' }));
      return;
    }
    const onbellek = new SifreliOnbellek(this.o.depo, await onbellekAnahtariHazirla(this.o.depo), () => this.anlik().masa);
    this.onbellek = onbellek;
    this.isleyici = new GelenIsleyici({ depo: this.o.depo, durum: this.durum, onbellek, giden: this.giden, saat: this.o.saat, ekran: this.ekran });
    const [kalici, pushDurumu] = await Promise.all([kaliciDurumYukle(onbellek), this.o.depo.pushDurumuAl()]);
    const fotoKayitlari = kalici.isler?.some((k) => k.foto !== undefined) ? await this.giden.liste() : [];
    if (nesil !== this.nesil) return;
    this.durum.guncelle(() => fotoIlerlemesiniOnar({ ...BOS_ANLIK, ...kalici, pushDurumu, hazir: true, eslesme: e.durum }, fotoKayitlari));
    if (e.durum !== 'etkin') return;
    this.ws = new RoleWs(
      this.o.kok,
      this.o.wsFabrikasi,
      { cihazId: e.cihazId, edGizli: a.e.gizli },
      { durum: (d) => this.wsDurumu(d), cerceve: (c) => void this.cerceve(c) },
      this.o.zaman,
    );
    this.ws.baslat();
    this.tikPlanla();
    void this.gideniDene().catch(() => undefined);
    void this.giden.temizle();
    void this.o.depo.tekrar.temizle(this.o.saat());
  }

  durdur(): void {
    this.nesil += 1;
    this.ws?.durdur();
    this.ws = null;
    if (this.tikId !== null) this.o.zaman.clearTimeout(this.tikId);
    this.tikId = null;
    this.esitlendi = false;
  }

  /** Sayfa öne geldi: hemen bağlan ve kuyruğu boşalt. */
  onPlana = (): void => {
    this.ws?.simdiBaglan();
    if (this.ws === null) return;
    void this.gideniDene().catch(() => undefined);
    void this.httpYokla(this.ws.acikMi() !== true).catch(() => undefined);
  };

  private async gideniDene(): Promise<void> {
    const bekliyor = await ertelemeleriYenidenDene({ depo: this.o.depo, http: this.http, giden: this.giden, saat: this.o.saat });
    if (bekliyor && this.o.swKaydi !== undefined) await arkaPlanEsitle(await this.o.swKaydi());
    await this.giden.bosalt(true);
    await this.fotoOnar();
  }

  /** Worker'ın (Background Sync) gönderdiği parçalar sayfa durumuna yansısın. */
  private async fotoOnar(): Promise<void> {
    const onceki = this.anlik();
    if (!onceki.isler.some((k) => k.foto !== undefined && !k.foto.hata && k.foto.giden < k.foto.parca)) return;
    const kayitlar = await this.giden.liste();
    this.durum.guncelle((a) => fotoIlerlemesiniOnar(a, kayitlar, onceki));
    if (this.anlik() !== onceki) await this.islerYaz();
  }

  private tikPlanla(): void {
    this.tikId = this.o.zaman.setTimeout(() => {
      void this.tik().finally(() => {
        if (this.ws !== null) this.tikPlanla();
      });
    }, TIK_MS);
  }

  private async tik(): Promise<void> {
    await this.giden.bosalt().then(() => this.fotoOnar()).catch(() => undefined);
    const simdi = this.o.saat();
    if (simdi - this.sonHttpYoklama >= HTTP_YOKLAMA_MS) {
      this.sonHttpYoklama = simdi;
      await this.httpYokla(this.ws?.acikMi() !== true).catch(() => undefined);
    }
  }

  private wsDurumu(d: WsDurumu): void {
    this.durum.guncelle((a) => {
      const baglanti = baglantiDurumu(d);
      const mac = d === 'canli' ? a.mac : { ...a.mac, cevrimici: false };
      return { ...a, baglanti, mac, eslesme: d === 'iptal' ? 'iptal' : a.eslesme };
    });
  }

  private macDurumu(cevrimici: boolean, sonGorulme: number | null): void {
    this.durum.guncelle((a) => ({ ...a, mac: { cevrimici, sonGorulme: sonGorulme ?? a.mac.sonGorulme } }));
  }

  private async cerceve(c: RoleCercevesi): Promise<void> {
    switch (c.t) {
      case 'hazir':
        this.macDurumu(c.karsi.cevrimici, c.karsi.sonGorulme);
        await this.giden.bosalt(true).catch(() => undefined);
        this.ws?.gonder({ t: 'bekleyenler', en: 200 });
        if (!this.esitlendi) {
          this.esitlendi = true;
          await this.esitle().catch(() => undefined);
        }
        return;
      case 'karsi':
        this.macDurumu(c.cevrimici, c.sonGorulme);
        return;
      case 'zarf': {
        const s = await this.isleyici?.isle(c.zarf);
        if (s?.teslimId !== null && s?.teslimId !== undefined) this.ws?.gonder({ t: 'teslim', idler: [s.teslimId] });
        return;
      }
      case 'alindi':
        await this.giden.alindi(c.id);
        return;
      case 'bekleyen.bitti':
        if (c.kalan > 0) this.ws?.gonder({ t: 'bekleyenler', en: 200 });
        return;
      case 'suresi_doldu':
        await this.giden.suresiDoldu(c.idler);
        return;
      case 'hata':
        if (c.id !== undefined) await this.giden.hata(c.id, c.kod);
        if (c.kod === 'cihaz_iptal') this.durum.guncelle((a) => ({ ...a, eslesme: 'iptal' }));
        return;
      default:
        return;
    }
  }

  /** WS yokken HTTP yedek: Mac varlığı ve bekleyen zarflar. */
  async httpYokla(zarflariAl = true): Promise<void> {
    const nesil = this.nesil;
    const d = await this.http.json('GET', ROLE_YOLLARI.durum, RoleDurumYanitiSemasi);
    if (nesil !== this.nesil) return;
    if (zarflariAl) this.macDurumu(d.macCevrimici, d.macSonGorulme);
    // Plan rölede durur: Bugün paketi push yenilenmeden önce gönderilmiş olabilir, bitiş röleden alınır.
    this.durum.guncelle((a) =>
      a.bugun === null || a.bugun.pushPlaniBitis === d.pushPlaniBitis ? a : { ...a, bugun: { ...a.bugun, pushPlaniBitis: d.pushPlaniBitis } },
    );
    await this.pushDurumuYaz(d.pushDurumu);
    if (!zarflariAl || d.bekleyenMt === 0 || this.isleyici === null) return;
    const { zarflar } = await this.http.json('GET', `${ROLE_YOLLARI.zarflar}?en=100`, ZarflarYanitiSemasi);
    const idler: string[] = [];
    for (const z of zarflar) {
      const s = await this.isleyici.isle(z);
      if (s.teslimId !== null) idler.push(s.teslimId);
    }
    if (idler.length > 0) await this.http.json('POST', ROLE_YOLLARI.teslim, TamamYanitiSemasi, { govde: { idler } });
  }

  private gidenOlayi(k: GidenKayit): Promise<void> | void {
    if (k.tur === 'terminal.ekran.iste') return; // işlem kaydı yok: 2 sn'lik istek kayıtları ve önbelleği yormasın
    if (k.tur === 'is.ek') {
      const onceki = this.anlik();
      this.durum.guncelle((a) => fotoIlerlet(a, k.sahip, k.durum));
      if (k.durum === 'kapandi' || this.anlik() !== onceki) return this.islerYaz().catch(() => undefined);
      return;
    }
    this.durum.guncelle((a) => gidenKaydiUygula(a, k, this.o.saat()));
    void this.islerYaz().catch(() => undefined);
  }

  private async islerYaz(): Promise<void> {
    if (this.onbellek !== null) await kaliciDilimYaz(this.onbellek, this.durum.anlik(), 'isler');
  }

  private yukGonder(yuk: TelYuk, kart?: KartGirdisi, plan?: FotoPlani, sahip?: string): Promise<string> {
    return yukGonder(this.gonderici, yuk, kart, plan, sahip);
  }

  async isGonder(g: { metin: string; projeId?: string; calisanId?: string; kisiselKonu?: string; kaynak: 'elle' | 'soru'; fotolar?: readonly GonderilecekFoto[] }): Promise<string> {
    const islemId = kimlikUret();
    const plan = ekliIsPlani(g.fotolar, this.anlik().kayit.acik);
    const ek = {
      ...(g.projeId === undefined ? {} : { projeId: g.projeId }), ...(g.calisanId === undefined ? {} : { calisanId: g.calisanId }),
      ...(g.kisiselKonu === undefined ? {} : { kisiselKonu: g.kisiselKonu }),
    };
    const metin = g.metin.trim();
    const kart = { metin, ...ek, ...(plan === undefined ? {} : { foto: fotoOzeti(plan, islemId) }) };
    return this.yukGonder({ tur: 'is.gonder', islemId, metin, kaynak: g.kaynak, ...ek }, kart, plan);
  }

  /** Yalnız telefondaki listeden kaldırır (Mac'e bir şey gitmez); süren kart kaldırılmaz. */
  isKartlariniKaldir(idler: readonly string[]): Promise<void> {
    this.durum.guncelle((a) => ({ ...a, isler: a.isler.filter((k) => !idler.includes(k.islemId) || !SON_DURUMLAR.has(k.durum)) }));
    return this.islerYaz();
  }

  /** Röleye gitmemiş iş ve fotoğrafları telefonda da düşer. */
  async isIptal(hedefIslemId: string): Promise<string> {
    await this.giden.iptalEt(hedefIslemId).catch(() => undefined);
    return this.yukGonder({ tur: 'is.iptal', islemId: kimlikUret(), hedefIslemId });
  }
  onayKarar(jeton: string, karar: 'onayla' | 'reddet'): Promise<string> { return this.yukGonder({ tur: 'onay.karar', islemId: kimlikUret(), jeton, karar }); }
  async isYanitla(kartIslemId: string, gorevId: string, metin: string, fotolar?: readonly GonderilecekFoto[]): Promise<string> {
    const islemId = kimlikUret();
    const plan = ekliIsPlani(fotolar, this.anlik().kayit.acik);
    const foto = plan === undefined ? undefined : fotoOzeti(plan, islemId);
    this.durum.guncelle((a) => isYanitiEkle(a, kartIslemId, islemId, metin.trim(), this.o.saat(), foto));
    return this.yukGonder({ tur: 'is.yanitla', islemId, gorevId, metin: metin.trim() }, undefined, plan);
  }
  /** Metinli durdurma terminalde yerel "Sen:" kaydı da yazar (masaüstü işlerinde değişmez). `kosul`: Cep'in gördüğü terminal turu. */
  async isDurdur(gorevId: string, metin?: string, kosul?: IsDurdurYuku['kosul']): Promise<string> {
    const islemId = kimlikUret(); const m = metin?.trim();
    if (m && !this.anlik().kayit.acik && terminalGorunurMu(this.anlik().masa, gorevId)) await this.yerelYanit(gorevId, islemId, m);
    return this.yukGonder({ tur: 'is.durdur', islemId, gorevId, ...(m ? { metin: m } : {}), ...(kosul === undefined ? {} : { kosul }) });
  }
  private async yerelYanit(gorevId: string, islemId: string, metin: string): Promise<void> {
    this.durum.guncelle((a) => ({ ...a, masa: masaYanitiEkle(a.masa, gorevId, islemId, metin, this.o.saat()) })); await this.onbellek?.masaYaz(this.anlik().masa);
  }
  /** Fotoğrafsız; `gordu`: telefonun gördüğü son güncelleme (Mac bayat yanıtı reddeder). */
  async masaYanitla(gorevId: string, metin: string): Promise<string> {
    const islemId = kimlikUret();
    const { kayit, masa } = this.anlik();
    if (!kayit.acik && yerelKayitGorunurMu(masa, gorevId)) await this.yerelYanit(gorevId, islemId, metin.trim());
    return this.yukGonder({ tur: 'is.yanitla', islemId, gorevId, metin: metin.trim(), ...masaGorduAlani(masa, gorevId) });
  }
  async terminalEkranIste(termId: string): Promise<void> { await this.giden.ekle({ tur: 'terminal.ekran.iste', islemId: kimlikUret(), gorevId: termId }); } // işlem kaydı yok; yanıt `ekran` deposuna
  terminalKapat(termId: string): Promise<string> { return this.yukGonder({ tur: 'terminal.kapat', islemId: kimlikUret(), gorevId: termId }); }
  terminalTus(termId: string, tus: TerminalTusu): Promise<string> { return this.yukGonder({ tur: 'terminal.tus', islemId: kimlikUret(), gorevId: termId, tus }); }
  oturumAc(pin: string): Promise<string> { return this.yukGonder({ tur: 'oturum.ac', islemId: kimlikUret(), pin }); }
  oturumKapat(): Promise<string> { return this.yukGonder({ tur: 'oturum.kapat', islemId: kimlikUret() }); }
  calistir(projeId: string, profilId?: string): Promise<string> { return this.yukGonder({ tur: 'calistir.iste', islemId: kimlikUret(), projeId, ...(profilId === undefined ? {} : { profilId }) }); }
  notTamamla(notId: string, revizyon: number): Promise<string> { return this.yukGonder({ tur: 'not.tamamla', islemId: kimlikUret(), notId, revizyon }); }
  notErtele(notId: string, revizyon: number): Promise<string> { return this.yukGonder({ tur: 'not.ertele', islemId: kimlikUret(), notId, revizyon }); }
  gorevTamamla(gorevId: string): Promise<string> { return this.yukGonder({ tur: 'gorev.tamamla', islemId: kimlikUret(), gorevId }); }
  gorevEkle(baslik: string, vadeGun?: string): Promise<string> { return this.yukGonder({ tur: 'gorev.ekle', islemId: kimlikUret(), baslik: baslik.trim(), ...(vadeGun ? { vadeGun } : {}) }); }
  gorevGuncelle(gorevId: string, alanlar: GorevAlanlari): Promise<string> { return this.yukGonder({ tur: 'gorev.guncelle', islemId: kimlikUret(), gorevId, ...alanlar }); }
  gorevSil(gorevId: string): Promise<string> { return this.yukGonder({ tur: 'gorev.sil', islemId: kimlikUret(), gorevId }); }
  esitle(): Promise<string> { return this.yukGonder({ tur: 'esitle.iste', islemId: kimlikUret(), neler: ['bugun', 'proje', 'onay', 'ortam', 'gorev'] }); }

  async hatirlatmaEylem(fireId: string, tabanRevizyon: number, eylem: 'aldim' | 'ertele' | 'atla'): Promise<string> {
    const islemId = kimlikUret();
    this.durum.guncelle((a) => islemKaydiEkle(a, islemId, 'hatirlatma.eylem', this.o.saat()));
    return hatirlatmaEylemiGonder(
      { fireId, tabanRevizyon, eylem, islemId },
      { depo: this.o.depo, giden: this.giden, saat: this.o.saat },
    );
  }

  private async pushDurumuYaz(pushDurumu: NonNullable<CepAnlik['pushDurumu']>): Promise<void> {
    this.durum.guncelle((a) => a.pushDurumu === pushDurumu ? a : { ...a, pushDurumu });
    await this.o.depo.pushDurumuYaz(pushDurumu);
  }

  async pushAbone(yonetici: PushYoneticisi): Promise<string> {
    try {
      const uc = await pushAbone({ http: this.http, giden: this.giden, yonetici, yenile: this.anlik().pushDurumu === 'gecersiz_uc' });
      await this.pushDurumuYaz('gecerli');
      return uc;
    } catch (h) {
      if (roleHatasiMi(h, 'push_gecersiz_uc')) await this.pushDurumuYaz('gecersiz_uc');
      throw h;
    }
  }

  pushDeneme(): Promise<string> {
    return this.yukGonder({ tur: 'push.deneme', islemId: kimlikUret(), istendi: this.o.saat() });
  }

  soru(mesajlar: readonly SoruMesaji[], parca: (m: string) => void, signal: AbortSignal, kaynak?: (k: SoruKaynak) => void): Promise<SoruSonucu> {
    return soruSor(this.http, mesajlar, { parca, signal, kaynak });
  }

  butce(): Promise<SoruButcesi> { return butceAl(this.http); }

  async soruGecmisiAl(): Promise<SoruKaydi[]> {
    const { kayit, modRev } = this.anlik();
    if (kayit.acik) return [];
    const gecmis = await this.onbellek?.oku('soru', SoruGecmisiSemasi);
    return this.anlik().modRev === modRev && !this.anlik().kayit.acik ? gecmis ?? [] : [];
  }

  async soruGecmisiYaz(liste: readonly SoruKaydi[]): Promise<void> {
    if (this.onbellek === null || this.anlik().kayit.acik) return;
    const { modRev } = this.anlik();
    if (liste.length === 0) await this.onbellek.sil('soru');
    else await this.onbellek.yaz('soru', liste.slice(-SORU_GECMISI_EN_COK), () => this.anlik().modRev === modRev && !this.anlik().kayit.acik);
  }

  /** "Bu cihazı unut": bağlantı kesilir, yerel her şey silinir. */
  async unut(): Promise<void> {
    this.durdur();
    await this.o.depo.hepsiniSil();
    this.onbellek = null;
    this.isleyici = null;
    this.ekran.temizle();
    this.durum.guncelle(() => ({ ...BOS_ANLIK, hazir: true }));
  }

  anlik(): CepAnlik { return this.durum.anlik(); }

  get depo(): CepDepo { return this.o.depo; }
}
