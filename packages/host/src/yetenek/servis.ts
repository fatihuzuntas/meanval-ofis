// Yetenek servisi: "Kim ne yapabilir" verisi (liste) ve sıfır token yoklama (yokla).
// Ajanın "yapabiliyorum" beyanı kanıt değildir; yalnız probe kaydı + gerçek artefakt (plan §23.3).
import type {
  OfisYaml, YetenekDurumu, YetenekHucresi, YetenekListeParams, YetenekListeSonucu, YetenekSaglayici,
  YetenekSatiri, YetenekYoklaParams, YetenekYoklaSonucu,
} from '@ofis/contracts';
import { YETENEK_SAGLAYICILARI } from '@ofis/contracts';
import type { Db } from '../db.js';
import type { IcDinleyiciKaynagi, OlayYazici } from '../olayYazici.js';
import { coolifyMcpKomutu } from '../ortamlar/coolify/mcpPaketi.js';
import { mcpEnvanterYokla, type MCPEnvanterIstegi, type MCPEnvanterSonucu } from '../ortamlar/mcp-envanter/index.js';
import { claudeCoolifyBirlestir, claudeCoolifyKaniti, gomuluCoolifyMi, type CoolifyKaniti } from './coolifyKanit.js';
import { YetenekDeposu, type ProbeGirdisi, type ProbeKaydi } from './depo.js';
import {
  birlestir, desteksizHucre, gerekceMetni, hucreOlustur, kanitBirlestir,
  type DurumBaglami, type GuncelProfil, type ProbeDegerlendirmesi,
} from './durum.js';
import { KosuGozlemcisi } from './gozlem.js';
import { MCP_KATALOGU, YETENEK_KATALOGU, type Gereksinim } from './katalog.js';
import {
  mcpProbeleriUret, mcpProfilHashi, ozellikProbeleriUret, VARSAYILAN_HESAP_REFI, zamanAsimiProbeleri,
  type OzellikSonucu, type OzellikYoklayici,
} from './probe.js';

export interface YetenekServisSecenekleri {
  db: Db;
  yayinci?: Pick<OlayYazici, 'yaz'>;
  saat?: () => number;
  id?: () => string;
  /** `.mcp.json` aranacak yerel proje dizinleri (renderer göndermez). */
  projeDizinleri?: () => readonly string[];
  /** Test için S9 envanteri yerine geçer; varsayılan gerçek `mcpEnvanterYokla`. */
  envanter?: (istek: MCPEnvanterIstegi) => Promise<MCPEnvanterSonucu>;
  ozellikYoklayici?: OzellikYoklayici;
  /** Sağlayıcı sürümleri (biliniyorsa); değişince eski probe bayatlar. */
  surumler?: () => Partial<Record<YetenekSaglayici, string | null>>;
  kapaliSaglayicilar?: () => ReadonlySet<YetenekSaglayici>;
  /** Açık test görevleri için hesap bağı; varsayılan "varsayilan". */
  hesapRefi?: string;
  /** Verilirse koşu olaylarındaki başarılı araç kullanımı `denendi` kanıtı olarak yazılır (gozlem.ts). */
  olaylar?: IcDinleyiciKaynagi;
  /** Claude Coolify kanıtı için `ortamlar.coolify[]` ve proje bağları; verilmezse panel yok sayılır. */
  etkin?: () => OfisYaml | null;
  /** Gömülü Coolify MCP paketi çözülüyor mu; varsayılan `coolifyMcpKomutu() !== null`. */
  coolifyPaketi?: () => boolean;
  /** Tek yoklamanın toplam süre bütçesi; varsayılan YOKLAMA_BUTCE_MS. */
  butceMs?: number;
  /** `liste({tazele})` yoklamayı en çok bu kadar bekler; varsayılan LISTE_BEKLEME_MS. */
  listeBeklemeMs?: number;
}

/** Ekran açılışında otomatik (sıfır token) yoklama eşiği. */
export const OTOMATIK_YOKLAMA_MS = 24 * 60 * 60 * 1000;
/** `yetenek.yokla` toplam süresi (90 sn RPC sınırının altında); aşan adım "test edilmedi" yazılır. */
export const YOKLAMA_BUTCE_MS = 60_000;
/** `liste({tazele})` yoklamayı en çok bu kadar bekler (30 sn RPC sınırının altında); aşarsa eldeki kayıtla döner. */
export const LISTE_BEKLEME_MS = 20_000;
/** Süre sınırını aşan yoklamanın otomatik yeniden denenme aralığı; otomatik yoklama da bundan sık başlamaz. */
export const OTOMATIK_TEKRAR_MS = 60 * 60 * 1000;
/** Bütçe aşımından sonra arkada süren adımları yeni yoklama en çok bu kadar bekler (süreçler kendi sınırıyla biter). */
const ARTIK_BEKLEME_MS = 30_000;

const ZAMAN_ASIMI = Symbol('zaman-asimi');

/** `p` en çok `ms` beklenir; süre dolarsa `yedek` döner (zamanlayıcı temizlenir). */
function sinirliBekle<T>(p: Promise<T>, ms: number, yedek: T): Promise<T> {
  let z: ReturnType<typeof setTimeout> | undefined;
  const sinir = new Promise<T>((coz) => {
    z = setTimeout(() => coz(yedek), ms);
  });
  return Promise.race([p, sinir]).finally(() => clearTimeout(z));
}
type Sinirli<T> = T | typeof ZAMAN_ASIMI;
type YoklamaHatasi = NonNullable<YetenekYoklaSonucu['hatalar']>[number];
type Kanit = { yoklama?: ProbeKaydi; gozlem?: ProbeKaydi };

/** `liste` kapsamı: proje biliniyorsa Claude Coolify kanıtı o projenin bağlı paneline bakar. */
export interface ListeKapsami {
  projeId?: string | null;
}

interface Ucus {
  saglayicilar: readonly YetenekSaglayici[];
  sonuc: Promise<YetenekYoklaSonucu>;
}

export interface GorevOnKosulu {
  izin: boolean;
  durum: YetenekDurumu;
  gerekce: string;
  elleDevam: string | null;
}

const BILINMEYEN_YETENEK = 'Bu yetenek katalogda yok.';

export class YetenekServisi {
  readonly #o: YetenekServisSecenekleri;
  readonly #depo: YetenekDeposu;
  readonly #saat: () => number;
  readonly #gozlemci: KosuGozlemcisi;
  #ucus: Ucus | null = null;
  /** Bütçe aşımında iptal edilmeyen (arkada süren) MCP/CLI adımları; yeni yoklama bunları bekler. */
  #artik: Promise<void> = Promise.resolve();
  /** Son yoklama süre sınırını aştıysa zamanı (24 saati beklemeden yeniden denenir). */
  #eksikYoklama: number | null = null;
  #sonOtomatik: number | null = null;

  constructor(secenekler: YetenekServisSecenekleri) {
    this.#o = secenekler;
    this.#depo = new YetenekDeposu(secenekler.db, secenekler.id);
    this.#saat = secenekler.saat ?? Date.now;
    this.#gozlemci = new KosuGozlemcisi({
      depo: this.#depo, saat: this.#saat, surumler: () => this.surumler(),
      ...(secenekler.hesapRefi === undefined ? {} : { hesapRefi: secenekler.hesapRefi }),
    });
    if (secenekler.olaylar !== undefined) this.#gozlemci.baslat(secenekler.olaylar);
  }

  get gozlemci(): KosuGozlemcisi {
    return this.#gozlemci;
  }

  get depo(): YetenekDeposu {
    return this.#depo;
  }

  /** Bilinen sağlayıcı sürümleri (ekran, kapı ve gözlem aynı kaynağı kullanır). */
  surumler(): Partial<Record<YetenekSaglayici, string | null>> {
    return this.#o.surumler?.() ?? {};
  }

  #envanter(istek: MCPEnvanterIstegi): Promise<MCPEnvanterSonucu> {
    return (this.#o.envanter ?? ((i) => mcpEnvanterYokla(i)))(istek);
  }

  /** Claude Coolify için gömülü paket + panel kanıtı (global envanter tanımı sayılmaz). */
  #coolifyKaniti(projeId?: string | null): CoolifyKaniti {
    const paket = (this.#o.coolifyPaketi ?? (() => coolifyMcpKomutu() !== null))();
    return claudeCoolifyKaniti(this.#o.etkin?.() ?? null, paket, projeId);
  }

  /** Yoklama + gözlem tek değer; Claude Coolify hücresi canlı gömülü kanıtla sınırlanır. */
  #degerlendir(id: string, s: YetenekSaglayici, e: Kanit | undefined, b: DurumBaglami, coolify: CoolifyKaniti): ProbeDegerlendirmesi {
    return gomuluCoolifyMi(s, id) ? claudeCoolifyBirlestir(e?.yoklama, e?.gozlem, b, coolify) : kanitBirlestir(e?.yoklama, e?.gozlem, b);
  }

  #istek(yokla: boolean, kaynaklar: YetenekSaglayici[] = [...YETENEK_SAGLAYICILARI]): MCPEnvanterIstegi {
    const projeDizinleri = [...(this.#o.projeDizinleri?.() ?? [])];
    return { kaynaklar, projeDizinleri, yokla, kaynakListele: false };
  }

  #profiller(env: MCPEnvanterSonucu): Partial<Record<YetenekSaglayici, GuncelProfil>> {
    const surumler = this.surumler();
    const sonuc: Partial<Record<YetenekSaglayici, GuncelProfil>> = {};
    for (const s of YETENEK_SAGLAYICILARI) {
      sonuc[s] = { profileHash: mcpProfilHashi(s, env.kayitlar), surum: surumler[s] ?? null };
    }
    return sonuc;
  }

  /**
   * Sıfır token: yalnız MCP envanteri + (verilmişse) prompt göndermeyen özellik yoklaması. Eşzamanlı
   * çağrılar tek uçuşta birleşir: süren yoklama istenen sağlayıcıları kapsıyorsa onun sonucu döner,
   * kapsamıyorsa yeni yoklama süreni ve bütçe aşımından arkada kalan adımları bekler (CLI'lar üst üste binmez).
   */
  yokla(params: YetenekYoklaParams = {}): Promise<YetenekYoklaSonucu> {
    const secilen = [...new Set(params.saglayicilar ?? YETENEK_SAGLAYICILARI)];
    const suren = this.#ucus;
    if (suren !== null && secilen.every((s) => suren.saglayicilar.includes(s))) return suren.sonuc;
    const onceki = suren === null ? Promise.resolve() : suren.sonuc.then(() => undefined, () => undefined);
    const once = onceki.then(() => sinirliBekle(this.#artik, ARTIK_BEKLEME_MS, undefined));
    const ucus: Ucus = { saglayicilar: secilen, sonuc: once.then(() => this.#yoklaCalistir(secilen)) };
    this.#ucus = ucus;
    const temizle = (): void => {
      if (this.#ucus === ucus) this.#ucus = null;
    };
    ucus.sonuc.then(temizle, temizle);
    return ucus.sonuc;
  }

  #ozellik(s: YetenekSaglayici, hatalar: YoklamaHatasi[]): Promise<OzellikSonucu | null> {
    const y = this.#o.ozellikYoklayici;
    if (y === undefined) return Promise.resolve(null);
    return y(s).catch(() => {
      hatalar.push({ saglayici: s, mesaj: 'Özellik yoklaması başarısız oldu.' });
      return null;
    });
  }

  async #yoklaCalistir(secilen: readonly YetenekSaglayici[]): Promise<YetenekYoklaSonucu> {
    const hatalar: YoklamaHatasi[] = [];
    let zamanlayici: ReturnType<typeof setTimeout> | undefined;
    const sinir = new Promise<typeof ZAMAN_ASIMI>((coz) => {
      zamanlayici = setTimeout(() => coz(ZAMAN_ASIMI), this.#o.butceMs ?? YOKLAMA_BUTCE_MS);
    });
    const yaris = <T>(p: Promise<T>): Promise<Sinirli<T>> => Promise.race([p, sinir]);
    let env: Sinirli<MCPEnvanterSonucu>;
    let ozler: Sinirli<OzellikSonucu | null>[];
    try {
      // MCP aşaması ve sağlayıcı başına CLI yoklaması paralel; bir sağlayıcının komutları kendi içinde sıralı.
      const envP = this.#envanter(this.#istek(true, [...secilen]));
      envP.catch(() => undefined); // bütçe aşıldıktan sonraki ret sahipsiz kalmasın
      const ozP = secilen.map((s) => this.#ozellik(s, hatalar));
      this.#artik = Promise.allSettled([envP, ...ozP]).then(() => undefined);
      [env, ...ozler] = await Promise.all([yaris(envP), ...ozP.map(yaris)]);
    } finally {
      clearTimeout(zamanlayici);
    }
    if (env !== ZAMAN_ASIMI && env.saglayiciCliBaslatildi > 0) throw new Error('Yoklama sağlayıcı CLI başlattı: sıfır token kuralı ihlali');
    const simdi = this.#saat();
    const surumler = this.surumler();
    const coolify = this.#coolifyKaniti();
    const girdiler: ProbeGirdisi[] = [];
    let zamanAsimi = env === ZAMAN_ASIMI;
    secilen.forEach((s, i) => {
      const oz = ozler[i] ?? null;
      const ozSurum = oz === ZAMAN_ASIMI ? null : oz?.surum ?? null;
      const baglam = { simdi, providerVersion: ozSurum ?? surumler[s] ?? null, accountRef: this.#o.hesapRefi ?? VARSAYILAN_HESAP_REFI };
      girdiler.push(...(env === ZAMAN_ASIMI ? zamanAsimiProbeleri(s, 'mcp', baglam) : mcpProbeleriUret(s, env.kayitlar, baglam, coolify)));
      if (oz === ZAMAN_ASIMI) {
        zamanAsimi = true;
        girdiler.push(...zamanAsimiProbeleri(s, 'ozellik', baglam));
      } else if (oz !== null) {
        girdiler.push(...ozellikProbeleriUret(s, oz, baglam));
        for (const mesaj of oz.hatalar ?? []) hatalar.push({ saglayici: s, mesaj });
      }
    });
    let degisen = 0;
    const yeniler: ProbeKaydi[] = [];
    for (const g of girdiler) {
      const onceki = this.#depo.sonKanit(g.capabilityId, g.provider, g.accountRef).yoklama;
      const kayit = this.#depo.ekle(g);
      yeniler.push(kayit);
      if (onceki?.status !== g.status) {
        degisen += 1;
        this.#olay(kayit);
      }
    }
    if (zamanAsimi) this.#eksikYoklama = simdi;
    else if (secilen.length === YETENEK_SAGLAYICILARI.length) this.#eksikYoklama = null;
    const profil = env === ZAMAN_ASIMI ? await this.#envanter(this.#istek(false)) : env;
    const baglam = this.#baglam(simdi, this.#profiller(profil));
    const kanitlar = this.#kanitHaritasi();
    const durumlar: Record<string, YetenekDurumu> = {};
    for (const k of yeniler) {
      const e = kanitlar.get(`${k.capabilityId}|${k.provider}`);
      durumlar[`${k.capabilityId}:${k.provider}`] = this.#degerlendir(k.capabilityId, k.provider, e, baglam, coolify).durum;
    }
    return {
      yoklananSaglayicilar: [...secilen], probeSayisi: yeniler.length, degisen, promptGonderilmedi: true, durumlar,
      ...(zamanAsimi ? { zamanAsimi } : {}), ...(hatalar.length > 0 ? { hatalar: hatalar.slice(0, 20) } : {}),
    };
  }

  #olay(k: ProbeKaydi): void {
    this.#o.yayinci?.yaz({ type: 'capability.changed', ts: this.#saat(), capabilityId: k.capabilityId, provider: k.provider, status: k.status });
  }

  #baglam(simdi: number, guncelProfil: DurumBaglami['guncelProfil']): DurumBaglami {
    return { simdi, guncelProfil, kapali: this.#o.kapaliSaglayicilar?.() ?? new Set() };
  }

  /** (yetenek|sağlayıcı) → hesaplar arasında en son yoklama ve en son koşu gözlemi (ayrı ayrı). */
  #kanitHaritasi(): Map<string, Kanit> {
    const h = new Map<string, Kanit>();
    const { yoklama, gozlem } = this.#depo.kanitlar();
    const koy = (k: ProbeKaydi, tur: keyof Kanit): void => {
      const anahtar = `${k.capabilityId}|${k.provider}`;
      const e = h.get(anahtar) ?? {};
      const var_ = e[tur];
      if (var_ === undefined || k.observedAt >= var_.observedAt) e[tur] = k;
      h.set(anahtar, e);
    };
    for (const k of yoklama) koy(k, 'yoklama');
    for (const k of gozlem) koy(k, 'gozlem');
    return h;
  }

  /**
   * Ekran istekleri yoklamanın tek uçuşunu paylaşır; hata listeyi düşürmez. Yoklama en çok `listeBeklemeMs`
   * beklenir: aşarsa liste eldeki kayıtla döner, yoklama arkada sürer (bitince `capability.changed`).
   */
  #otomatikYokla(): Promise<boolean> {
    this.#sonOtomatik = this.#saat();
    return sinirliBekle(this.yokla().then(() => true, () => false), this.#o.listeBeklemeMs ?? LISTE_BEKLEME_MS, false);
  }

  /** Son yoklama yok, 24 saatten eski ya da süre sınırını aşmış ve üstünden bir saat geçmiş mi. */
  yoklamaGerekli(): boolean {
    const simdi = this.#saat();
    const son = this.#depo.sonYoklamaZamani();
    if (son === null || simdi - son > OTOMATIK_YOKLAMA_MS) return true;
    return this.#eksikYoklama !== null && simdi - this.#eksikYoklama > OTOMATIK_TEKRAR_MS;
  }

  /** Otomatik yoklama saatte birden sık başlamaz (ağ yokken her ekran açılışı süreç başlatmasın). */
  #otomatikGerekli(): boolean {
    return this.yoklamaGerekli() && (this.#sonOtomatik === null || this.#saat() - this.#sonOtomatik > OTOMATIK_TEKRAR_MS);
  }

  async liste(params: YetenekListeParams = {}, kapsam: ListeKapsami = {}): Promise<YetenekListeSonucu> {
    // `tazele` yalnız ekrandan gelir; yoklama sıfır tokendir (prompt yok).
    const otomatik = params.tazele === true && this.#otomatikGerekli() && await this.#otomatikYokla();
    const env = await this.#envanter(this.#istek(false)); // yalnız yapılandırma okuma: süreç yok
    const baglam = this.#baglam(this.#saat(), this.#profiller(env));
    const kanitlar = this.#kanitHaritasi();
    const coolify = this.#coolifyKaniti(kapsam.projeId);
    const ara = (id: string, s: YetenekSaglayici): ProbeDegerlendirmesi =>
      this.#degerlendir(id, s, kanitlar.get(`${id}|${s}`), baglam, coolify);

    const gereksinimDurumu = (satirId: string, s: YetenekSaglayici, g: Gereksinim): ProbeDegerlendirmesi => {
      if (g.tur === 'ozellik') return ara(satirId, s);
      const uygun = g.anyOf.filter((id) => MCP_KATALOGU.find((m) => m.id === id)?.saglayicilar.includes(s) ?? false);
      return birlestir(uygun.map((id) => ara(id, s)));
    };

    const satirlar: YetenekSatiri[] = YETENEK_KATALOGU.map((k) => {
      const hucreler: YetenekHucresi[] = [];
      const rotaDurumlari: ProbeDegerlendirmesi[] = [];
      for (const s of YETENEK_SAGLAYICILARI) {
        const g = k.gereksinim[s];
        if (g === undefined) {
          hucreler.push(desteksizHucre(s));
          continue;
        }
        const d = gereksinimDurumu(k.id, s, g);
        hucreler.push(hucreOlustur(s, d, k.tohum[s] ?? null));
        if (k.rota.includes(s)) rotaDurumlari.push(d);
      }
      const yok = k.dogrudanUretimYok === true;
      const toplam = yok ? null : birlestir(rotaDurumlari);
      const durum: YetenekDurumu = toplam === null ? 'desteklenmiyor' : toplam.durum;
      return {
        id: k.id, ad: k.ad, durum, hucreler, rota: [...k.rota], dogrudanUretimYok: yok,
        gorevBaslatilabilir: durum === 'hazir',
        gerekce: toplam === null ? 'Doğrudan üretim yok.' : gerekceMetni(toplam),
        elleDevam: durum === 'hazir' ? null : k.elleDevam,
      };
    });

    const mcp: YetenekSatiri[] = MCP_KATALOGU.map((m) => {
      const hucreler: YetenekHucresi[] = YETENEK_SAGLAYICILARI.map((s) =>
        m.saglayicilar.includes(s) ? hucreOlustur(s, ara(m.id, s), m.tohum) : desteksizHucre(s));
      const toplam = birlestir(m.saglayicilar.map((s) => ara(m.id, s)));
      return {
        id: m.id, ad: m.ad, durum: toplam.durum, hucreler, rota: [...m.saglayicilar], dogrudanUretimYok: false,
        gorevBaslatilabilir: toplam.durum === 'hazir', gerekce: gerekceMetni(toplam),
        elleDevam: toplam.durum === 'hazir' ? null : m.elleDevam,
      };
    });

    const suz = (liste: YetenekSatiri[]): YetenekSatiri[] =>
      liste.filter((s) =>
        (params.durum === undefined || s.durum === params.durum) &&
        (params.saglayici === undefined || s.hucreler.some((h) => h.saglayici === params.saglayici && h.durum !== 'desteklenmiyor')));
    return {
      satirlar: suz(satirlar), mcp: suz(mcp), sonYoklama: this.#depo.sonYoklamaZamani(),
      yoklamaGerekli: this.yoklamaGerekli(), otomatikYoklandi: otomatik,
    };
  }

  /**
   * Görev başlatma kapısı: yalnız "hazır" yetenek görev başlatır; değilse elle devam yolu döner. Proje
   * verilirse Claude Coolify kanıtı o projenin bağlı paneline bakar.
   */
  async gorevOnKosulu(yetenekId: string, projeId?: string | null): Promise<GorevOnKosulu> {
    const { satirlar, mcp } = await this.liste({}, projeId === undefined ? {} : { projeId });
    const satir = [...satirlar, ...mcp].find((s) => s.id === yetenekId);
    if (satir === undefined) return { izin: false, durum: 'bilinmiyor', gerekce: BILINMEYEN_YETENEK, elleDevam: null };
    return { izin: satir.gorevBaslatilabilir, durum: satir.durum, gerekce: satir.gerekce, elleDevam: satir.elleDevam };
  }
}
