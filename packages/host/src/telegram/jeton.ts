// Tek kullanımlık opak Telegram eylem jetonları (plan §27.0, §27.1).
// Saf yardımcılar; kalıcı depolama JetonDeposu arayüzüyle enjekte edilir.
import { randomBytes } from 'node:crypto';

export const EN_AZ_JETON_BAYT = 16;
export const VARSAYILAN_JETON_BAYT = 24;
/** Telegram callback_data üst sınırı 64 bayt (48 bayt -> 64 base64url karakter). */
export const EN_COK_JETON_BAYT = 48;
export const ALDIM_TTL_MS = 24 * 60 * 60 * 1000;

export type EylemTuru = 'aldim' | 'ertele';

export interface EylemJetonKaydi {
  token: string;
  fireId: string;
  revision: number;
  action: EylemTuru;
  expiresAt: number;
  usedAt: number | null;
}

/**
 * Jeton deposu sözleşmesi. Hatırlatma varlığı, revizyon ve yanıtlanabilir durum denetimleri
 * HER depo için zorunludur (isteğe bağlı olmaları silinmiş/kapanmış hatırlatmada eski jetonun
 * çözülmesine yol açıyordu).
 */
interface JetonIslemleri {
  kaydet(kayit: EylemJetonKaydi): void | Promise<void>;
  bul(token: string): EylemJetonKaydi | undefined | Promise<EylemJetonKaydi | undefined>;
  /**
   * Tek koşullu atomik tüketim: yalnız jeton kullanılmamış, süresi dolmamış, hatırlatma kaydı var,
   * güncel revizyonu `beklenenRevizyon`'a eşit VE durumu yanıtlanabilir ise usedAt yazar, true döner.
   * SQLite'ta tek `UPDATE ... WHERE used_at IS NULL AND expires_at >= ? AND EXISTS(revizyon eşit,
   * durum yanıtlanabilir)`.
   */
  tuket(token: string, simdiMs: number, beklenenRevizyon: number): boolean | Promise<boolean>;
  /** Tüketimi geri alır: usedAt'i null yapar (yalnız atomik olmayan telafi yolu; `atomik` bunu gerektirmez). */
  geriAc(token: string): void | Promise<void>;
  /** Hatırlatma kaydının güncel revizyonu; kayıt yoksa undefined. */
  guncelRevizyon(fireId: string): number | undefined | Promise<number | undefined>;
  /** Hatırlatma hâlâ yanıtlanabilir mi (kayıt var ve alindi/atlandi/kacirildi değil). */
  yanitlanabilirMi(fireId: string, action: EylemTuru): boolean | Promise<boolean>;
}

interface AtomikJetonDeposu extends JetonIslemleri {
  atomik<T>(fn: () => T | Promise<T>): Promise<T>;
  atomikTuket?: never;
}

interface SenkronJetonDeposu extends JetonIslemleri {
  atomik?: never;
  atomikTuket<T>(token: string, simdiMs: number, revizyon: number, uygula: () => T | Promise<T>): { deger: T } | null;
}

export type JetonDeposu = AtomikJetonDeposu | SenkronJetonDeposu;

export type JetonRetNedeni =
  | 'bicim_gecersiz'
  | 'bulunamadi'
  | 'kullanilmis'
  | 'suresi_dolmus'
  | 'yanlis_revizyon'
  | 'hatirlatma_kapali';

export type JetonCozumSonucu =
  | {
      ok: true;
      fireId: string;
      revision: number;
      action: EylemTuru;
    }
  | {
      ok: false;
      neden: JetonRetNedeni;
    };

export type CozulenJeton = Extract<JetonCozumSonucu, { ok: true }>;

export type CozVeUygulaSonucu<T> = { ok: true; deger: T } | { ok: false; neden: JetonRetNedeni };

export interface JetonCozucu {
  /** Doğrular ve tüketir (eylem ayrı adımdaysa kullanılır; tercihen `cozVeUygula`). */
  coz(token: string, simdiMs: number): JetonCozumSonucu | Promise<JetonCozumSonucu>;
  /** `coz` başarılı oldu ama eylem kalıcılaşamadıysa jetonu yeniden kullanılabilir yapar. */
  geriAc(token: string): void | Promise<void>;
  /**
   * Jeton tüketimi ile `uygula` (hatırlatma durum geçişi) aynı depo işleminde kesinleşir:
   * `uygula` hata verirse jeton tüketilmemiş kalır. SQLite için `uygula` senkron olmalıdır.
   */
  cozVeUygula<T>(token: string, simdiMs: number, uygula: (cozum: CozulenJeton) => T | Promise<T>): Promise<CozVeUygulaSonucu<T>>;
}

export interface JetonUretGirdisi {
  fireId: string;
  revision: number;
  action: EylemTuru;
  expiresAt: number;
  bayt?: number;
  rastgeleFn?: (boyut: number) => Buffer;
}

const BASE64URL_DESENI = /^[A-Za-z0-9_-]+$/;

/** ≥16 bayt kriptografik rastgele, kimlik taşımayan base64url opak jeton üretir. */
export function opakJetonUret(
  bayt: number = VARSAYILAN_JETON_BAYT,
  rastgeleFn: (boyut: number) => Buffer = randomBytes,
): string {
  if (!Number.isInteger(bayt) || bayt < EN_AZ_JETON_BAYT || bayt > EN_COK_JETON_BAYT) {
    throw new RangeError(`Jeton boyutu ${EN_AZ_JETON_BAYT}..${EN_COK_JETON_BAYT} bayt aralığında olmalıdır`);
  }
  return rastgeleFn(bayt).toString('base64url');
}

/** Verilen metnin geçerli opak base64url jeton biçiminde (≥16 bayt, ≤64 karakter) olup olmadığını denetler. */
export function opakJetonBicimiGecerliMi(token: string): boolean {
  if (token.length < 22 || token.length > 64) return false;
  if (!BASE64URL_DESENI.test(token)) return false;
  return Buffer.from(token, 'base64url').length >= EN_AZ_JETON_BAYT;
}

/** Yeni opak eylem jetonu üretir ve depoya yazar. */
export async function eylemJetonuUret(depo: JetonDeposu, girdi: JetonUretGirdisi): Promise<EylemJetonKaydi> {
  const token = opakJetonUret(girdi.bayt, girdi.rastgeleFn);
  const kayit: EylemJetonKaydi = {
    token,
    fireId: girdi.fireId,
    revision: girdi.revision,
    action: girdi.action,
    expiresAt: girdi.expiresAt,
    usedAt: null,
  };
  await depo.kaydet(kayit);
  return kayit;
}

/** Enjekte edilen depo üstünde tek kullanımlık jeton doğrulayıcı/tüketici üretir. */
export function jetonCozucuOlustur(depo: JetonDeposu): JetonCozucu {
  async function degerlendir(
    kayit: EylemJetonKaydi,
    simdiMs: number,
  ): Promise<JetonRetNedeni | 'tamam'> {
    if (kayit.usedAt !== null) return 'kullanilmis';
    if (simdiMs > kayit.expiresAt) return 'suresi_dolmus';
    const guncel = await depo.guncelRevizyon(kayit.fireId);
    if (guncel === undefined) return 'bulunamadi'; // hatırlatma kaydı yok
    if (guncel !== kayit.revision) return 'yanlis_revizyon';
    if (!(await depo.yanitlanabilirMi(kayit.fireId, kayit.action))) return 'hatirlatma_kapali';
    return 'tamam';
  }

  async function tuket<T>(
    token: string, simdiMs: number,
    isle: (kayit: EylemJetonKaydi, sonuc: CozulenJeton) => { deger: T } | null | Promise<{ deger: T } | null>,
  ): Promise<CozVeUygulaSonucu<T>> {
    if (!opakJetonBicimiGecerliMi(token)) return { ok: false, neden: 'bicim_gecersiz' };
    const kayit = await depo.bul(token);
    if (!kayit) return { ok: false, neden: 'bulunamadi' };
    const once = await degerlendir(kayit, simdiMs);
    if (once !== 'tamam') return { ok: false, neden: once };
    const { fireId, revision, action } = kayit;
    const sonuc = await isle(kayit, { ok: true, fireId, revision, action });
    if (sonuc !== null) return { ok: true, deger: sonuc.deger };

    const guncel = await depo.bul(token);
    if (!guncel) return { ok: false, neden: 'bulunamadi' };
    const sonra = await degerlendir(guncel, simdiMs);
    return { ok: false, neden: sonra === 'tamam' ? 'kullanilmis' : sonra };
  }

  const cozucu: JetonCozucu = {
    async coz(token, simdiMs) {
      const sonuc = await tuket(token, simdiMs, async (kayit, cozum) =>
        await depo.tuket(token, simdiMs, kayit.revision) ? { deger: cozum } : null);
      return sonuc.ok ? sonuc.deger : sonuc;
    },
    async geriAc(token: string): Promise<void> {
      await depo.geriAc(token);
    },
    cozVeUygula<T>(token: string, simdiMs: number, uygula: (cozum: CozulenJeton) => T | Promise<T>) {
      if (depo.atomikTuket !== undefined) {
        const atomikTuket = depo.atomikTuket;
        return tuket(token, simdiMs, (kayit, cozum) =>
          atomikTuket(token, simdiMs, kayit.revision, () => uygula(cozum)));
      }
      return depo.atomik(async () => {
        const sonuc = await cozucu.coz(token, simdiMs);
        if (!sonuc.ok) return sonuc;
        return { ok: true, deger: await uygula(sonuc) };
      });
    },
  };
  return cozucu;
}

export interface BellekJetonDeposu extends AtomikJetonDeposu {
  kaydet(kayit: EylemJetonKaydi): void;
  bul(token: string): EylemJetonKaydi | undefined;
  tuket(token: string, simdiMs: number, beklenenRevizyon: number): boolean;
  geriAc(token: string): void;
  guncelRevizyon(fireId: string): number | undefined;
  yanitlanabilirMi(fireId: string): boolean;
  revizyonAyarla(fireId: string, revision: number): void;
  /** Hatırlatma kaydını siler (plan silindi senaryosu). */
  hatirlatmaSil(fireId: string): void;
  /** Hatırlatmayı yanıtlanamaz yapar (alindi/atlandi/kacirildi). */
  kapat(fireId: string): void;
  tumKayitlar(): EylemJetonKaydi[];
}

/** Test ve hafif kullanım için bellek içi JetonDeposu. */
export function bellekJetonDeposuOlustur(): BellekJetonDeposu {
  const kayitlar = new Map<string, EylemJetonKaydi>();
  const revizyonlar = new Map<string, number>();
  const kapaliHatirlatmalar = new Set<string>();
  let sira: Promise<unknown> = Promise.resolve();

  const yanitlanabilir = (fireId: string): boolean => revizyonlar.has(fireId) && !kapaliHatirlatmalar.has(fireId);

  return {
    kaydet(kayit) {
      kayitlar.set(kayit.token, { ...kayit });
      // Hatırlatma kaydı ilk jetonla doğar; sonraki revizyon artışı revizyonAyarla ile gelir.
      if (!revizyonlar.has(kayit.fireId)) revizyonlar.set(kayit.fireId, kayit.revision);
    },
    bul(token) {
      const k = kayitlar.get(token);
      return k ? { ...k } : undefined;
    },
    tuket(token, simdiMs, beklenenRevizyon) {
      const k = kayitlar.get(token);
      if (!k || k.usedAt !== null || simdiMs > k.expiresAt) return false;
      if (revizyonlar.get(k.fireId) !== beklenenRevizyon || !yanitlanabilir(k.fireId)) return false;
      k.usedAt = simdiMs;
      return true;
    },
    geriAc(token) {
      const k = kayitlar.get(token);
      if (k) k.usedAt = null;
    },
    hatirlatmaSil(fireId) {
      revizyonlar.delete(fireId);
    },
    kapat(fireId) {
      kapaliHatirlatmalar.add(fireId);
    },
    guncelRevizyon(fireId) {
      return revizyonlar.get(fireId);
    },
    yanitlanabilirMi: yanitlanabilir,
    revizyonAyarla(fireId, revision) {
      revizyonlar.set(fireId, revision);
    },
    tumKayitlar() {
      return [...kayitlar.values()].map(k => ({ ...k }));
    },
    atomik<T>(fn: () => T | Promise<T>): Promise<T> {
      const is = sira.then(async () => {
        const goruntu = [...kayitlar.entries()].map(([t, k]) => [t, { ...k }] as const);
        try {
          return await fn();
        } catch (hata) {
          kayitlar.clear();
          for (const [t, k] of goruntu) kayitlar.set(t, k);
          throw hata;
        }
      });
      sira = is.catch(() => undefined);
      return is;
    },
  };
}
