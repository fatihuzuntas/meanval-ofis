// Olay yazıcı: 50 ms'lik toplu transaction, onay satırı yayından önce, afterEventId imleçli yayın
// (plan §3.5). Kuyruk yalnız COMMIT sonrası boşalır; yayın her zaman commit'ten SONRA yapılır.
// Yazımdan önce: OlaySemasi doğrulaması → kişisel sınıflı olay (sınıf ÖZGÜN girdide aranır)
// tür + opak kimliğe indirgenir (v4 §28.2 madde 5) → redactDerin. Dış transaction içinde
// yazılmaz: savepoint bırakmak commit değildir. Geçmiş yeniden oynatma sayfalıdır.
import { KayitliOlaySemasi, OlaySemasi, redactDerin, type KayitliOlay, type Olay } from '@ofis/contracts';
import type { Db } from './db.js';

export type { KayitliOlay };
export type Abone = (olay: KayitliOlay) => void;

/** Bellek içi yayıncı arayüzü: `olay.abone` metodu bunun üstüne kurulur. */
export interface Yayinci {
  /** `afterEventId`'den sonraki kayıtlı olayları hemen, sonrakileri canlı iletir. Abonelikten çıkış döndürür. */
  abone(afterEventId: number, fn: Abone): () => void;
  sonOlayId(): number;
}

/** Host içi canlı dinleyici (ör. yetenek gözlemi): IPC abonesi değildir, `aboneSayisi`'na girmez, geçmiş oynatmaz. */
export interface IcDinleyiciKaynagi {
  dinle(fn: Abone): () => void;
}

export interface OlayYaziciSecenekleri {
  araMs?: number;
  /** Geçici hatada yeniden deneme aralığının üst sınırı. */
  enCokAraMs?: number;
  /** Zamanlayıcıdaki yazım hatası ve ayrılan olaylar (çağıran yok); varsayılan stderr. */
  hataOlunca?: (hata: unknown) => void;
  /** Abonelik geçmişi bu boyutta sayfalarla, sayfalar arası olay döngüsüne dönerek oynatılır. */
  sayfaBoyu?: number;
}

/** Doğrulanamayan ya da DB'nin reddettiği tek olay. Mesaj yük içeriği taşımaz. */
export class OlayReddedildiHatasi extends Error {
  readonly tur: string;
  constructor(tur: string, neden: string) {
    super(`Olay reddedildi (${tur}): ${neden}`);
    this.tur = tur;
    this.name = 'OlayReddedildiHatasi';
  }
}

interface Hazir {
  olay: Olay;
  json: string;
  runId: string | null;
  seq: number | null;
}

interface OlaySatiri {
  id: number;
  payload: string;
}

interface AboneKaydi {
  fn: Abone;
  imlec: number;
  /** Geçmiş henüz bitmedi: canlı yayın atlanır, olaylar DB'den sırayla okunur. */
  yetisiyor: boolean;
}

interface PartiSonucu {
  yazilan: KayitliOlay[];
  reddedilen: OlayReddedildiHatasi[];
}

const EKLE_SQL = 'INSERT INTO event(run_id, seq, ts, type, payload) VALUES (?, ?, ?, ?, ?)';
const GECMIS_SQL = 'SELECT id, payload FROM event WHERE id > ? ORDER BY id LIMIT ?';
/** Olaya özgü, transaction'ı bozmayan SQLite hataları: TOOBIG, CONSTRAINT, MISMATCH. */
const OLAYA_OZGU_KODLAR: ReadonlySet<number> = new Set([18, 19, 20]);

/** Dış transaction içinde yazım denemesi (commit/yayın sırası garanti edilemez). */
export class DisIslemHatasi extends Error {
  constructor() {
    super('OlayYazici dış transaction içinde çağrılamaz');
    this.name = 'DisIslemHatasi';
  }
}

export class OlayYazici implements Yayinci, IcDinleyiciKaynagi {
  readonly #db: Db;
  readonly #araMs: number;
  readonly #enCokAraMs: number;
  readonly #hataOlunca: (hata: unknown) => void;
  readonly #sayfaBoyu: number;
  readonly #abonelar = new Set<AboneKaydi>();
  readonly #icDinleyiciler = new Set<Abone>();
  #kuyruk: Hazir[] = [];
  #zamanlayici: NodeJS.Timeout | null = null;
  #ardisikHata = 0;
  #kapali = false;

  constructor(db: Db, secenekler: OlayYaziciSecenekleri = {}) {
    this.#db = db;
    this.#araMs = secenekler.araMs ?? 50;
    this.#enCokAraMs = secenekler.enCokAraMs ?? 5000;
    this.#hataOlunca =
      secenekler.hataOlunca ?? ((hata) => console.error('[olayYazici] yazım hatası', hata));
    this.#sayfaBoyu = Math.max(1, Math.trunc(secenekler.sayfaBoyu ?? 500));
  }

  /** Olayı doğrulayıp kuyruğa alır (geçersizse fırlatır); en geç `araMs` sonra yazılır. */
  yaz(olay: Olay): void {
    this.#acikMi();
    this.#kuyruk.push(hazirla(olay));
    this.#planla(this.#araMs);
  }

  /**
   * Onay olayını SENKRON yazar: önce bekleyen kuyruk (sıra korunur), sonra aynı
   * transaction'da `ekYazim` (ör. approval satırı) ve olay. Yayın commit'ten sonradır.
   * Başarısızlıkta hiçbir şey yazılmaz ve bekleyen olaylar kuyrukta kalır.
   */
  onayYaz(olay: Olay, ekYazim?: (db: Db) => void): KayitliOlay {
    this.#acikMi();
    const onay = hazirla(olay);
    const son = this.#isle((parti) => {
      ekYazim?.(this.#db);
      parti.yazilan.push(this.#ekle(onay));
    });
    const yazilan = son.at(-1);
    if (yazilan === undefined) throw new Error('onay olayı yazılamadı');
    return yazilan;
  }

  /** Kuyruğu tek transaction'da yazar ve yayınlar. Hata olursa kuyruk aynen kalır ve fırlatılır. */
  flush(): KayitliOlay[] {
    if (this.#kuyruk.length === 0) return [];
    return this.#isle();
  }

  abone(afterEventId: number, fn: Abone): () => void {
    this.#acikMi();
    const kayit: AboneKaydi = { fn, imlec: afterEventId, yetisiyor: true };
    this.#abonelar.add(kayit);
    this.#yetis(kayit);
    return () => {
      this.#abonelar.delete(kayit);
    };
  }

  /** Commit sonrası canlı olaylar; yalnız host içi tüketici için (IPC aboneliği sayılmaz). */
  dinle(fn: Abone): () => void {
    this.#acikMi();
    this.#icDinleyiciler.add(fn);
    return () => {
      this.#icDinleyiciler.delete(fn);
    };
  }

  sonOlayId(): number {
    return this.#db.get<{ id: number }>('SELECT COALESCE(MAX(id), 0) AS id FROM event')?.id ?? 0;
  }

  get aboneSayisi(): number {
    return this.#abonelar.size;
  }

  get bekleyenSayisi(): number {
    return this.#kuyruk.length;
  }

  /** Kapanış: bekleyeni yazar, yeni yazımı reddeder, aboneleri bırakır. */
  kapat(): void {
    if (this.#kapali) return;
    try {
      this.flush();
    } finally {
      this.#kapali = true;
      this.#zamanlayiciDurdur();
      this.#abonelar.clear();
      this.#icDinleyiciler.clear();
    }
  }

  /**
   * Geçmişin bir sayfasını iletir. Sayfa dolu geldiyse sonraki sayfa olay döngüsüne dönülerek
   * okunur; son (eksik) sayfa ile canlıya geçiş aynı senkron adımdadır, arada flush giremez.
   */
  #yetis(kayit: AboneKaydi): void {
    if (this.#kapali || !this.#abonelar.has(kayit)) return;
    let sayfa: OlaySatiri[];
    try {
      sayfa = this.#db.all<OlaySatiri>(GECMIS_SQL, kayit.imlec, this.#sayfaBoyu);
    } catch (hata) {
      this.#abonelar.delete(kayit);
      this.#hataOlunca(hata);
      return;
    }
    for (const satir of sayfa) {
      if (!this.#abonelar.has(kayit)) return;
      const olay = this.#satirdanOlay(satir);
      if (olay === null) kayit.imlec = Math.max(kayit.imlec, satir.id);
      else this.#ilet(kayit, olay, true);
    }
    if (sayfa.length < this.#sayfaBoyu) kayit.yetisiyor = false;
    else setImmediate(() => this.#yetis(kayit));
  }

  /** Kuyruğun anlık kopyasını (ve varsa ek işi) tek transaction'da yazar; commit sonrası kuyruktan düşer. */
  #isle(ek?: (parti: PartiSonucu) => void): KayitliOlay[] {
    // Dış transaction'daki savepoint'i bırakmak kalıcı değildir; yayın ve kuyruk boşaltma
    // yalnız gerçek COMMIT'e bağlanabilir.
    if (this.#db.islemde) {
      if (this.#kuyruk.length > 0) this.#planla(this.#geriCekilme());
      throw new DisIslemHatasi();
    }
    const parti = this.#kuyruk.slice();
    this.#zamanlayiciDurdur();
    let sonuc: PartiSonucu;
    try {
      sonuc = this.#db.tx(() => {
        const s = this.#partiYaz(parti);
        ek?.(s);
        return s;
      });
    } catch (hata) {
      // Commit yok: kuyruk dokunulmadan kalır, artan aralıkla yeniden denenir.
      this.#ardisikHata++;
      if (this.#kuyruk.length > 0) this.#planla(this.#geriCekilme());
      throw hata;
    }
    this.#kuyruk.splice(0, parti.length);
    this.#ardisikHata = 0;
    if (this.#kuyruk.length > 0) this.#planla(this.#araMs);
    for (const red of sonuc.reddedilen) this.#hataOlunca(red);
    this.#yayinla(sonuc.yazilan);
    return sonuc.yazilan;
  }

  /**
   * Her olay kendi SAVEPOINT'inde. Yalnız olaya özgü hata (şema, CONSTRAINT/TOOBIG/MISMATCH)
   * o olayı ayırır; diğer her hata (BUSY, FULL, IOERR…) ya da SQLite'ın transaction'ı kendiliğinden
   * geri alması partiyi bütünüyle geri çevirir (kuyruk aynen kalır).
   */
  #partiYaz(parti: readonly Hazir[]): PartiSonucu {
    const sonuc: PartiSonucu = { yazilan: [], reddedilen: [] };
    for (const h of parti) {
      try {
        sonuc.yazilan.push(this.#db.tx(() => this.#ekle(h)));
      } catch (hata) {
        if (!this.#db.islemde || !olayaOzguHataMi(hata)) throw hata;
        sonuc.reddedilen.push(new OlayReddedildiHatasi(h.olay.type, hataMesaji(hata)));
      }
    }
    return sonuc;
  }

  #ekle(h: Hazir): KayitliOlay {
    const { lastInsertRowid } = this.#db.run(EKLE_SQL, h.runId, h.seq, h.olay.ts, h.olay.type, h.json);
    const kayitli = KayitliOlaySemasi.safeParse({ ...(JSON.parse(h.json) as object), id: lastInsertRowid });
    if (!kayitli.success) throw new OlayReddedildiHatasi(h.olay.type, 'kayıtlı olay şemaya uymuyor');
    return kayitli.data;
  }

  #satirdanOlay(s: OlaySatiri): KayitliOlay | null {
    let ham: unknown;
    try {
      ham = JSON.parse(s.payload);
    } catch {
      ham = null;
    }
    const sonuc = KayitliOlaySemasi.safeParse(typeof ham === 'object' && ham !== null ? { ...ham, id: s.id } : null);
    if (sonuc.success) return sonuc.data;
    this.#hataOlunca(new OlayReddedildiHatasi(`event#${s.id}`, 'kayıtlı olay şemaya uymuyor; atlandı'));
    return null;
  }

  #yayinla(olaylar: readonly KayitliOlay[]): void {
    for (const olay of olaylar) {
      for (const kayit of [...this.#abonelar]) {
        if (this.#abonelar.has(kayit)) this.#ilet(kayit, olay, false);
      }
      for (const fn of [...this.#icDinleyiciler]) {
        try {
          fn(olay);
        } catch {
          // İç dinleyici hatası yayını bozmaz; dinleyici düşürülür.
          this.#icDinleyiciler.delete(fn);
        }
      }
    }
  }

  #ilet(kayit: AboneKaydi, olay: KayitliOlay, gecmisten: boolean): void {
    // Yetişen abone canlı olayı atlar; aynı olayı sıradaki geçmiş sayfasında DB'den alır.
    if (kayit.yetisiyor && !gecmisten) return;
    if (olay.id <= kayit.imlec) return;
    kayit.imlec = olay.id;
    try {
      kayit.fn(olay);
    } catch {
      // Hatalı abone diğerlerini bozmasın; düşürülür.
      this.#abonelar.delete(kayit);
    }
  }

  #planla(gecikme: number): void {
    if (this.#zamanlayici !== null || this.#kapali) return;
    this.#zamanlayici = setTimeout(() => {
      this.#zamanlayici = null;
      try {
        this.flush();
      } catch (hata) {
        this.#hataOlunca(hata);
      }
    }, gecikme);
    this.#zamanlayici.unref();
  }

  #zamanlayiciDurdur(): void {
    if (this.#zamanlayici === null) return;
    clearTimeout(this.#zamanlayici);
    this.#zamanlayici = null;
  }

  #geriCekilme(): number {
    return Math.min(this.#araMs * 2 ** Math.min(this.#ardisikHata, 16), this.#enCokAraMs);
  }

  #acikMi(): void {
    if (this.#kapali) throw new Error('OlayYazici kapalı');
  }
}

/** Doğrula → (kişiselse) indirge → redakte et → yeniden doğrula. Geçersizse fırlatır. */
function hazirla(girdi: Olay): Hazir {
  const ilk = OlaySemasi.safeParse(girdi);
  const tur = typeof (girdi as { type?: unknown }).type === 'string' ? String(girdi.type) : '?';
  if (!ilk.success) throw new OlayReddedildiHatasi(tur, 'OlaySemasi doğrulaması başarısız');
  // Sınıf ÖZGÜN girdide aranır: sıkı koşu şeması bilinmeyen alanı (etiket dahil) düşürür.
  const kisisel = kisiselAlanVarMi(girdi) || kisiselAlanVarMi(ilk.data);
  const indirgenmis = kisisel ? indirge(ilk.data) : ilk.data;
  const son = OlaySemasi.safeParse(redactDerin(indirgenmis));
  if (!son.success) throw new OlayReddedildiHatasi(tur, 'redaksiyon sonrası doğrulama başarısız');
  const olay = son.data;
  const { runId, seq } = olay as { runId?: unknown; seq?: unknown };
  const kosu = typeof runId === 'string' && typeof seq === 'number';
  return {
    olay,
    json: JSON.stringify(olay),
    runId: kosu ? runId : null,
    seq: kosu ? seq : null,
  };
}

/** `sinif` etiketi taşıyıp `is` olmayan (bilinmeyen değerler dahil) herhangi bir alan var mı. */
export function kisiselAlanVarMi(deger: unknown, gorulen = new WeakSet<object>()): boolean {
  if (deger === null || typeof deger !== 'object') return false;
  if (gorulen.has(deger)) return false;
  gorulen.add(deger);
  if (!Array.isArray(deger) && Object.hasOwn(deger, 'sinif') && (deger as { sinif?: unknown }).sinif !== 'is') {
    return true;
  }
  return Object.values(deger).some((alt) => kisiselAlanVarMi(alt, gorulen));
}

/** Kişisel olay yalnız tür, zaman ve opak `kimlik` ile yazılır. Koşu olayı indirgenemez → ret. */
function indirge(olay: Olay): Olay {
  const kimlik = (olay as { kimlik?: unknown }).kimlik;
  const sonuc = OlaySemasi.safeParse({
    type: olay.type,
    ts: olay.ts,
    ...(typeof kimlik === 'string' ? { kimlik } : {}),
    indirgendi: true,
  });
  if (!sonuc.success) throw new OlayReddedildiHatasi(olay.type, 'kişisel alan taşıyan olay indirgenemedi');
  return sonuc.data;
}

/** Yalnız tek olaya özgü hata: şema reddi ya da CONSTRAINT/TOOBIG/MISMATCH (genişletilmiş dahil). */
function olayaOzguHataMi(hata: unknown): boolean {
  if (hata instanceof OlayReddedildiHatasi) return true;
  if (typeof hata !== 'object' || hata === null || !('errcode' in hata)) return false;
  const kod = (hata as { errcode: unknown }).errcode;
  return typeof kod === 'number' && OLAYA_OZGU_KODLAR.has(kod & 0xff);
}

function hataMesaji(hata: unknown): string {
  return hata instanceof Error ? hata.message : String(hata);
}
