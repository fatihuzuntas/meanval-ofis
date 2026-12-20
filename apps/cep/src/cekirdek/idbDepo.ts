// IndexedDB deposu ('meanval-cep'): CryptoKey'ler yapılandırılmış klonla saklanır (çıkarılamaz kalır).
// Sayfa ve service worker aynı veritabanını paylaşır; sayaçlar tek readwrite işleminde artar.
import type { KriptoAnahtari, TekrarDeposu, UcAnahtari } from '@ofis/mobil-protokol';
import {
  VARSAYILAN_KILIT,
  type AdimKaydi,
  type BekleyenEsleme,
  type BekleyenErteleme,
  type CepDepo,
  type CihazAnahtarlari,
  type EslemeBilgisi,
  type ErtelemeIstegi,
  type GidenKayit,
  type KaliciDepolama,
  type KilitAyari,
  type PushDurumu,
  type SifreliKayit,
} from './depo.js';

const DB_ADI = 'meanval-cep';
const DB_SURUMU = 1;
const DEPOLAR = ['kv', 'giden', 'gorulen', 'siralar', 'adim', 'onbellek'] as const;
const ERTELEME_ONEKI = 'erteleme:';
type DepoAdi = (typeof DEPOLAR)[number];

function istek<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((coz, reddet) => {
    r.onsuccess = () => coz(r.result);
    r.onerror = () => reddet(r.error ?? new Error('IndexedDB isteği başarısız'));
  });
}

function bitis(tx: IDBTransaction): Promise<void> {
  return new Promise((coz, reddet) => {
    tx.oncomplete = () => coz();
    tx.onerror = () => reddet(tx.error ?? new Error('IndexedDB işlemi başarısız'));
    tx.onabort = () => reddet(tx.error ?? new Error('IndexedDB işlemi iptal'));
  });
}

export function idbAc(fabrika: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((coz, reddet) => {
    const r = fabrika.open(DB_ADI, DB_SURUMU);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const ad of DEPOLAR) {
        if (db.objectStoreNames.contains(ad)) continue;
        db.createObjectStore(ad, ad === 'giden' ? { keyPath: 'islemId' } : undefined);
      }
    };
    r.onsuccess = () => coz(r.result);
    r.onerror = () => reddet(r.error ?? new Error('IndexedDB açılamadı'));
  });
}

type SiraKaydi = { gonderen: string; sira: number; saklaBitis: number };

export class IdbDepo implements CepDepo {
  readonly tekrar: TekrarDeposu;

  constructor(private readonly db: IDBDatabase) {
    this.tekrar = {
      gorulduMu: async (id) => (await this.oku<SiraKaydi>('gorulen', id)) !== undefined,
      siraVarMi: async (gonderen, sira) => (await this.oku<string>('siralar', `${gonderen}|${sira}`)) ?? null,
      kaydet: async (id, gonderen, sira, saklaBitis) => {
        const tx = this.db.transaction(['gorulen', 'siralar'], 'readwrite');
        tx.objectStore('gorulen').put({ gonderen, sira, saklaBitis } satisfies SiraKaydi, id);
        tx.objectStore('siralar').put(id, `${gonderen}|${sira}`);
        await bitis(tx);
      },
      temizle: async (simdi) => {
        const tx = this.db.transaction(['gorulen', 'siralar'], 'readwrite');
        const gorulen = tx.objectStore('gorulen');
        const siralar = tx.objectStore('siralar');
        const imlec = gorulen.openCursor();
        imlec.onsuccess = () => {
          const c = imlec.result;
          if (c === null) return;
          const k = c.value as SiraKaydi;
          if (k.saklaBitis < simdi) {
            siralar.delete(`${k.gonderen}|${k.sira}`);
            c.delete();
          }
          c.continue();
        };
        await bitis(tx);
      },
    };
  }

  static async ac(): Promise<IdbDepo> {
    return new IdbDepo(await idbAc());
  }

  private async oku<T>(depo: DepoAdi, anahtar: IDBValidKey): Promise<T | undefined> {
    const tx = this.db.transaction(depo, 'readonly');
    return (await istek(tx.objectStore(depo).get(anahtar))) as T | undefined;
  }

  private async yaz(depo: DepoAdi, deger: unknown, anahtar?: IDBValidKey): Promise<void> {
    const tx = this.db.transaction(depo, 'readwrite');
    if (anahtar === undefined) tx.objectStore(depo).put(deger);
    else tx.objectStore(depo).put(deger, anahtar);
    await bitis(tx);
  }

  private async sil(depo: DepoAdi, anahtar: IDBValidKey): Promise<void> {
    const tx = this.db.transaction(depo, 'readwrite');
    tx.objectStore(depo).delete(anahtar);
    await bitis(tx);
  }

  async anahtarlarAl(): Promise<CihazAnahtarlari | null> {
    return (await this.oku<CihazAnahtarlari>('kv', 'anahtarlar')) ?? null;
  }
  anahtarlarYaz(a: CihazAnahtarlari): Promise<void> {
    return this.yaz('kv', a, 'anahtarlar');
  }
  async eslemeAl(): Promise<EslemeBilgisi | null> {
    return (await this.oku<EslemeBilgisi>('kv', 'esleme')) ?? null;
  }
  eslemeYaz(e: EslemeBilgisi): Promise<void> {
    return this.yaz('kv', e, 'esleme');
  }

  async bekleyenEslemeAl(): Promise<BekleyenEsleme | null> {
    return (await this.oku<BekleyenEsleme>('kv', 'bekleyenEsleme')) ?? null;
  }
  bekleyenEslemeYaz(b: BekleyenEsleme): Promise<void> {
    return this.yaz('kv', b, 'bekleyenEsleme');
  }
  bekleyenEslemeSil(): Promise<void> {
    return this.sil('kv', 'bekleyenEsleme');
  }

  /** Tek readwrite işlem: kilit ve yönetici anahtarı okunur, tüm depolar temizlenir, korunanlar + yeni anahtar + eşleme yazılır. */
  async eslemeyeGec(b: BekleyenEsleme): Promise<void> {
    const tx = this.db.transaction([...DEPOLAR], 'readwrite');
    const kv = tx.objectStore('kv');
    const r = kv.get('kilit');
    r.onsuccess = () => {
      const kilit: unknown = r.result;
      const y = kv.get('yoneticiAnahtari');
      y.onsuccess = () => {
        const yonetici: unknown = y.result;
        for (const ad of DEPOLAR) tx.objectStore(ad).clear();
        if (kilit !== undefined) kv.put(kilit, 'kilit');
        if (yonetici !== undefined) kv.put(yonetici, 'yoneticiAnahtari');
        kv.put(b.anahtarlar, 'anahtarlar');
        kv.put(b.bilgi, 'esleme');
      };
    };
    await bitis(tx);
  }

  async siraArtir(): Promise<number> {
    const tx = this.db.transaction('kv', 'readwrite');
    const kv = tx.objectStore('kv');
    let yeni = 0;
    const r = kv.get('sira');
    r.onsuccess = () => {
      const eski = typeof r.result === 'number' ? r.result : 0;
      yeni = eski + 1;
      kv.put(yeni, 'sira');
    };
    await bitis(tx);
    return yeni;
  }

  async gidenAl(islemId: string): Promise<GidenKayit | null> {
    return (await this.oku<GidenKayit>('giden', islemId)) ?? null;
  }
  gidenYaz(k: GidenKayit): Promise<void> {
    return this.yaz('giden', k);
  }
  /** Tek IndexedDB işlemi: ya hepsi yazılır ya hiçbiri. */
  async gidenTopluYaz(kayitlar: readonly GidenKayit[]): Promise<void> {
    const tx = this.db.transaction('giden', 'readwrite');
    const depo = tx.objectStore('giden');
    for (const k of kayitlar) depo.put(k);
    await bitis(tx);
  }
  async gidenListe(): Promise<GidenKayit[]> {
    const tx = this.db.transaction('giden', 'readonly');
    const hepsi = (await istek(tx.objectStore('giden').getAll())) as GidenKayit[];
    return hepsi.sort((a, b) => a.olusturuldu - b.olusturuldu);
  }
  gidenSil(islemId: string): Promise<void> {
    return this.sil('giden', islemId);
  }

  async adimKullan(fireId: string, tabanAday: number, ertele: boolean): Promise<AdimKaydi> {
    const tx = this.db.transaction('adim', 'readwrite');
    return this.adimiKaydet(tx, fireId, tabanAday, ertele, (kayit) => kayit);
  }

  private async adimiKaydet<T>(tx: IDBTransaction, fireId: string, tabanAday: number, ertele: boolean, sonra: (k: AdimKaydi) => T): Promise<T> {
    const depo = tx.objectStore('adim');
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const r = depo.get(fireId);
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const mevcut = r.result as AdimKaydi | undefined;
      const onceki = { taban: Math.max(tabanAday, mevcut?.taban ?? tabanAday), adim: mevcut?.adim ?? 0 };
      try {
        depo.put({ taban: onceki.taban, adim: onceki.adim + (ertele ? 1 : 0) } satisfies AdimKaydi, fireId);
        resolve(sonra(onceki));
      } catch (h) {
        tx.abort();
        reject(h);
      }
    };
    const [sonuc] = await Promise.all([promise, bitis(tx)]);
    return sonuc;
  }

  async ertelemeBaslat(k: ErtelemeIstegi): Promise<BekleyenErteleme> {
    const tx = this.db.transaction(['adim', 'kv'], 'readwrite');
    return this.adimiKaydet(tx, k.fireId, k.tabanRevizyon, true, ({ taban, adim }) => {
      const kayit = { ...k, tabanRevizyon: taban, adim, roleBekliyor: true };
      tx.objectStore('kv').put(kayit, ERTELEME_ONEKI + kayit.islemId);
      return kayit;
    });
  }

  async ertelemeListe(): Promise<BekleyenErteleme[]> {
    const tx = this.db.transaction('kv', 'readonly');
    const aralik = IDBKeyRange.bound(ERTELEME_ONEKI, `${ERTELEME_ONEKI}\uffff`);
    return (await istek(tx.objectStore('kv').getAll(aralik))) as BekleyenErteleme[];
  }
  ertelemeYaz(k: BekleyenErteleme): Promise<void> {
    return this.yaz('kv', k, ERTELEME_ONEKI + k.islemId);
  }
  ertelemeSil(islemId: string): Promise<void> {
    return this.sil('kv', ERTELEME_ONEKI + islemId);
  }
  async pushDurumuAl(): Promise<PushDurumu | null> {
    return (await this.oku<PushDurumu>('kv', 'pushDurumu')) ?? null;
  }
  pushDurumuYaz(durum: PushDurumu): Promise<void> {
    return this.yaz('kv', durum, 'pushDurumu');
  }
  async kaliciDepolamaAl(): Promise<KaliciDepolama | null> {
    return (await this.oku<KaliciDepolama>('kv', 'kaliciDepolama')) ?? null;
  }
  kaliciDepolamaYaz(durum: KaliciDepolama): Promise<void> {
    return this.yaz('kv', durum, 'kaliciDepolama');
  }

  async onbellekAnahtariAl(): Promise<KriptoAnahtari | null> {
    return (await this.oku<KriptoAnahtari>('kv', 'onbellekAnahtari')) ?? null;
  }
  onbellekAnahtariYaz(a: KriptoAnahtari): Promise<void> {
    return this.yaz('kv', a, 'onbellekAnahtari');
  }
  async onbellekAl(anahtar: string): Promise<SifreliKayit | null> {
    return (await this.oku<SifreliKayit>('onbellek', anahtar)) ?? null;
  }
  onbellekYaz(anahtar: string, kayit: SifreliKayit): Promise<void> {
    return this.yaz('onbellek', kayit, anahtar);
  }
  onbellekSil(anahtar: string): Promise<void> {
    return this.sil('onbellek', anahtar);
  }

  async kilitAl(): Promise<KilitAyari> {
    return (await this.oku<KilitAyari>('kv', 'kilit')) ?? { ...VARSAYILAN_KILIT };
  }
  kilitYaz(k: KilitAyari): Promise<void> {
    return this.yaz('kv', k, 'kilit');
  }

  async yoneticiAnahtariAl(): Promise<UcAnahtari | null> {
    return (await this.oku<UcAnahtari>('kv', 'yoneticiAnahtari')) ?? null;
  }
  yoneticiAnahtariYaz(a: UcAnahtari): Promise<void> {
    return this.yaz('kv', a, 'yoneticiAnahtari');
  }
  yoneticiAnahtariSil(): Promise<void> {
    return this.sil('kv', 'yoneticiAnahtari');
  }

  /** "Bu cihazı unut": kv temizlenir, yönetici anahtarı da gider. */
  async hepsiniSil(): Promise<void> {
    const tx = this.db.transaction([...DEPOLAR], 'readwrite');
    for (const ad of DEPOLAR) tx.objectStore(ad).clear();
    await bitis(tx);
  }
}
