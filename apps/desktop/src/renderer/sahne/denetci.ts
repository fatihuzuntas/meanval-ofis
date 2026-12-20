// Sahne denetçisi: yerleşim + sahne modeli/yönetmen + three nesneleri. React ve DOM'dan bağımsızdır;
// kare işi `adim()` içinde, yalnız ref ve örnek matrisleri üzerinden yapılır (plan §12.1 madde 3).
import { Group, Vector3 } from 'three';
import {
  DemoOynatici, SAGLAYICI_ADI, SahneModeli, SahneYonetmeni, demoBetigiCoz, modelGirdisi, yerlesimdenYurumeSuresi, ziyaretciMi,
} from '@ofis/sahne-model';
import type { DemoSatiri, Efekt, ProjeYasami } from '@ofis/sahne-model';
import type { Olay } from '@ofis/contracts';
import { layout, onerilenOfis, yedekOfis } from '@ofis/yerlesim';
import type { LayoutGirdisi, Nokta, Yerlesim, YerlesimSecenekleri } from '@ofis/yerlesim';
import { adlarKur, type Adlar } from './mantik/adlar.js';
import { BekleyenTeslimler } from './mantik/bekleyenTeslim.js';
import { canliEkleriYukle } from './mantik/canliEk.js';
import { calisanSay, karakterDurumu, kosuyorMu, type KarakterDurumu, type NoktaEki, type PatronEki } from './mantik/etiket.js';
import { kayitGirdisi } from './mantik/kayitGirdisi.js';
import { YerlesimGecisi, gecisGerekirMi } from './mantik/gecis.js';
import type { IsikKipi } from './mantik/isik.js';
import { patronEkiUret } from './mantik/patron.js';
import { ziyaretciYerleri, type ZiyaretciYeri } from './mantik/ziyaretci.js';
import { Yuruyusler } from './yuruyusler.js';
import { karakterleriYerlestir } from './yerlestir.js';
import { ArtefaktOnizlemeleri } from './artefakt.js';
import { KediCizici } from './kediCizici.js';
import { AmblemYoneticisi, type AmblemSecenekleri } from './amblemYonetici.js';
import { izGuncelle, noktaEkleri, uygulamaGorselleri, type IsikIzi } from './kur/efekt.js';
import { birak } from './kur/kume.js';
import { isikUygula, ofisGuncelle, ofisNesneleriKur, type OfisNesneleri } from './kur/ofis.js';
import type { Dokular } from './kur/yapi.js';
import { terminalCizici } from './mantik/terminalIstasyon.js';
const DT_UST_MS = 250;
/** Yeniden oynatım bitince canlı sahneye dönmeden önce son görüntü bu kadar kalır (gerçek ms). */
const OYNATIM_SON_MS = 2500;
/** Demo betiği bitip sahne durulunca canlı sahneye dönülür (bulgu d8: demo kipinde kalmasın). */
const DEMO_SON_MS = 2500;

/** canli: host olayları; demo: tohum + betik; oynatim: gerçek yerleşimde biten koşunun betiği. */
export type SahneKipi = 'canli' | 'demo' | 'oynatim';
export interface DenetciSecenekleri extends AmblemSecenekleri {
  readonly kayitModu: boolean;
  /** Tarayıcıda prosedürel dokular (kayıt modunda adsız tabela); başsız testte verilmez. */
  readonly dokular?: (kayitModu: boolean) => Dokular;
  /** Demo girdisi (varsayılan: önerilen ofis tohumu, plan §15); verilirse canlı yedek de odur, yoksa canlı yedek nötr `yedekOfis`. */
  readonly girdi?: () => LayoutGirdisi;
  /** Patron hapı metni (dom/doku.ts `patronEtiketi`); verilmezse genel sözcük. */
  readonly patronEtiketi?: (kayitModu: boolean) => string;
  /** Ofis kedisi Kraker (`kediCizici.ts`); başsız testte verilmez. */
  readonly kedi?: boolean;
}
export class SahneDenetcisi {
  #kayitModu: boolean;
  // Tarayıcı kaynakları yalnız işlev olarak tutulur; kayıt modu tek kaynaktan, `#kayitModu`'dan okunur.
  readonly #dokular: ((kayitModu: boolean) => Dokular) | undefined;
  readonly #patronEtiketi: ((kayitModu: boolean) => string) | undefined;
  readonly #girdiUret: () => LayoutGirdisi; readonly #yedekGirdi: () => LayoutGirdisi; // demo: tohum; canlı yedek: nötr
  /** Host `sahne.yerlesim` girdisi; null → nötr yedek ofis. Demo her zaman tohumla oynar. */
  #hostGirdisi: LayoutGirdisi | null = null;
  /** Host `sahne.yerlesim.calisiyor`: canlı sahnede etkin çalışanlar (kayıt modunda yalnız `is`). */
  #hostCalisiyor: readonly string[] = [];
  #girdi!: LayoutGirdisi;
  /** Hedef yerleşim: yol bulma, etiket, kamera. */
  #yerlesim!: Yerlesim;
  /** Çizilen yerleşim: geçişte eski ile yeninin arası. */
  #cizim!: Yerlesim;
  #model!: SahneModeli;
  #yonetmen!: SahneYonetmeni;
  #oynatici: DemoOynatici | null = null;
  #demoMetni: string | null = null;
  #kip: SahneKipi = 'canli';
  /** Demo/oynatım betiğinin bitip sahnenin durulduğu an (sn); canlıya dönüş bekleyişi buradan sayılır. */
  #kipBitis: number | null = null;
  #ziyaretciYerleri: readonly ZiyaretciYeri[] = [];
  readonly #artefaktlar = new ArtefaktOnizlemeleri();
  readonly #amblem: AmblemYoneticisi;
  #nesneler!: OfisNesneleri;
  #adlar!: Adlar;
  #isik: IsikKipi = 'gunduz';
  #surum = 0;
  #saniye = 0;
  #aktif = false;
  #yeniYerlesim = false;
  #golgeKirli = true;
  #gecis: YerlesimGecisi | null = null;
  #sinemaId: string | null = null;
  #sinemaOnceki: ReadonlySet<string> = new Set();
  readonly #yuruyenler = new Yuruyusler();
  readonly #bekleyenTeslim = new BekleyenTeslimler();
  readonly #uygulamalar = new Map<string, number>();
  readonly #ipuclari = new Map<string, string>();
  readonly #basNoktalari = new Map<string, Vector3>();
  readonly #ekranSon = new Map<number, number>();
  #iz: IsikIzi | null = null;
  /** R3F sahnesine bir kez bağlanan sabit kap; yeniden yerleşimde içi değişir. */
  readonly kok = new Group();
  readonly #terminaller = terminalCizici.kur?.(this.kok);
  readonly #kedi: KediCizici | null;
  ortamJestleri = false;
  constructor(s: DenetciSecenekleri) {
    this.#kayitModu = s.kayitModu;
    this.#dokular = s.dokular;
    this.#patronEtiketi = s.patronEtiketi;
    this.#girdiUret = s.girdi ?? onerilenOfis; this.#yedekGirdi = s.girdi ?? yedekOfis;
    this.kok.name = 'sahne-kabi';
    this.#amblem = new AmblemYoneticisi(s);
    this.kok.add(this.#amblem.grup);
    this.#kedi = s.kedi === true ? new KediCizici(this.kok) : null;
    this.#sahneKur(this.#yedekGirdi(), null, 1);
    this.#yerlestirHepsi();
    this.#terminaller?.dinle(() => this.#kip === 'canli' && !this.#kayitModu ? this.#model : null, s.cizimIste);
  }
  get yerlesim(): Yerlesim { return this.#yerlesim; }
  get cizimYerlesimi(): Yerlesim { return this.#cizim; }
  get adlar(): Adlar { return this.#adlar; }
  get surum(): number { return this.#surum; }
  get kip(): SahneKipi { return this.#kip; }
  get kayitModu(): boolean { return this.#kayitModu; }
  get demoCalisiyor(): boolean { return this.#oynatici !== null && !this.#oynatici.bitti; }
  get sahneSaati(): number { return this.#yonetmen.saat; }
  get nesneler(): OfisNesneleri { return this.#nesneler; }
  get gecisSuruyor(): boolean { return this.#gecis !== null; }
  get isikKipi(): IsikKipi { return this.#isik; }
  /** Gölge haritası bir kez yeniden üretilmeli mi (yerleşim ya da ışık değişti); okununca temizlenir. */
  golgeAl(): boolean {
    const k = this.#golgeKirli;
    this.#golgeKirli = false;
    return k;
  }
  /** Kayıt modu ve süzgeçten önce ölçülen nötr süit doluluğu (bulgu 7). */
  #secenekler(): YerlesimSecenekleri { return { kayitModu: this.#kayitModu, suitOdaDolulugu: this.#girdi.suitOdaDolulugu }; }
  #sahneKur(hamGirdi: LayoutGirdisi, satirlar: readonly DemoSatiri[] | null, hiz: number, onceki?: SahneModeli): void {
    // Kayıt modunda kişisel kanat yerleşim ve modelin ortak girişinden çıkar (tohum/demo yolu da).
    const girdi = kayitGirdisi(hamGirdi, this.#kayitModu);
    this.#girdi = girdi;
    this.#yerlesim = layout(girdi.kurumlar, girdi.odalar, girdi.calisanlar, girdi.projeler, this.#secenekler());
    this.#cizim = this.#yerlesim;
    this.#gecis = null;
    const mg = modelGirdisi(girdi);
    // Girdi yenilemesinde (onceki) süren koşu eşlemesi ve canlı olay durumu yeni modele geçer (bulgu 10).
    this.#model = new SahneModeli({ ...mg, kayitModu: this.#kayitModu, calisiyor: this.#kip === 'canli' ? this.#hostCalisiyor : undefined, onceki });
    this.#yonetmen = new SahneYonetmeni(this.#model, { hizCarpani: hiz, yurumeSuresi: yerlesimdenYurumeSuresi(this.#yerlesim) });
    this.#oynatici = satirlar === null ? null : new DemoOynatici(satirlar, this.#yonetmen);
    this.#kipBitis = null;
    this.#artefaktlar.temizle();
    this.#yuruyenler.temizle();
    canliEkleriYukle(this.#model, girdi.projeler.map((p) => p.id), this.#uygulamalar, this.#ipuclari);
    this.#iz = null;
    this.#sinemaId = null;
    this.#sinemaOnceki = new Set();
    this.#nesneleriKur();
  }
  #nesneleriKur(gecis?: { readonly podOlcek: ReadonlyMap<string, number> }): void {
    const eski = this.#nesneler as OfisNesneleri | undefined;
    const projeler = this.#girdi.projeler.filter((p) => p.uzak !== true && p.durum !== 'haric');
    this.#adlar = adlarKur(this.#yerlesim, projeler, this.#kayitModu);
    this.#nesneler = ofisNesneleriKur(this.#cizim, this.#model.karakterIdleri(), this.#model.gmId, {
      dokular: this.#dokular?.(this.#kayitModu) ?? {}, payli: gecis !== undefined, podOlcek: gecis?.podOlcek, isik: this.#isik,
      kayitModu: this.#kayitModu,
    });
    if (eski) {
      this.kok.remove(eski.kok);
      birak(eski.kok);
    }
    this.kok.add(this.#nesneler.kok);
    this.#amblem.guncelle(this.#cizim, this.#kayitModu);
    this.#ekranSon.clear();
    this.#basNoktalari.clear();
    this.#ziyaretciYerleri = ziyaretciYerleri(this.#cizim);
    uygulamaGorselleri(this.#nesneler, this.#uygulamalar);
    this.#surum++;
    this.#golgeKirli = true;
    this.#yeniYerlesim = false;
  }
  /** Demo betiğini baştan oynatır (0 token; plan §12.10). */
  demoBaslat(jsonl: string, hiz = 1): void {
    this.#demoMetni = jsonl;
    this.#kip = 'demo';
    this.#sahneKur(this.#girdiUret(), demoBetigiCoz(jsonl), hiz);
    this.#yerlestirHepsi();
  }
  /** Biten koşuyu gerçek yerleşimde yeniden oynatır (M12): olay yazmaz, yalnız yönetmene verir. */
  oynatimBaslat(satirlar: readonly DemoSatiri[], hiz: number): void {
    this.#kip = 'oynatim';
    this.#sahneKur(this.#gercekGirdi(), satirlar, hiz);
    this.#yerlestirHepsi();
  }
  /** Demo/oynatımı keser, canlı sahneye döner. */
  demoDurdur(): void {
    this.#kip = 'canli';
    this.#sahneKur(this.#gercekGirdi(), null, 1);
    this.#yerlestirHepsi();
  }

  hizAyarla(hiz: number): void { this.#yonetmen.hizAyarla(hiz); }
  /** Canlı host olayı (yalnız canlı kipte; demo/oynatım sürerken yok sayılır). */
  olayGonder(olay: Olay, gecmis = false): void {
    // Hedefi girdide henüz olmayan teslim, girdi yenilenince oynatılır (kusur 4). Geçmiş olay animasyonsuz ve bekletilmez (bulgu 21).
    if (this.#kip === 'canli' && (gecmis || !this.#bekleyenTeslim.tut(olay, this.#karakterVar, Date.now()))) this.#yonetmen.gonder(olay, gecmis);
  }
  readonly #karakterVar = (id: string): boolean => this.#model.karakterIdleri().includes(id);
  /** Normale dönüşte `tampon` (normal aboneliğin olayları) yeni modele geçmiş olarak işlenir (YB2); kayıt moduna geçişte asla. */
  kayitModuAyarla(acik: boolean, tampon: readonly Olay[] = []): void {
    if (acik === this.#kayitModu) return;
    this.#kayitModu = acik;
    this.#hostCalisiyor = [];
    this.#bekleyenTeslim.temizle();
    // Model kayıt modunu kurulumda alır: süzme için temiz başlangıç; süren demo yeni kipte baştan oynar.
    if (this.#kip === 'demo' && this.demoCalisiyor && this.#demoMetni !== null) {
      this.#sahneKur(this.#girdiUret(), demoBetigiCoz(this.#demoMetni), this.#yonetmen.hizCarpani);
    } else {
      this.#kip = 'canli';
      this.#sahneKur(this.#gercekGirdi(), null, 1);
    }
    if (!acik) for (const o of tampon) this.olayGonder(o, true);
    this.#yerlestirHepsi();
  }

  /** Host yerleşim girdisi ve anlık çalışanları (null: nötr yedek); süren demo bozulmaz. */
  girdiAyarla(g: LayoutGirdisi | null, calisiyor?: readonly string[]): void {
    const liste = calisiyor ?? [];
    const ayniCalisiyor = liste.length === this.#hostCalisiyor.length && liste.every((x, i) => x === this.#hostCalisiyor[i]);
    if (g === this.#hostGirdisi && ayniCalisiyor) return;
    this.#hostGirdisi = g;
    this.#hostCalisiyor = liste;
    if (this.#kip !== 'canli') return;
    this.#sahneKur(this.#gercekGirdi(), null, 1, this.#model);
    this.#yerlestirHepsi();
    for (const o of this.#bekleyenTeslim.al(this.#karakterVar, Date.now())) this.#yonetmen.gonder(o);
  }

  /** Gündüz/akşam: ışık değişir, statik gölge yalnız bir kez yeniden üretilir (M8 kabul 2). */
  isikAyarla(kip: IsikKipi): void {
    if (kip === this.#isik) return;
    this.#isik = kip;
    isikUygula(this.#nesneler, kip);
    this.#golgeKirli = true;
  }

  /** Host girdisi; genel müdürü (yönetim türü çalışan) yoksa sahne kurulamaz, nötr yedek kullanılır. */
  #gercekGirdi(): LayoutGirdisi {
    const h = this.#hostGirdisi;
    return h !== null && h.calisanlar.some((c) => c.tur === 'yonetim') ? h : this.#yedekGirdi();
  }

  /** Gerçek zamanda ilerletir; daha fazla kare gerekiyorsa true. */
  adim(gercekMs: number): boolean {
    const dt = Math.min(Math.max(0, gercekMs), DT_UST_MS);
    this.#saniye += dt / 1000;
    if (this.#oynatici && !this.#oynatici.bitti) this.#oynatici.ilerlet(dt);
    else this.#yonetmen.ilerlet(dt);
    for (const z of this.#yonetmen.efektleriAl()) this.efektUygula(z.saat, z.efekt);
    this.#yuruyenler.ilerlet(this.#yonetmen.saat, (h) => this.#yonetmen.gmVardi(h));
    if (this.#gecis) this.#gecisIlerlet(this.#gecis);
    else if (this.#yeniYerlesim && !this.#yuruyenler.yasamVar) this.#yenidenYerlestir();
    this.#yerlestirHepsi();
    this.#iz = izGuncelle(this.#nesneler, this.#iz, this.#yonetmen.saat, this.#basNoktalari);
    this.#artefaktlar.sureDoldu(this.#yonetmen.saat);
    this.#kipSonu();
    return this.#aktif || this.demoCalisiyor || this.#gecis !== null || this.#kip === 'oynatim';
  }

  /** Demo/oynatım bitince (yürüyüş ve geçiş durulunca) kısa bir bekleyişle canlı sahneye ve host girdisine dönülür. */
  #kipSonu(): void {
    if (this.#kip === 'canli' || this.demoCalisiyor || this.#yuruyenler.sayi > 0 || this.#gecis !== null) return;
    this.#kipBitis ??= this.#saniye;
    if ((this.#saniye - this.#kipBitis) * 1000 >= (this.#kip === 'demo' ? DEMO_SON_MS : OYNATIM_SON_MS)) this.demoDurdur();
  }

  /** Model efektini sahneye işler (testler de doğrudan çağırabilir). */
  efektUygula(saat: number, e: Efekt): void {
    switch (e.tur) {
      case 'yuru':
        this.#yuruyenler.ekle(this.#yerlesim, saat, e);
        // Taşınma (pod/kutu olmasa da) yerleşimi değiştirir: yürüyüş bitince yeniden yerleşir.
        if (e.hedef.tur === 'yer' || e.hedef.tur === 'arsiv-kapisi') this.#yeniYerlesim = true;
        return;
      case 'isik-izi':
        this.#iz = { a: e.kaynak, b: e.hedef, bas: saat };
        return;
      case 'pod-kur':
      case 'pod-kaldir':
      case 'kutu-belir':
      case 'kutu-son':
        this.#yeniYerlesim = true;
        return;
      case 'uygulama':
        if (e.port === null) this.#uygulamalar.delete(e.projeId);
        else this.#uygulamalar.set(e.projeId, e.port);
        uygulamaGorselleri(this.#nesneler, this.#uygulamalar);
        return;
      case 'ipucu':
        if (e.metin === null) this.#ipuclari.delete(e.projeId);
        else this.#ipuclari.set(e.projeId, e.metin);
        return;
      case 'artefakt':
        this.#artefaktlar.ekle(e, saat);
        return;
    }
  }

  /** Yaşam döngüsü değişti: yerleşim güncel proje durumlarıyla yeniden hesaplanır, geçişle (plan §12.2). */
  #yenidenYerlestir(): void {
    const projeler = this.#girdi.projeler.map((p) => {
      const yasam: ProjeYasami | undefined = this.#model.proje(p.id)?.yasam;
      return yasam === undefined ? p : { ...p, durum: yasam };
    });
    const eski = this.#yerlesim;
    this.#girdi = { ...this.#girdi, projeler };
    this.#yerlesim = layout(this.#girdi.kurumlar, this.#girdi.odalar, this.#girdi.calisanlar, projeler, this.#secenekler());
    this.#yuruyenler.oturmalariBaslat(this.#yerlesim, this.#yonetmen.saat);
    if (!gecisGerekirMi(eski, this.#yerlesim)) {
      this.#cizim = this.#yerlesim;
      this.#nesneleriKur();
      return;
    }
    this.#gecis = new YerlesimGecisi(eski, this.#yerlesim, this.#saniye);
    const ara = this.#gecis.ara(this.#saniye);
    this.#cizim = ara?.yerlesim ?? this.#yerlesim;
    this.#nesneleriKur({ podOlcek: ara?.podOlcek ?? new Map() });
  }

  /** Geçiş karesi: odalar 0,6 sn, pod duvarları 0,8 sn; bitince son yerleşim bir kez kurulur (gölge dahil). */
  #gecisIlerlet(g: YerlesimGecisi): void {
    const ara = g.ara(this.#saniye);
    this.#cizim = ara?.yerlesim ?? this.#yerlesim;
    if (ara === null) {
      this.#gecis = null;
      this.#nesneleriKur();
    } else if (ofisGuncelle(this.#nesneler, ara.yerlesim, ara.podOlcek)) {
      uygulamaGorselleri(this.#nesneler, this.#uygulamalar);
    } else {
      // Örnek sayısı payı aştı (çok nadir): ara yerleşimle yeniden kur; gölge geçiş sonunda üretilir.
      this.#nesneleriKur({ podOlcek: ara.podOlcek });
      this.#golgeKirli = false;
    }
  }

  #yerlestirHepsi(): void {
    this.#aktif = karakterleriYerlestir({
      nesneler: this.#nesneler, yonetmen: this.#yonetmen, yuruyenler: this.#yuruyenler, yerlesim: this.#yerlesim, cizim: this.#cizim,
      ziyaretciYerleri: this.#ziyaretciYerleri, basNoktalari: this.#basNoktalari, ekranSon: this.#ekranSon, saniye: this.#saniye,
      ortamJestleri: this.ortamJestleri,
    }, this.#yuruyenler.sayi > 0 || this.#iz !== null);
    if (this.#terminaller?.yerlestir(this.#model, this.#cizim, this.#nesneler, this.#saniye)) this.#surum++;
    if (this.#kedi?.yerlestir(this.#cizim, this.#kayitModu, !this.ortamJestleri, this.#basNoktalari)) this.#surum++;
    this.#aktif ||= this.#terminaller?.aktif === true || this.#kedi?.aktif === true;
  }
  /** Etiket planı girdisi: karakterin kanadı/bölgesi, yürüyüp yürümediği, görünümü. */
  karakterDurumlari(): KarakterDurumu[] {
    return [...this.#yonetmen.goruntu()].filter(([id]) => this.#basNoktalari.has(id)).map(([id, g]) => {
      const d = karakterDurumu(this.#yerlesim, id, g, this.#yuruyenler.has(id));
      // Ziyaretçi kimliksizdir: yalnız sağlayıcı rozeti (M7).
      const z = this.#model.ziyaretci(id);
      return z ? { ...d, rozet: SAGLAYICI_ADI[z.saglayici] } : d;
    });
  }

  /** Uygulama portu ve ipucu hapları. */
  ekler(): NoktaEki[] {
    return [
      ...noktaEkleri(this.#uygulamalar, this.#ipuclari, this.#nesneler.mobilya.uygulamaNoktasi, this.#basNoktalari),
      ...this.#artefaktlar.ekler(this.#basNoktalari),
      ...(this.#terminaller?.ekler() ?? []),
      ...(this.#kedi?.ekler() ?? []),
    ];
  }
  /** Patron hapı (çizilen yerleşimde); kayıt modu koruması `patronEkiUret`'te. */
  patronEki(): PatronEki | null { return this.#nesneler.patron ? patronEkiUret(this.#cizim, this.#kayitModu, this.#patronEtiketi) : null; }

  /** Üst bar özeti: çalışan ve limit bekleyen karakter (dış CLI ziyaretçisi sayılmaz) ile uygulama sayısı. */
  ozet(): { readonly calisan: number; readonly limitte: number; readonly uygulama: number } {
    return { ...calisanSay(this.#yonetmen.goruntu(), ziyaretciMi), uygulama: this.#uygulamalar.size };
  }

  /** Sinema odağı: koşan karakterin noktası; yeni koşu başlayınca odak ona kayar (plan §12.8). */
  sinemaOdagi(): Vector3 | null {
    const kosan = [...this.#yonetmen.goruntu()].filter(([id, g]) => kosuyorMu(g) && !ziyaretciMi(id)).map(([id]) => id);
    const yeni = kosan.find((id) => !this.#sinemaOnceki.has(id));
    if (yeni !== undefined || this.#sinemaId === null || !kosan.includes(this.#sinemaId)) this.#sinemaId = yeni ?? kosan.at(-1) ?? null;
    this.#sinemaOnceki = new Set(kosan);
    return this.#sinemaId === null ? null : (this.#basNoktalari.get(this.#sinemaId) ?? null);
  }

  /** Sürükle-bırak için: proje sorumlusunun güncel yaşam durumu (rol çalışanında undefined). */
  projeDurumu(id: string): ProjeYasami | undefined { return this.#model.proje(id)?.yasam; }
  /** Süren yürüyüşün nokta dizisi (navGraph doğrulaması için). */
  yuruyus(id: string): readonly Nokta[] | undefined { return this.#yuruyenler.noktalar(id); }
  /** Pod duvar yükseklik oranı (geçiş dışında 1; kurulumda 0→1, kaldırmada 1→0). */
  podOlcegi(podId: string): number { return this.#gecis?.podOlcegi(podId) ?? 1; }

  /** Etiket projektörü için karakterin baş üstü noktası (canlı) ve tümü (seçim için). */
  basNoktasi(id: string): Vector3 | undefined { return this.#basNoktalari.get(id); }
  basNoktalari(): ReadonlyMap<string, Vector3> { return this.#basNoktalari; }

  birak(): void {
    this.kok.remove(this.#nesneler.kok);
    birak(this.#nesneler.kok);
    this.#amblem.birak();
    this.#terminaller?.birak();
    this.#kedi?.birak();
  }
}
