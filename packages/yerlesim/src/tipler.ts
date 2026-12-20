// Yerleşim girdi/çıktı tipleri (plan §12.1-§12.2, v4 §26.5). 1 birim = 1 m; düzlem x (doğu) – z (güney).

export type ProjeDurumu = 'aktif' | 'gecici' | 'beklemede' | 'arsiv';
export type CalisanTuru = 'rol' | 'yonetim' | 'proje';

// --- Girdi ---

export interface KurumGirdisi {
  readonly id: string;
  readonly ad: string;
  readonly renk?: string | undefined;
  readonly arsiv?: boolean | undefined;
  /** Kendi prestijli kanadı olan kurum (`kisisel` prestijli sayılmaz). */
  readonly prestijli?: boolean | undefined;
  /** Paketli amblem anahtarı; kayıt modunda host göndermez. */
  readonly amblem?: string | undefined;
}

export type OdaTuru = 'standart' | 'ortak-proje';

export interface OdaGirdisi {
  readonly id: string;
  readonly ad: string;
  /** Yoksa oda ortak çekirdektedir. */
  readonly kurum?: string | undefined;
  readonly renk?: string | undefined;
  /** `ortak-proje`: prestijsiz kurumların aktif projelerini alan kurumsuz oda. */
  readonly tur?: OdaTuru | undefined;
  /** Prestijli kurumun açıkça işaretli temsil odası; yoksa sentetik `kanat:<kurum>` temsil eder. */
  readonly temsil?: boolean | undefined;
}

export interface CalisanGirdisi {
  readonly id: string;
  readonly oda: string;
  readonly tur?: CalisanTuru | undefined;
}

export interface ProjeGirdisi {
  /** Yerel projede sorumlu karakterin kimliği de budur. */
  readonly id: string;
  readonly kurum: string;
  readonly durum: ProjeDurumu | 'haric';
  readonly oda?: string | undefined;
  /** Klonu olmayan envanter kaydı: masa/pod/kanepe açılmaz (plan §22.4). */
  readonly uzak?: boolean | undefined;
  /** Görünen ad (ofis.yaml proje `ad`); yalnız etiket içindir, yerleşimi etkilemez. Kayıt modunda gelmez. */
  readonly ad?: string | undefined;
}

export interface YerlesimSecenekleri {
  /** Kayıt modu: Kişisel kanat sahneden tamamen çıkar (v4 §26.5). */
  readonly kayitModu?: boolean | undefined;
  /**
   * Nötr süit ölçüsü (host `suitOdaDolulugu`, bulgu 7): kişisel oda başına oturan sayısı; ad/kimlik yok.
   * Süit genişliği en az bu odaların toplamıdır, böylece girdiden süzülmüş kişisel odalar da ayak izini korur.
   */
  readonly suitOdaDolulugu?: readonly number[] | undefined;
}

// --- Çıktı ---

export interface Nokta {
  readonly x: number;
  readonly z: number;
}

export interface Dikdortgen {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

export type Taraf = 'kuzey' | 'guney';

export interface Bina {
  readonly id: 'ana';
  readonly sinir: Dikdortgen;
}

export type KanatNesneTuru = 'takvim' | 'pano' | 'posta-kutusu' | 'zil';

export interface KanatNesnesi extends Nokta {
  readonly tur: KanatNesneTuru;
}

/**
 * Kanat: bir satır cephesindeki aynı sahipli ardışık oda dizisi (kare düzen, 22 Kas 2026). Sahibin ilk dizisi
 * sahip kimliğini (`cekirdek`, kurum kimliği…), sonrakiler `<sahip>:2`, `<sahip>:3`… alır. Patron süiti iki cepheyi kaplar.
 */
export interface Kanat {
  readonly id: string;
  readonly kurumId: string | null;
  readonly ad: string;
  readonly renk: string | null;
  readonly sinir: Dikdortgen;
  /** Kat planındaki satır (0 = kuzey, patron/GM satırı; 1 = Prestij Galerisi). */
  readonly satir: number;
  /** Kanadın cephesi; patron süitinde null (iki cephe). Sınır cephe şeridi + koridorun o yarısıdır. */
  readonly taraf: Taraf | null;
  /** Satır koridorunun ekseni (z). */
  readonly koridorZ: number;
  readonly girisDugumu: string;
  readonly odaIdleri: readonly string[];
  readonly oturanSayisi: number;
  readonly nesneler: readonly KanatNesnesi[];
  /** Prestijli kurumun kanadı. */
  readonly prestijli: boolean;
  /** Yalnız girdideki amblem anahtarı (kimlikten türetilmez); kayıt modunda her zaman null. */
  readonly amblem: string | null;
}

export interface Oda {
  readonly id: string;
  readonly ad: string;
  readonly kanatId: string;
  readonly kurumId: string | null;
  readonly renk: string | null;
  readonly taraf: Taraf;
  /** Genel müdür cam ofisi. */
  readonly gm: boolean;
  /** Yerleşimin ürettiği oda: kurum temsil odası, sentetik proje odası, kayıt modunda `toplanti`. */
  readonly sentetik: boolean;
  /** Kullanıcının patron odası: oturan yok, koltuk `patronKoltugu` ile. */
  readonly patron: boolean;
  /** Prestijli kurumun temsil odası: satır 1 Prestij Galerisi'nde, genişlik ≥ PRESTIJ_ODA_GENISLIK; boş olabilir. */
  readonly prestijli: boolean;
  /** Ortak proje odası (YAML `tur: ortak-proje` ya da sentetik "Proje Odası N"). */
  readonly ortakProje: boolean;
  readonly sinir: Dikdortgen;
  readonly masa: Dikdortgen;
  readonly kapiId: string;
  readonly kapiDugumu: string;
  /** Kapı önündeki koridor düğümü. */
  readonly teslimDugumu: string;
  readonly oturanlar: readonly string[];
}

export type YerTuru = 'koltuk' | 'kanepe' | 'pod-koltuk' | 'pod-misafir' | 'okuma' | 'raf-kutu' | 'kart';
export type YanBolgeId = 'gecici' | 'salon' | 'arsiv';

export interface Yer extends Nokta {
  readonly id: string;
  readonly tur: YerTuru;
  /** Oda kimliği ya da ortak alan bölgesi. */
  readonly bolge: string;
  readonly kanatId: string | null;
  /** Bakış yönü (y ekseni etrafında, 0 = +z). */
  readonly yon: number;
  /** Raf kutusunda raf katı (0-3); diğerlerinde 0. */
  readonly seviye: number;
  /** Oturan karakter (yerel projede proje kimliği). */
  readonly sahip: string | null;
  readonly projeId: string | null;
  readonly kurumId: string | null;
  readonly renk: string | null;
  readonly uzak: boolean;
  /** Bu yere en yakın navGraph düğümü (koltuklarda yerin kendisi). */
  readonly dugum: string;
}

export interface Kapi extends Nokta {
  readonly id: string;
  readonly genislik: number;
  /** Kapı açıklığının uzandığı eksen. */
  readonly eksen: 'x' | 'z';
  readonly ic: string;
  readonly dis: string;
}

export interface Pod {
  readonly id: string;
  readonly projeId: string;
  readonly kurumId: string;
  readonly renk: string | null;
  readonly sinir: Dikdortgen;
}

/** Yeni İş bölgesinde henüz projesi olmayan hazır pod (masa + koltuk + misafir koltuğu). */
export interface HazirPod {
  readonly id: string;
  readonly sinir: Dikdortgen;
  /** Pod koltuğunun yer kimliği (`tur: 'pod-koltuk'`, sahipsiz; navGraph düğümü). */
  readonly yerId: string;
}

export interface Depolama {
  readonly id: string;
  readonly sinir: Dikdortgen;
  readonly kapasite: number;
  readonly dolu: number;
}

export interface KanepeGrubu {
  readonly id: string;
  readonly sinir: Dikdortgen;
}

export type SalonDekorTuru = 'kanepe-grubu' | 'okuma-kosesi' | 'kahve-bari' | 'bitki';

/**
 * Ortak alan süs öğesi: Bekleme Salonu'nun derinlik fazlası ve boş ızgara hücreleri (`salon-dekor:*`), Yeni İş'in
 * son pod satırındaki boş hücreler (`gecici-dekor:*`). Oturma yeri ya da navGraph düğümü yok.
 */
export interface SalonDekoru extends Nokta {
  readonly id: string;
  readonly tur: SalonDekorTuru;
  /** Bakış yönü (0 = +z). */
  readonly yon: number;
  /** Kapladığı taban alanı (x, z merkezdir). */
  readonly sinir: Dikdortgen;
}

export interface YanBolge {
  readonly id: YanBolgeId;
  readonly ad: string;
  readonly sinir: Dikdortgen;
  readonly kapiDugumu: string;
  readonly bos: boolean;
  /** LOD toplu hapı için (plan §12.5): yerel ve uzak ayrı sayılır. */
  readonly sayac: { readonly yerel: number; readonly uzak: number };
}

/** Ortak alan bloğu (eski yan bina; ad uyumluluk için korunur). */
export interface YanBina {
  readonly bolgeler: readonly YanBolge[];
  readonly podlar: readonly Pod[];
  /** Yeni İş bölgesinin boş podları: dolu podlara ek olarak her zaman tam YENI_IS_MIN_MASA. */
  readonly hazirPodlar: readonly HazirPod[];
  readonly kanepeGruplari: readonly KanepeGrubu[];
  readonly rafUniteleri: readonly Depolama[];
  readonly kartliklar: readonly Depolama[];
  readonly kahveKosesi: Nokta;
  /** Ortak alan dekoru (kanepe grubu/okuma köşesi/kahve barı/bitki): salon ve Yeni İş boş hücreleri; deterministik. */
  readonly dekorlar: readonly SalonDekoru[];
}

export interface Tabela extends Nokta {
  readonly id: string;
  readonly tur: 'ofis' | 'kurum';
  readonly kanatId: string;
}

export type NavDugumTuru =
  | 'yer' | 'sira' | 'oda-kapi' | 'teslim' | 'koridor' | 'kanat-giris'
  | 'omurga' | 'bolge-kapi';

export interface NavDugum extends Nokta {
  readonly id: string;
  readonly tur: NavDugumTuru;
  /** Kanat düğümünde kanat kimliği; ortak alan bloğunda null. */
  readonly kanatId: string | null;
}

export interface NavKenar {
  readonly a: string;
  readonly b: string;
  readonly uzunluk: number;
}

export interface NavGraph {
  readonly dugumler: readonly NavDugum[];
  readonly kenarlar: readonly NavKenar[];
}

export interface Sinirlar {
  /** Tek binanın dış duvarı (kare düzen, 22 Kas 2026). */
  readonly ana: Dikdortgen;
  /** yan = ortak alan bloğu (eski yan bina): omurga + bölgeler, ana binanın içinde doğu kenarda. */
  readonly yan: Dikdortgen;
}

export interface Yerlesim {
  readonly binalar: readonly Bina[];
  readonly kanatlar: readonly Kanat[];
  readonly odalar: readonly Oda[];
  readonly yerler: readonly Yer[];
  readonly kapilar: readonly Kapi[];
  readonly tabelalar: readonly Tabela[];
  readonly yanBina: YanBina;
  readonly navGraph: NavGraph;
  readonly sinirlar: Sinirlar;
  /** Yerleşimi bozmayan yapılandırma tutarsızlıkları (ör. kanadı dışında oda isteyen proje). */
  readonly uyarilar: readonly string[];
}
