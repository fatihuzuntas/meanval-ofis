// E2E giden kutusu: yük → zarf (Mac X'ine mühür, telefon Ed imzası) → kalıcı yaz → WS ya da HTTP yedek.
// Durumlar: telefonda → rolede (röle alindi) → kapandi (islem.sonuc) | suresi_doldu | reddedildi.
import {
  bitisHesapla,
  GUN_MS,
  geriCekilmeMs,
  MAC_KIMLIGI,
  TUR_SINIFI,
  zarfBitisi,
  zarfOlustur,
  type TelYuk,
  type Zarf,
} from '@ofis/mobil-protokol';
import type { CepDepo, GidenKayit, GidenSonucu } from './depo.js';
import { roleHatasiMi } from './roleIstemci.js';

/** Yeniden denemesi anlamsız röle kodları. */
const KALICI_KODLAR: ReadonlySet<string> = new Set([
  'gecersiz_istek',
  'imza_gecersiz',
  'cok_buyuk',
  'cihaz_iptal',
  'cihaz_yok',
  'yetkisiz',
]);
/** WS ile gönderilen zarf için `alindi` bekleme süresi; dolarsa yeniden denenir (röle id ile tekilleştirir). */
export const WS_ALINDI_BEKLEME_MS = 15_000;
/** Fotoğraf parçası gibi büyük zarfta WS `alindi` bekleme süresi (yavaş mobil hatta yükleme sürer). */
export const WS_ALINDI_BUYUK_MS = 60_000;
/** Telefonda henüz gönderilmemiş fotoğraf zarflarının toplam şifreli boyut sınırı (karakter). */
export const EK_BEKLEYEN_EN_COK = 24 * 1024 * 1024;
const SAKLAMA_MS = GUN_MS;
const BUYUK_ZARF = 65_536;

export function httpZamanAsimiMs(zarf: Zarf): number {
  return zarf.sifreli.length > BUYUK_ZARF ? 30_000 : 5_000;
}

export function wsAlindiBeklemeMs(zarf: Zarf): number {
  return zarf.sifreli.length > BUYUK_ZARF ? WS_ALINDI_BUYUK_MS : WS_ALINDI_BEKLEME_MS;
}

/** Kayıt yazılamadığında kart kodu: eşleme yok, fotoğraf kuyruğu dolu ya da tarayıcı depolaması dolu. */
export function kayitHataKodu(h: unknown): string {
  if (h instanceof GidenDoluHatasi) return 'telefon_kuyrugu_dolu';
  return (h as { name?: unknown } | null)?.name === 'QuotaExceededError' ? 'telefon_depo_dolu' : 'cihaz_yok';
}

type GidenEkleri = Pick<GidenKayit, 'onkosul' | 'sahip'>;

export type Tasiyici = {
  /** WS açıksa çerçeveyi gönderir ve true döner. */
  wsGonder(zarf: Zarf): boolean;
  /** `POST /v1/zarf`; hata RoleHatasi fırlatır. */
  httpGonder(zarf: Zarf): Promise<void>;
};

export type GidenKutusuBagimliliklari = {
  depo: CepDepo;
  saat: () => number;
  tasiyici: Tasiyici;
  /** Bugün paketindeki isTtlSaat (yoksa 72). */
  isTtlSaat: () => number;
  olay?: (k: GidenKayit) => void | Promise<void>;
  rastgele?: () => number;
};

export class EslenmediHatasi extends Error {
  constructor() {
    super('cihaz eşlenmedi');
    this.name = 'EslenmediHatasi';
  }
}

export class GidenDoluHatasi extends Error {
  constructor() {
    super('fotoğraf kuyruğu dolu');
    this.name = 'GidenDoluHatasi';
  }
}

/** WS ile gönderilip `alindi` beklenen kayıt: zorla boşaltma bile yeniden göndermez (çift yükleme olmasın). */
function wsBekliyor(k: GidenKayit, simdi: number): boolean {
  return k.deneme > 0 && k.hataKodu === undefined && k.sonrakiDeneme > simdi;
}

export class GidenKutusu {
  private sira: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: GidenKutusuBagimliliklari) {}

  /** Sayfa ve worker aynı kaydı eşzamanlı değiştirmesin. */
  private sirali<T>(fn: () => Promise<T>): Promise<T> {
    const calistir = () => {
      const kilitler = globalThis.navigator?.locks;
      return kilitler === undefined ? fn() : kilitler.request('meanval-cep-giden', fn);
    };
    const sonuc = this.sira.then(calistir, calistir);
    this.sira = sonuc.catch(() => undefined);
    return sonuc;
  }

  /**
   * Röleye ulaşan ya da kapanan fotoğraf parçası yeniden gönderilmez: şifreli gövde atılır (kutu şişmesin).
   * Bir parça düşerse aynı işin bekleyen parçaları da düşer (boşuna yüklenmesin; iş önkoşuldan reddedilir).
   */
  private async yaz(k: GidenKayit): Promise<void> {
    const hafif = k.tur === 'is.ek' && k.durum !== 'telefonda' && k.zarf.sifreli !== '' ? { ...k, zarf: { ...k.zarf, sifreli: '' } } : k;
    await this.d.depo.gidenYaz(hafif);
    await this.d.olay?.(hafif);
    if (k.tur === 'is.ek' && k.sahip !== undefined && (k.durum === 'reddedildi' || k.durum === 'suresi_doldu')) {
      await this.dusur((x) => x.tur === 'is.ek' && x.sahip === k.sahip, 'ek_gonderilemedi');
    }
  }

  /** Eşleşen 'telefonda' kayıtları reddedildi yapar (zincirleme düşürme kaydı değiştirmiş olabilir: yeniden okunur). */
  private async dusur(eslesir: (k: GidenKayit) => boolean, hataKodu: string): Promise<void> {
    for (const { islemId } of (await this.d.depo.gidenListe()).filter((x) => x.durum === 'telefonda' && eslesir(x))) {
      const x = await this.d.depo.gidenAl(islemId);
      if (x?.durum === 'telefonda') await this.yaz({ ...x, durum: 'reddedildi', hataKodu });
    }
  }

  /** Kuyruktan iptal: röleye hiç gitmemiş iş ve fotoğraf parçaları telefonda düşer (Mac'e iptal ayrıca gider). */
  iptalEt(hedefIslemId: string): Promise<void> {
    const simdi = this.d.saat();
    return this.sirali(() => this.dusur((x) => (x.islemId === hedefIslemId || x.sahip === hedefIslemId) && !wsBekliyor(x, simdi), 'iptal'));
  }

  /** Yük ekler; aynı islemId zaten varsa aynı zarf yeniden kullanılır. */
  ekle(yuk: TelYuk, ek?: GidenEkleri): Promise<GidenKayit> {
    return this.sirali(async () => {
      const mevcut = await this.d.depo.gidenAl(yuk.islemId);
      const kayit = mevcut ?? await this.kaydet(yuk, ek);
      if (kayit.durum !== 'telefonda') return kayit;
      const sonuc = await this.gonder(kayit);
      if (sonuc.durum === 'rolede') await this.bagimlilariGonder(sonuc.islemId);
      return sonuc;
    });
  }

  /**
   * Fotoğraf parçaları ve asıl işlem önce bellekte mühürlenir, sonra tek depo işleminde yazılır: yarıda kalan
   * yazım yetim parça bırakmaz. Bekleyen fotoğraf baytı sınırı aşılırsa hiçbiri yazılmaz.
   */
  topluEkle(girdiler: readonly { yuk: TelYuk; ek: GidenEkleri }[]): Promise<void> {
    return this.sirali(async () => {
      const kayitlar: GidenKayit[] = [];
      for (const { yuk, ek } of girdiler) {
        if (await this.d.depo.gidenAl(yuk.islemId) !== null) continue;
        kayitlar.push(await this.olustur(yuk, ek));
      }
      const ekBayti = (l: readonly GidenKayit[]) =>
        l.reduce((t, k) => t + (k.tur === 'is.ek' && k.durum === 'telefonda' ? k.zarf.sifreli.length : 0), 0);
      if (ekBayti(await this.d.depo.gidenListe()) + ekBayti(kayitlar) > EK_BEKLEYEN_EN_COK) throw new GidenDoluHatasi();
      await this.d.depo.gidenTopluYaz(kayitlar);
      for (const k of kayitlar) await this.d.olay?.(k);
    });
  }

  private async kaydet(yuk: TelYuk, ek?: GidenEkleri): Promise<GidenKayit> {
    const kayit = await this.olustur(yuk, ek);
    await this.yaz(kayit);
    return kayit;
  }

  private async olustur(yuk: TelYuk, ek?: GidenEkleri): Promise<GidenKayit> {
    const [anahtarlar, esleme] = await Promise.all([this.d.depo.anahtarlarAl(), this.d.depo.eslemeAl()]);
    if (anahtarlar === null || esleme === null || esleme.durum !== 'etkin') throw new EslenmediHatasi();
    const sira = await this.d.depo.siraArtir();
    const zaman = this.d.saat();
    // Başlık sınıf taşımaz; kısa ömür yerelde ve Mac'te denetlenir.
    const zarf = await zarfOlustur({
      yon: 'tm',
      gonderen: esleme.cihazId,
      alici: MAC_KIMLIGI,
      sira,
      zaman,
      bitis: zarfBitisi('tm', zaman, this.d.isTtlSaat()),
      birlesim: null,
      canli: false,
      yuk,
      gonderenEd: anahtarlar.e.gizli,
      aliciX: esleme.macX,
    });
    const kayit: GidenKayit = {
      islemId: yuk.islemId,
      zarfId: zarf.id,
      tur: yuk.tur,
      zarf,
      durum: 'telefonda',
      olusturuldu: zaman,
      deneme: 0,
      sonrakiDeneme: zaman,
      ...ek,
    };
    return kayit;
  }

  /** Yükün anlamsal bitişi (ör. anlık 10 dk); zarf bitişinden önce olabilir. */
  private yukBitisi(k: GidenKayit): number {
    return Math.min(k.zarf.bitis, bitisHesapla(TUR_SINIFI[k.tur], k.zarf.zaman, this.d.isTtlSaat()));
  }

  private async gonder(kayit: GidenKayit, zorla = false): Promise<GidenKayit> {
    if (kayit.onkosul !== undefined && kayit.onkosul.length > 0) {
      const kosullar = await Promise.all(kayit.onkosul.map((id) => this.d.depo.gidenAl(id)));
      if (kosullar.some((x) => x?.durum === 'reddedildi' || x?.durum === 'suresi_doldu')) {
        const ret: GidenKayit = { ...kayit, durum: 'reddedildi', hataKodu: 'ek_gonderilemedi' };
        await this.yaz(ret);
        return ret;
      }
      if (kosullar.some((x) => x?.durum === 'telefonda')) return kayit;
    }
    const k = zorla ? { ...kayit, sonrakiDeneme: 0 } : kayit;
    const simdi = this.d.saat();
    if (this.yukBitisi(k) <= simdi) {
      const dolan: GidenKayit = { ...k, durum: 'suresi_doldu' };
      await this.yaz(dolan);
      return dolan;
    }
    if (this.d.tasiyici.wsGonder(k.zarf)) {
      const bekleyen: GidenKayit = { ...k, deneme: k.deneme + 1, sonrakiDeneme: simdi + wsAlindiBeklemeMs(k.zarf) };
      delete bekleyen.hataKodu;
      await this.d.depo.gidenYaz(bekleyen);
      return bekleyen;
    }
    try {
      await this.d.tasiyici.httpGonder(k.zarf);
    } catch (h) {
      const kod = roleHatasiMi(h) ? h.kod : 'ag_hatasi';
      if (KALICI_KODLAR.has(kod)) {
        const ret: GidenKayit = { ...k, durum: 'reddedildi', hataKodu: kod };
        await this.yaz(ret);
        return ret;
      }
      const deneme = k.deneme + 1;
      const sonraki: GidenKayit = {
        ...k,
        deneme,
        hataKodu: kod,
        sonrakiDeneme: simdi + geriCekilmeMs(deneme - 1, (this.d.rastgele ?? Math.random)()),
      };
      await this.d.depo.gidenYaz(sonraki);
      return sonraki;
    }
    const alinan: GidenKayit = { ...k, durum: 'rolede', deneme: k.deneme + 1 };
    await this.yaz(alinan);
    return alinan;
  }

  private async zarfIdIleBul(zarfId: string): Promise<GidenKayit | null> {
    return (await this.d.depo.gidenListe()).find((k) => k.zarfId === zarfId) ?? null;
  }

  private async bagimlilariGonder(islemId: string, liste?: GidenKayit[]): Promise<void> {
    const tamamlananlar = new Set([islemId]);
    const bagimlilar = (liste ?? await this.d.depo.gidenListe()).filter((k) => k.durum === 'telefonda' && k.onkosul?.length);
    for (const k of bagimlilar.sort((a, b) => a.zarf.sira - b.zarf.sira)) {
      if (!k.onkosul?.some((id) => tamamlananlar.has(id))) continue;
      if ((await this.gonder(k)).durum === 'rolede') tamamlananlar.add(k.islemId);
    }
  }

  /** WS `alindi {id}`. */
  alindi(zarfId: string): Promise<void> {
    return this.sirali(async () => {
      const liste = await this.d.depo.gidenListe();
      const k = liste.find((x) => x.zarfId === zarfId);
      if (k?.durum !== 'telefonda') return;
      await this.yaz({ ...k, durum: 'rolede' });
      await this.bagimlilariGonder(k.islemId, liste);
    });
  }

  /** Mac'ten `islem.sonuc`. */
  sonucIsle(islemId: string, sonuc: GidenSonucu): Promise<void> {
    return this.sirali(async () => {
      const k = await this.d.depo.gidenAl(islemId);
      if (k === null) return;
      // Mac'in reddettiği parça başarı sayılmaz: kayıt düşer, bağımlı iş önkoşuldan reddedilir.
      if (k.tur === 'is.ek' && sonuc.durum !== 'tamam' && sonuc.durum !== 'zaten') {
        if (k.durum !== 'reddedildi') await this.yaz({ ...k, durum: 'reddedildi', hataKodu: sonuc.kod ?? 'ek_gonderilemedi', sonuc });
        return;
      }
      const alindiKayip = k.tur === 'is.ek' && k.durum === 'telefonda';
      if (alindiKayip) await this.yaz({ ...k, durum: 'rolede' });
      if (k.durum !== 'kapandi') await this.yaz({ ...k, durum: 'kapandi', sonuc });
      if (k.tur === 'is.ek') await this.d.depo.gidenSil(islemId);
      if (alindiKayip) await this.bagimlilariGonder(islemId);
    });
  }

  /** Röle `suresi_doldu {idler}`: teslim edilmeden süresi dolan zarflar. */
  suresiDoldu(zarfIdler: readonly string[]): Promise<void> {
    return this.sirali(async () => {
      const kume = new Set(zarfIdler);
      for (const k of await this.d.depo.gidenListe()) {
        if (kume.has(k.zarfId) && (k.durum === 'telefonda' || k.durum === 'rolede')) await this.yaz({ ...k, durum: 'suresi_doldu' });
      }
    });
  }

  /** WS `hata {kod, id}`: kalıcı kodda reddedildi, aksi halde sonraki boşaltmada yeniden denenir. */
  hata(zarfId: string, kod: string): Promise<void> {
    return this.sirali(async () => {
      const k = await this.zarfIdIleBul(zarfId);
      if (k === null || k.durum !== 'telefonda') return;
      if (KALICI_KODLAR.has(kod)) await this.yaz({ ...k, durum: 'reddedildi', hataKodu: kod });
      else await this.d.depo.gidenYaz({ ...k, hataKodu: kod, sonrakiDeneme: this.d.saat() + geriCekilmeMs(k.deneme) });
    });
  }

  /**
   * Zamanı gelen 'telefonda' kayıtlarını yeniden gönderir. Rölede bekleyen kısa ömürlü yük (ör. anlık 10 dk)
   * süresi geçince yerelde `suresi_doldu` olur: röle sınıfı bilmediğinden bunu artık bildirmez, Mac de reddeder.
   */
  async bosalt(zorla = false): Promise<number> {
    let sayi = 0;
    const tamamlananlar = new Set<string>();
    // Önkoşullar daha önce yazılır; HTTP onayı zinciri bu geçişte açar.
    const sira = await this.sirali(async () => {
      const idler: string[] = [];
      for (const k of (await this.d.depo.gidenListe()).sort((a, b) => a.zarf.sira - b.zarf.sira)) {
        if (k.durum === 'rolede' && this.yukBitisi(k) <= this.d.saat()) await this.yaz({ ...k, durum: 'suresi_doldu' });
        else if (k.durum === 'telefonda') idler.push(k.islemId);
      }
      return idler;
    });
    // Kilit kayıt başına alınır: uzun fotoğraf yüklemesi sırasında onay kararı ve `alindi` araya girebilir.
    for (const id of sira) {
      await this.sirali(async () => {
        const k = await this.d.depo.gidenAl(id);
        const simdi = this.d.saat();
        if (k?.durum !== 'telefonda' || wsBekliyor(k, simdi)) return;
        if (!zorla && k.sonrakiDeneme > simdi && !k.onkosul?.some((x) => tamamlananlar.has(x))) return;
        if ((await this.gonder(k, zorla)).durum === 'rolede') tamamlananlar.add(k.islemId);
        sayi += 1;
      });
    }
    return sayi;
  }

  /** Kapanmış kayıtları bir gün sonra siler; rölede kalanları bitişten bir gün sonra. */
  temizle(): Promise<void> {
    return this.sirali(async () => {
      const simdi = this.d.saat();
      const liste = await this.d.depo.gidenListe();
      const gerekenler = new Set(liste.flatMap((k) => k.durum === 'telefonda' ? k.onkosul ?? [] : []));
      for (const k of liste) {
        const eski =
          (k.durum === 'rolede' || k.durum === 'telefonda' ? k.zarf.bitis : k.olusturuldu) + SAKLAMA_MS < simdi;
        if (eski && (k.durum === 'kapandi' || !gerekenler.has(k.islemId))) await this.d.depo.gidenSil(k.islemId);
      }
    });
  }

  liste(): Promise<GidenKayit[]> {
    return this.d.depo.gidenListe();
  }
}
