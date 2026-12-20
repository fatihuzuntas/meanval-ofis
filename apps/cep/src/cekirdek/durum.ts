// Tek kaynak durum deposu (useSyncExternalStore uyumlu) ve Mac yüklerinin saf uygulanışı.
import type { IsSorusu, KotaOzetYuku, MacYuk, TelYukTuru, YoneticiListeYuku } from '@ofis/mobil-protokol';
import type { GidenDurumu, GidenKayit, PushDurumu } from './depo.js';
import { BOS_MASA, isListeUygula, masaMaskele, masaOlayEkle, type MasaDurumu } from './masaIsleri.js';
import { terminalKartlariUygula } from './terminalKartlari.js';
import { yoneticiMaskele, yoneticiYukUygula } from './yonetici.js';

export type ProjeListesi = Extract<MacYuk, { tur: 'proje.liste' }>;
export type OnayListesi = Extract<MacYuk, { tur: 'onay.liste' }>;
export type OrtamOzeti = Extract<MacYuk, { tur: 'ortam.ozet' }>;
export type BugunPaketi = Extract<MacYuk, { tur: 'bugun.paket' }>;
export type OturumBilgisi = { durum: 'acik' | 'kapali' | 'kilitli'; bitis: number | null; kalanDeneme?: number | undefined };

/** PWA iş kartı durumları (§11). */
export type IsKartiDurumu = 'telefonda' | 'rolede' | 'mac_aldi' | 'planlandi' | 'plan_bekliyor' | 'calisiyor' | 'onay_bekliyor'
  | 'bitti' | 'hata' | 'iptal' | 'ret' | 'belirsiz' | 'suresi_doldu';

export const SON_DURUMLAR: ReadonlySet<IsKartiDurumu> = new Set(['bitti', 'hata', 'iptal', 'ret', 'belirsiz', 'suresi_doldu']);
/** Mac'in bitirdiği (görevi olan) son durumlar: yalnız bunlara yanıt verilebilir. */
export const MAC_SONU: ReadonlySet<IsKartiDurumu> = new Set(['bitti', 'hata', 'iptal']);
const YANIT_EN_COK = 20;

export type IsOlayi = { ts: number; tur: string; ozet: string };
/** `adet` karttaki toplam fotoğraf (Mac sınırı 6); `parca`/`giden`/`hata` son gönderilen grubun (`sahip`) ilerlemesi. */
export type FotoIlerlemesi = { adet: number; parca: number; giden: number; hata?: boolean | undefined; sahip?: string | undefined };

export type IsKarti = {
  islemId: string;
  metin: string;
  projeId?: string | undefined;
  calisanId?: string | undefined;
  durum: IsKartiDurumu;
  kod?: string | undefined;
  mesaj?: string | undefined;
  gorevId?: string | undefined;
  baslik?: string | undefined;
  adimlar?: { calisanId: string; durum: string }[] | undefined;
  olaylar: IsOlayi[];
  ozet?: string | undefined;
  /** Ajanın seçenekli sorusu (son `is.sonuc`); yanıtla yeniden açılınca düşer. */
  soru?: IsSorusu | undefined;
  /** Bitmiş işe telefondan verilen yanıtlar (eskiden yeniye; durumu `islemler[islemId]`). */
  yanitlar?: { islemId: string; metin: string; zaman: number; foto?: number | undefined }[] | undefined;
  foto?: FotoIlerlemesi | undefined;
  /** Kayıt modu açılınca içerik silindi (yalnız nötr alanlar kaldı). */
  gizli?: boolean | undefined;
  terminal?: true | undefined; // gömülü terminale gitti; durum is.liste terminal satırından (terminalKartlari.ts)
  olusturuldu: number;
  guncellendi: number;
};

export type IslemKaydi = {
  tur: TelYukTuru;
  durum: 'gonderiliyor' | 'rolede' | 'tamam' | 'zaten' | 'ret' | 'belirsiz' | 'suresi_doldu';
  kod?: string | undefined;
  mesaj?: string | undefined;
  zaman: number;
};

export type BaglantiDurumu = 'kapali' | 'baglaniyor' | 'canli' | 'bekliyor' | 'iptal';

export type CepAnlik = {
  hazir: boolean;
  eslesme: 'yok' | 'bekliyor' | 'etkin' | 'iptal';
  baglanti: BaglantiDurumu;
  mac: { cevrimici: boolean; sonGorulme: number | null };
  pushDurumu: PushDurumu | null;
  modRev: number;
  /** Art arda gelen, yerel modRev'den düşük ayrı kayit.modu zarfı sayısı (yalnız bellekte). */
  eskiKayitSayisi: number;
  kayit: { acik: boolean; sonKapali: number | null };
  bugun: BugunPaketi | null;
  projeler: ProjeListesi | null;
  onaylar: OnayListesi | null;
  ortam: OrtamOzeti | null;
  oturum: OturumBilgisi | null;
  isler: IsKarti[];
  islemler: Record<string, IslemKaydi>;
  masa: MasaDurumu;
  kota: KotaOzetYuku | null;
  yonetici: YoneticiListeYuku | null; // yalnız bellek (yonetici.ts)
};

export const BOS_ANLIK: CepAnlik = {
  hazir: false,
  eslesme: 'yok',
  baglanti: 'kapali',
  mac: { cevrimici: false, sonGorulme: null },
  pushDurumu: null,
  modRev: 0,
  eskiKayitSayisi: 0,
  kayit: { acik: false, sonKapali: null },
  bugun: null,
  projeler: null,
  onaylar: null,
  ortam: null,
  oturum: null,
  isler: [],
  islemler: {},
  masa: BOS_MASA,
  kota: null,
  yonetici: null,
};

/** Bu kadar art arda eski kayit.modu zarfı: host veritabanı geri gitmiş olabilir. */
export const ESKI_KAYIT_ESIGI = 2;

export function modRevUyarisiVarMi(a: Pick<CepAnlik, 'eskiKayitSayisi'>): boolean {
  return a.eskiKayitSayisi >= ESKI_KAYIT_ESIGI;
}

/** Reddedilen eski kayit.modu zarfını sayar; başka hiçbir alan değişmez. */
export function eskiKayitSay(a: CepAnlik): CepAnlik {
  return { ...a, eskiKayitSayisi: a.eskiKayitSayisi + 1 };
}

/** Hassas alan tazelik penceresi (§11). */
export const TAZELIK_MS = 15 * 60_000;
const IS_KARTI_EN_COK = 100;
const ISLEM_EN_COK = 50;
const OLAY_EN_COK = 200;

/** Hassas sınıflı alanlar yalnız Mac şu an çevrimiçiyse ya da son acik:false 15 dk'dan yeniyse görünür. */
export function hassasGorunurMu(a: Pick<CepAnlik, 'mac' | 'kayit'>, simdi: number): boolean {
  if (a.kayit.acik) return false;
  if (a.mac.cevrimici) return true;
  return a.kayit.sonKapali !== null && simdi - a.kayit.sonKapali < TAZELIK_MS;
}

/** Kayıt modu: kartta yalnız nötr alanlar kalır (metin, başlık, proje, olay, sonuç, mesaj silinir). */
export function isKartiMaskele(k: IsKarti): IsKarti {
  const yanitlar = k.yanitlar?.filter((y) => y.foto !== undefined).map((y) => ({ ...y, metin: '' }));
  return {
    islemId: k.islemId,
    metin: '',
    durum: k.durum,
    ...(k.kod === undefined ? {} : { kod: k.kod }),
    ...(k.gorevId === undefined ? {} : { gorevId: k.gorevId }),
    ...(k.terminal === undefined ? {} : { terminal: k.terminal }),
    ...(k.calisanId === undefined ? {} : { calisanId: k.calisanId }),
    ...(k.foto === undefined ? {} : { foto: k.foto }),
    ...(!yanitlar?.length ? {} : { yanitlar }),
    olaylar: [],
    gizli: true,
    olusturuldu: k.olusturuldu,
    guncellendi: k.guncellendi,
  };
}

/** Kayıt modu: iş kartları ve işlem kayıtlarındaki serbest metin silinir. */
export function islerMaskele(a: Pick<CepAnlik, 'isler' | 'islemler'>): Pick<CepAnlik, 'isler' | 'islemler'> {
  const islemler: Record<string, IslemKaydi> = {};
  for (const [id, k] of Object.entries(a.islemler)) {
    islemler[id] = { tur: k.tur, durum: k.durum, zaman: k.zaman, ...(k.kod === undefined ? {} : { kod: k.kod }) };
  }
  return { isler: a.isler.map(isKartiMaskele), islemler };
}

type Dinleyici = () => void;
export class DurumDeposu {
  private a: CepAnlik;
  private readonly dinleyiciler = new Set<Dinleyici>();

  constructor(baslangic: CepAnlik = BOS_ANLIK) {
    this.a = baslangic;
  }

  readonly abone = (fn: Dinleyici): (() => void) => {
    this.dinleyiciler.add(fn);
    return () => this.dinleyiciler.delete(fn);
  };

  readonly anlik = (): CepAnlik => this.a;

  guncelle(fn: (a: CepAnlik) => CepAnlik): void {
    const yeni = fn(this.a);
    if (yeni === this.a) return;
    this.a = yeni;
    for (const d of this.dinleyiciler) d();
  }
}

/** Önbellek anahtarları: uygulanan yükün hangi kalıcı dilimi değiştirdiği. */
export type OnbellekDilimi = 'meta' | 'bugun' | 'proje' | 'onay' | 'ortam' | 'oturum' | 'isler' | 'masa' | 'kota';

export type UygulamaSonucu = { anlik: CepAnlik; dilimler: OnbellekDilimi[]; hassasSil: boolean } | null;

function asamaDurumu(asama: string): IsKartiDurumu {
  return asama === 'alindi' ? 'mac_aldi' : (asama as IsKartiDurumu);
}

function kartGuncelle(a: CepAnlik, kosul: (k: IsKarti) => boolean, fn: (k: IsKarti) => IsKarti): CepAnlik {
  let degisti = false;
  const isler = a.isler.map((k) => {
    if (!kosul(k)) return k;
    const yeni = fn(k);
    if (yeni !== k) degisti = true;
    return yeni;
  });
  return degisti ? { ...a, isler } : a;
}

function islemSonucUygula(a: CepAnlik, y: Extract<MacYuk, { tur: 'islem.sonuc' }>, simdi: number): CepAnlik {
  let sonraki = kartGuncelle(
    a,
    (k) => k.islemId === y.islemId,
    (k) => {
      if (y.durum === 'zaten') return y.gorevId !== undefined && k.gorevId === undefined ? { ...k, gorevId: y.gorevId } : k;
      if (y.durum === 'tamam') {
        const durum = k.durum === 'telefonda' || k.durum === 'rolede' ? 'mac_aldi' : k.durum;
        return { ...k, durum, ...(y.gorevId === undefined ? {} : { gorevId: y.gorevId }), guncellendi: simdi };
      }
      const ek = { ...(y.kod === undefined ? {} : { kod: y.kod }), ...(y.mesaj === undefined ? {} : { mesaj: y.mesaj }) };
      return { ...k, durum: y.durum, ...ek, guncellendi: simdi };
    },
  );
  const islem = sonraki.islemler[y.islemId];
  if (islem !== undefined) {
    const kayit: IslemKaydi = {
      tur: islem.tur,
      durum: y.durum,
      zaman: simdi,
      ...(y.kod === undefined ? {} : { kod: y.kod }),
      ...(y.mesaj === undefined ? {} : { mesaj: y.mesaj }),
    };
    sonraki = { ...sonraki, islemler: { ...sonraki.islemler, [y.islemId]: kayit } };
  }
  if (y.oturum !== undefined) sonraki = { ...sonraki, oturum: { durum: y.oturum.durum, bitis: y.oturum.bitis } };
  return sonraki;
}

function isDurumUygula(a: CepAnlik, y: Extract<MacYuk, { tur: 'is.durum' }>): CepAnlik {
  return kartGuncelle(
    a,
    (k) => k.islemId === y.islemId,
    (k) => {
      const yeni = asamaDurumu(y.asama);
      // Son durumdan geri dönülmez; tek istisna Mac'in bitirdiği işin yanıtla yeniden açılması (daha yeni is.durum).
      const yenidenAcilir = MAC_SONU.has(k.durum) && y.guncellendi > k.guncellendi;
      if (SON_DURUMLAR.has(k.durum) && !SON_DURUMLAR.has(yeni) && !yenidenAcilir) return k;
      if (y.guncellendi < k.guncellendi && !SON_DURUMLAR.has(yeni)) return k;
      const temel: IsKarti = { ...k };
      // Yeniden açılan kartta önceki ret/hata metni kalmaz.
      if (yenidenAcilir && !SON_DURUMLAR.has(yeni)) { delete temel.kod; delete temel.mesaj; delete temel.soru; }
      return {
        ...temel,
        durum: yeni,
        gorevId: y.gorevId,
        guncellendi: y.guncellendi,
        ...(y.baslik === undefined ? {} : { baslik: y.baslik }),
        ...(y.adimlar === undefined ? {} : { adimlar: y.adimlar }),
      };
    },
  );
}

/**
 * Mac yükünü uygular; eski modRev ya da ilgisiz yük null döner (atılır).
 * `macZamani`: Mac'in imzaladığı zarf zamanı; tazelik penceresi telefona ulaşmadan değil bundan başlar.
 */
export function macYukUygula(a: CepAnlik, y: MacYuk, simdi: number, macZamani: number = simdi): UygulamaSonucu {
  if (y.modRev < a.modRev) return null;
  const temel: CepAnlik = y.modRev > a.modRev ? { ...a, modRev: y.modRev } : a;
  const metaDilim: OnbellekDilimi[] = temel === a ? [] : ['meta'];
  switch (y.tur) {
    case 'kayit.modu': {
      // Gelecek zamanlı imza tazeliği uzatmasın; eski zarf daha yeni bir kapanışı geri almasın.
      const kapanis = Math.min(macZamani, simdi);
      const sonKapali = y.acik ? a.kayit.sonKapali : Math.max(a.kayit.sonKapali ?? kapanis, kapanis);
      const kayit = { acik: y.acik, sonKapali };
      // Güncel zarf kabul edildi: eski zarf sayacı ve uyarı temizlenir.
      if (!y.acik) return { anlik: { ...temel, kayit, eskiKayitSayisi: 0 }, dilimler: ['meta'], hassasSil: false };
      const anlik = { ...temel, kayit, eskiKayitSayisi: 0, bugun: null, projeler: null, onaylar: null, ortam: null, ...islerMaskele(temel), masa: masaMaskele(temel.masa), yonetici: yoneticiMaskele(temel.yonetici) };
      return { anlik, dilimler: ['meta', 'isler', 'masa'], hassasSil: true };
    }
    case 'bugun.paket':
      return { anlik: { ...temel, bugun: y }, dilimler: [...metaDilim, 'bugun'], hassasSil: false };
    case 'proje.liste':
      return { anlik: { ...temel, projeler: y }, dilimler: [...metaDilim, 'proje'], hassasSil: false };
    case 'onay.liste':
      return { anlik: { ...temel, onaylar: y }, dilimler: [...metaDilim, 'onay'], hassasSil: false };
    case 'ortam.ozet':
      return { anlik: { ...temel, ortam: y }, dilimler: [...metaDilim, 'ortam'], hassasSil: false };
    case 'oturum.durum': {
      const oturum: OturumBilgisi = {
        durum: y.durum,
        bitis: y.bitis,
        ...(y.kalanDeneme === undefined ? {} : { kalanDeneme: y.kalanDeneme }),
      };
      return { anlik: { ...temel, oturum }, dilimler: [...metaDilim, 'oturum'], hassasSil: false };
    }
    case 'islem.sonuc':
      return { anlik: islemSonucUygula(temel, y, simdi), dilimler: [...metaDilim, 'isler', 'oturum'], hassasSil: false };
    case 'is.durum':
      return { anlik: isDurumUygula(temel, y), dilimler: [...metaDilim, 'isler'], hassasSil: false };
    case 'is.olay': {
      const anlik = kartGuncelle(
        temel,
        (k) => k.gorevId === y.gorevId,
        (k) => ({ ...k, olaylar: [...k.olaylar, ...y.olaylar].slice(-OLAY_EN_COK) }),
      );
      const masa = temel.kayit.acik ? temel.masa : masaOlayEkle(temel.masa, y.gorevId, y.olaylar);
      if (masa === temel.masa) return { anlik, dilimler: [...metaDilim, 'isler'], hassasSil: false };
      return { anlik: { ...anlik, masa }, dilimler: [...metaDilim, 'isler', 'masa'], hassasSil: false };
    }
    case 'is.sonuc': {
      const anlik = kartGuncelle(
        temel,
        (k) => k.islemId === y.islemId,
        (k) => {
          const yeni: IsKarti = { ...k, durum: y.durum, gorevId: y.gorevId, ozet: y.ozet, guncellendi: Math.max(k.guncellendi, y.bitti) };
          if (y.soru === undefined) delete yeni.soru;
          else yeni.soru = y.soru;
          return yeni;
        },
      );
      return { anlik, dilimler: [...metaDilim, 'isler'], hassasSil: false };
    }
    case 'is.liste': {
      const masa = isListeUygula(temel.masa, y, temel.kayit.acik);
      if (masa === temel.masa) return null;
      // Terminale giden telefon işlerinin kartları terminal satırlarından güncellenir.
      const isler = terminalKartlariUygula(temel.isler, masa.liste?.terminaller, simdi);
      const dilim: OnbellekDilimi[] = isler === temel.isler ? ['masa'] : ['masa', 'isler'];
      return { anlik: { ...temel, masa, isler }, dilimler: [...metaDilim, ...dilim], hassasSil: false };
    }
    case 'kota.ozet': // Eski revizyon (sırası bozulmuş zarf) yenisini ezmez.
      return temel.kota !== null && y.rev < temel.kota.rev ? null : { anlik: { ...temel, kota: y }, dilimler: [...metaDilim, 'kota'], hassasSil: false };
    case 'yonetici.liste': return yoneticiYukUygula(temel, y, metaDilim); // önbelleğe yazılmaz
    case 'terminal.ekran': return null; // Canlı ekran anlıkta tutulmaz: isleyici.ts terminalEkran.ts deposuna yazar.
  }
}

/** Bitmiş işe yanıt: karta yanıt satırı ve işlem kaydı eklenir; kart Mac'in `is.durum`'uyla yeniden açılır. */
export function isYanitiEkle(a: CepAnlik, kartIslemId: string, islemId: string, metin: string, simdi: number, foto?: FotoIlerlemesi): CepAnlik {
  const yanit = { islemId, metin, zaman: simdi, ...(foto === undefined ? {} : { foto: foto.adet }) };
  const sonraki = kartGuncelle(a, (k) => k.islemId === kartIslemId, (k) => {
    const yanitlar = [...(k.yanitlar ?? []), yanit].slice(-YANIT_EN_COK);
    // Yeni grup önceki grubun hatasını taşımaz; adet toplam kalır (görev başına sınır).
    return foto === undefined ? { ...k, yanitlar } : { ...k, yanitlar, foto: { ...foto, adet: (k.foto?.adet ?? 0) + foto.adet } };
  });
  return islemKaydiEkle(sonraki, islemId, 'is.yanitla', simdi);
}

/** Kartın izlediği fotoğraf grubunun sahibi (eski kartta iş kimliği). */
export function fotoSahibi(k: IsKarti): string {
  return k.foto?.sahip ?? k.islemId;
}

export function fotoIlerlet(a: CepAnlik, sahip: string | undefined, durum: GidenDurumu): CepAnlik {
  if (sahip === undefined || durum === 'telefonda' || durum === 'kapandi') return a;
  return kartGuncelle(a, (k) => k.foto !== undefined && fotoSahibi(k) === sahip, (k) => {
    const foto = k.foto;
    if (foto === undefined) return k;
    if (durum === 'rolede') return foto.giden >= foto.parca ? k : { ...k, foto: { ...foto, giden: foto.giden + 1 } };
    return foto.hata === true ? k : { ...k, foto: { ...foto, hata: true } };
  });
}

/** Yeni iş kartı (telefonda); en yeni üstte, en çok 100 kart. */
export function isKartiEkle(a: CepAnlik, k: IsKarti): CepAnlik {
  if (a.isler.some((m) => m.islemId === k.islemId)) return a;
  return { ...a, isler: [k, ...a.isler].slice(0, IS_KARTI_EN_COK) };
}

/** Giden kutusundan gelen teslim durumu: rolede yalnız telefonda iken; suresi_doldu son durum değilse. */
export function gidenDurumuUygula(a: CepAnlik, islemId: string, durum: 'rolede' | 'suresi_doldu', simdi: number): CepAnlik {
  let sonraki = kartGuncelle(
    a,
    (k) => k.islemId === islemId,
    (k) => {
      if (durum === 'rolede') return k.durum === 'telefonda' ? { ...k, durum, guncellendi: simdi } : k;
      return SON_DURUMLAR.has(k.durum) ? k : { ...k, durum, guncellendi: simdi };
    },
  );
  const islem = sonraki.islemler[islemId];
  if (islem !== undefined && (islem.durum === 'gonderiliyor' || islem.durum === 'rolede')) {
    sonraki = { ...sonraki, islemler: { ...sonraki.islemler, [islemId]: { ...islem, durum, zaman: simdi } } };
  }
  return sonraki;
}

export function gidenKaydiUygula(a: CepAnlik, k: GidenKayit, simdi: number): CepAnlik {
  if (k.durum === 'rolede' || k.durum === 'suresi_doldu') return gidenDurumuUygula(a, k.islemId, k.durum, simdi);
  if (k.durum !== 'reddedildi') return a;
  const sonraki = kartGuncelle(a, (x) => x.islemId === k.islemId,
    (x) => ({ ...x, durum: 'ret', kod: k.hataKodu, guncellendi: simdi }));
  const islem = sonraki.islemler[k.islemId];
  return islem === undefined ? sonraki : {
    ...sonraki, islemler: { ...sonraki.islemler, [k.islemId]: { ...islem, durum: 'ret', kod: k.hataKodu } },
  };
}

/** Kart dışı işlem kaydı (onay, oturum, hatırlatma...); en çok 50. */
export function islemKaydiEkle(a: CepAnlik, islemId: string, tur: TelYukTuru, simdi: number): CepAnlik {
  const girdiler = Object.entries({ ...a.islemler, [islemId]: { tur, durum: 'gonderiliyor', zaman: simdi } as IslemKaydi });
  girdiler.sort((x, y) => y[1].zaman - x[1].zaman);
  return { ...a, islemler: Object.fromEntries(girdiler.slice(0, ISLEM_EN_COK)) };
}
