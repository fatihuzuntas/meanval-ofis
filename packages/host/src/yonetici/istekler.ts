// Bellek içi yönetici istek deposu: 2 dk ömür, en çok 3 bekleyen, saatte 20 istek (kayan pencere),
// kayıt modu engeli, redakte son 20 satır ve değişiklik dinleyicisi (mobil iş 5).
import { redact } from '@ofis/contracts';
import {
  b64dUzunluk, b64e, cwdGecerliMi, kimlikUret, komutGecerliMi, rastgeleBaytlar, YoneticiSonucSemasi, type YoneticiSonucu,
} from '@ofis/mobil-protokol';
import type { YoneticiGunlugu } from './gunluk.js';
import { rozetCikar, type YoneticiRozeti } from './rozetler.js';

export const YONETICI_ONAY_OMRU_MS = 120_000;
export const YONETICI_EN_COK_BEKLEYEN = 3;
export const YONETICI_SAATLIK_SINIR = 20;
export const YONETICI_SAAT_MS = 60 * 60 * 1000;
export const YONETICI_VARSAYILAN_SURE_SN = 120;
export const YONETICI_SON_SATIR_EN_COK = 20;
export const YONETICI_SATIR_UZUNLUK_EN_COK = 500;
export const YONETICI_LISTE_EN_COK = 10;
export const YONETICI_SONUC_SAKLAMA_MS = 5 * 60 * 1000;
const NONCE_BAYT = 18; // 24 karakter base64url (>= 16)
const IMZA_BAYT = 64;

export type YoneticiHataKodu = 'kayit_modu' | 'yonetici_mesgul' | 'yonetici_sinir' | 'gecersiz_istek';
export type YoneticiKararRetKodu = 'kayit_modu' | 'kart_kapali' | 'suresi_doldu' | 'imza_gecersiz';
export type YoneticiIstekDurumu = 'bekliyor' | 'calisiyor' | YoneticiSonucu['durum'];

export class YoneticiHatasi extends Error {
  readonly kod: YoneticiHataKodu;
  constructor(kod: YoneticiHataKodu, mesaj: string) {
    super(mesaj);
    this.name = 'YoneticiHatasi';
    this.kod = kod;
  }
}

export interface YeniYoneticiIstegi {
  komut: string;
  cwd: string;
  sureSn?: number;
  isteyen: string;
  dogrulanmis: boolean;
}

export interface YoneticiIstekKaydi {
  readonly istekId: string;
  readonly nonce: string;
  readonly olusturulduMs: number;
  readonly bitisMs: number;
  readonly sureSn: number;
  readonly komut: string;
  readonly cwd: string;
  readonly isteyen: string;
  readonly dogrulanmis: boolean;
  readonly rozetler: readonly YoneticiRozeti[];
  durum: YoneticiIstekDurumu;
  sonuc?: YoneticiSonucu;
  tamamlandiMs?: number;
}

export type YoneticiKararSonucu =
  | { durum: 'tamam'; istek: YoneticiIstekKaydi; imza?: string }
  | { durum: 'ret'; kod: YoneticiKararRetKodu };

export type KararOlayi =
  | { tur: 'onayla'; imza: string }
  | { tur: 'reddedildi' }
  | { tur: 'suresi_doldu' }
  | { tur: 'iptal' };

export interface YoneticiSonucGirdisi {
  durum: YoneticiSonucu['durum'];
  cikisKodu?: number;
  cikti?: string;
  sonSatirlar?: readonly string[];
}

export interface YoneticiIstekSecenekleri {
  saat?: () => number;
  kayitModu?: { readonly acik: boolean };
  omurMs?: number;
  enCokBekleyen?: number;
  saatlikSinir?: number;
  sonucSaklamaMs?: number;
  gunluk?: YoneticiGunlugu;
  zamanlayiciAcik?: boolean;
}

function isteyenTemizle(deger: string): string {
  // eslint-disable-next-line no-control-regex
  const temiz = deger.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 120);
  return temiz.length > 0 ? temiz : 'bağımsız oturum';
}

function imzaGecerliMi(imza: string | undefined): imza is string {
  if (typeof imza !== 'string' || imza.length === 0) return false;
  try {
    b64dUzunluk(imza, IMZA_BAYT);
    return true;
  } catch {
    return false;
  }
}

/** Ham çıktıyı önce redakte eder (çok satırlı sırlar bozulmadan), ardından son 20 satırı ≤500 karakter olarak döner. */
export function sonSatirlariHazirla(girdi: { cikti?: string; sonSatirlar?: readonly string[] }): string[] | undefined {
  const ham = girdi.cikti !== undefined
    ? girdi.cikti
    : girdi.sonSatirlar !== undefined
      ? girdi.sonSatirlar.join('\n')
      : undefined;
  if (ham === undefined) return undefined;
  if (ham.length === 0) return [];
  const temiz = redact(ham);
  const satirlar = temiz.split(/\r?\n/);
  if (satirlar.length > 0 && satirlar.at(-1) === '' && girdi.cikti !== undefined) satirlar.pop();
  return satirlar
    .slice(-YONETICI_SON_SATIR_EN_COK)
    .map((s) => s.slice(0, YONETICI_SATIR_UZUNLUK_EN_COK));
}

export class YoneticiIstekleri {
  readonly #saat: () => number;
  readonly #kayitModu: { readonly acik: boolean };
  readonly #omurMs: number;
  readonly #enCokBekleyen: number;
  readonly #saatlikSinir: number;
  readonly #sonucSaklamaMs: number;
  readonly #gunluk: YoneticiGunlugu | undefined;
  readonly #zamanlayiciAcik: boolean;
  readonly #kayitlar = new Map<string, YoneticiIstekKaydi>();
  readonly #zamanlayicilar = new Map<string, NodeJS.Timeout>();
  readonly #bekleyenler = new Map<string, { soz: Promise<KararOlayi>; coz: (olay: KararOlayi) => void }>();
  readonly #dinleyiciler = new Set<() => void>();
  #istekZamanlari: number[] = [];

  constructor(sec: YoneticiIstekSecenekleri = {}) {
    this.#saat = sec.saat ?? Date.now;
    this.#kayitModu = sec.kayitModu ?? { acik: false };
    this.#omurMs = Math.max(1, sec.omurMs ?? YONETICI_ONAY_OMRU_MS);
    this.#enCokBekleyen = Math.max(1, sec.enCokBekleyen ?? YONETICI_EN_COK_BEKLEYEN);
    this.#saatlikSinir = Math.max(1, sec.saatlikSinir ?? YONETICI_SAATLIK_SINIR);
    this.#sonucSaklamaMs = Math.max(0, sec.sonucSaklamaMs ?? YONETICI_SONUC_SAKLAMA_MS);
    this.#gunluk = sec.gunluk;
    this.#zamanlayiciAcik = sec.zamanlayiciAcik ?? true;
  }

  ekle(g: YeniYoneticiIstegi): YoneticiIstekKaydi {
    this.#sureleriDenetle();
    if (this.#kayitModu.acik) {
      throw new YoneticiHatasi('kayit_modu', 'Kayıt modunda yönetici isteği açılamaz');
    }
    if (!komutGecerliMi(g.komut)) {
      throw new YoneticiHatasi('gecersiz_istek', 'Komut geçersiz veya yasak karakter içeriyor');
    }
    if (!cwdGecerliMi(g.cwd)) {
      throw new YoneticiHatasi('gecersiz_istek', 'Çalışma dizini mutlak ve geçerli olmalı');
    }
    const sureSn = g.sureSn ?? YONETICI_VARSAYILAN_SURE_SN;
    if (!Number.isInteger(sureSn) || sureSn < 1 || sureSn > 900) {
      throw new YoneticiHatasi('gecersiz_istek', 'Süre 1 ile 900 saniye arasında tam sayı olmalı');
    }
    const bekleyenSayisi = [...this.#kayitlar.values()].filter((k) => k.durum === 'bekliyor').length;
    if (bekleyenSayisi >= this.#enCokBekleyen) {
      throw new YoneticiHatasi('yonetici_mesgul', 'En çok 3 bekleyen yönetici isteği olabilir');
    }
    const simdi = this.#saat();
    this.#pencereBuda(simdi);
    if (this.#istekZamanlari.length >= this.#saatlikSinir) {
      throw new YoneticiHatasi('yonetici_sinir', 'Saatlik yönetici istek sınırı doldu');
    }
    const kayit: YoneticiIstekKaydi = {
      istekId: kimlikUret(),
      nonce: b64e(rastgeleBaytlar(NONCE_BAYT)),
      olusturulduMs: simdi,
      bitisMs: simdi + this.#omurMs,
      sureSn,
      komut: g.komut,
      cwd: g.cwd,
      isteyen: isteyenTemizle(g.isteyen),
      dogrulanmis: g.dogrulanmis,
      rozetler: rozetCikar(g.komut),
      durum: 'bekliyor',
    };
    this.#istekZamanlari.push(simdi);
    this.#kayitlar.set(kayit.istekId, kayit);
    this.#zamanlayiciKur(kayit);
    this.#sonuclariBuda(simdi);
    this.#bildir();
    return kayit;
  }

  bekleyenler(): YoneticiIstekKaydi[] {
    this.#sureleriDenetle();
    return [...this.#kayitlar.values()]
      .filter((k) => k.durum === 'bekliyor')
      .sort((a, b) => a.olusturulduMs - b.olusturulduMs);
  }

  /** Bekleyen, çalışan ve son tamamlanan istekler (en çok 10; Cep `yonetici.liste` için). */
  liste(): YoneticiIstekKaydi[] {
    this.#sureleriDenetle();
    const simdi = this.#saat();
    this.#sonuclariBuda(simdi);
    return [...this.#kayitlar.values()]
      .sort((a, b) => a.olusturulduMs - b.olusturulduMs)
      .slice(-YONETICI_LISTE_EN_COK);
  }

  getir(istekId: string): YoneticiIstekKaydi | undefined {
    this.#sureleriDenetle();
    return this.#kayitlar.get(istekId);
  }

  karar(istekId: string, karar: 'onayla' | 'reddet', imza?: string): YoneticiKararSonucu {
    this.#sureleriDenetle();
    if (this.#kayitModu.acik) return { durum: 'ret', kod: 'kayit_modu' };
    const kayit = this.#kayitlar.get(istekId);
    if (kayit === undefined) return { durum: 'ret', kod: 'kart_kapali' };
    if (kayit.durum === 'suresi_doldu') return { durum: 'ret', kod: 'suresi_doldu' };
    if (kayit.durum !== 'bekliyor') return { durum: 'ret', kod: 'kart_kapali' };
    if (karar === 'reddet') {
      this.#zamanlayiciTemizle(istekId);
      const simdi = this.#saat();
      kayit.durum = 'reddedildi';
      kayit.sonuc = { durum: 'reddedildi' };
      kayit.tamamlandiMs = simdi;
      this.#gunluk?.yaz({ istekId, komut: kayit.komut, sonuc: 'reddedildi', sureMs: simdi - kayit.olusturulduMs });
      this.#bekleyeniCoz(istekId, { tur: 'reddedildi' });
      this.#bildir();
      return { durum: 'tamam', istek: kayit };
    }
    if (!imzaGecerliMi(imza)) return { durum: 'ret', kod: 'imza_gecersiz' };
    this.#zamanlayiciTemizle(istekId);
    kayit.durum = 'calisiyor';
    this.#bekleyeniCoz(istekId, { tur: 'onayla', imza });
    this.#bildir();
    return { durum: 'tamam', istek: kayit, imza };
  }

  sonucYaz(istekId: string, girdi: YoneticiSonucGirdisi): YoneticiSonucu | null {
    const kayit = this.#kayitlar.get(istekId);
    if (kayit === undefined) return null;
    this.#zamanlayiciTemizle(istekId);
    const sonSatirlar = sonSatirlariHazirla(girdi);
    const cikisKodu = girdi.cikisKodu !== undefined && Number.isInteger(girdi.cikisKodu)
      ? Math.max(-255, Math.min(255, girdi.cikisKodu))
      : undefined;
    const temiz = YoneticiSonucSemasi.parse({
      durum: girdi.durum,
      ...(cikisKodu === undefined ? {} : { cikisKodu }),
      ...(sonSatirlar === undefined ? {} : { sonSatirlar }),
    });
    kayit.durum = temiz.durum;
    kayit.sonuc = temiz;
    kayit.tamamlandiMs = this.#saat();
    this.#sonuclariBuda(kayit.tamamlandiMs);
    this.#bildir();
    return temiz;
  }

  /** İstemci bağlantıyı kapatınca bekleyen isteği iptal eder (`reddedildi`). */
  iptal(istekId: string): boolean {
    this.#sureleriDenetle();
    const kayit = this.#kayitlar.get(istekId);
    if (kayit === undefined || kayit.durum !== 'bekliyor') return false;
    this.#zamanlayiciTemizle(istekId);
    const simdi = this.#saat();
    kayit.durum = 'reddedildi';
    kayit.sonuc = { durum: 'reddedildi' };
    kayit.tamamlandiMs = simdi;
    this.#gunluk?.yaz({ istekId, komut: kayit.komut, sonuc: 'iptal', sureMs: simdi - kayit.olusturulduMs });
    this.#bekleyeniCoz(istekId, { tur: 'iptal' });
    this.#bildir();
    return true;
  }

  kararBekle(istekId: string): Promise<KararOlayi> {
    this.#sureleriDenetle();
    const kayit = this.#kayitlar.get(istekId);
    if (kayit === undefined) return Promise.resolve({ tur: 'iptal' });
    if (kayit.durum === 'suresi_doldu') return Promise.resolve({ tur: 'suresi_doldu' });
    if (kayit.durum === 'reddedildi') return Promise.resolve({ tur: 'reddedildi' });
    const mevcut = this.#bekleyenler.get(istekId);
    if (mevcut !== undefined) return mevcut.soz;
    let coz!: (olay: KararOlayi) => void;
    const soz = new Promise<KararOlayi>((resolve) => { coz = resolve; });
    this.#bekleyenler.set(istekId, { soz, coz });
    return soz;
  }

  degisince(fn: () => void): () => void {
    this.#dinleyiciler.add(fn);
    return () => {
      this.#dinleyiciler.delete(fn);
    };
  }

  kapat(): void {
    for (const zamanlayici of this.#zamanlayicilar.values()) clearTimeout(zamanlayici);
    this.#zamanlayicilar.clear();
    for (const [id, bekleyen] of [...this.#bekleyenler]) {
      this.#bekleyenler.delete(id);
      bekleyen.coz({ tur: 'iptal' });
    }
    this.#dinleyiciler.clear();
  }

  #sureleriDenetle(): void {
    const simdi = this.#saat();
    let degisti = false;
    for (const kayit of this.#kayitlar.values()) {
      if (kayit.durum === 'bekliyor' && kayit.bitisMs <= simdi) {
        this.#zamanlayiciTemizle(kayit.istekId);
        kayit.durum = 'suresi_doldu';
        kayit.sonuc = { durum: 'suresi_doldu' };
        kayit.tamamlandiMs = simdi;
        this.#gunluk?.yaz({
          istekId: kayit.istekId, komut: kayit.komut, sonuc: 'suresi_doldu', sureMs: simdi - kayit.olusturulduMs,
        });
        this.#bekleyeniCoz(kayit.istekId, { tur: 'suresi_doldu' });
        degisti = true;
      }
    }
    if (degisti) this.#bildir();
  }

  #zamanlayiciKur(kayit: YoneticiIstekKaydi): void {
    if (!this.#zamanlayiciAcik) return;
    const kalan = Math.max(1, kayit.bitisMs - this.#saat());
    const t = setTimeout(() => {
      this.#zamanlayicilar.delete(kayit.istekId);
      this.#sureleriDenetle();
    }, kalan);
    t.unref();
    this.#zamanlayicilar.set(kayit.istekId, t);
  }

  #zamanlayiciTemizle(istekId: string): void {
    const t = this.#zamanlayicilar.get(istekId);
    if (t === undefined) return;
    clearTimeout(t);
    this.#zamanlayicilar.delete(istekId);
  }

  #bekleyeniCoz(istekId: string, olay: KararOlayi): void {
    const bekleyen = this.#bekleyenler.get(istekId);
    if (bekleyen === undefined) return;
    this.#bekleyenler.delete(istekId);
    bekleyen.coz(olay);
  }

  #pencereBuda(simdi: number): void {
    const esik = simdi - YONETICI_SAAT_MS;
    this.#istekZamanlari = this.#istekZamanlari.filter((t) => t > esik);
  }

  #sonuclariBuda(simdi: number): void {
    for (const [id, k] of [...this.#kayitlar]) {
      if (k.durum !== 'bekliyor' && k.durum !== 'calisiyor'
        && k.tamamlandiMs !== undefined && simdi - k.tamamlandiMs > this.#sonucSaklamaMs) {
        this.#kayitlar.delete(id);
      }
    }
    if (this.#kayitlar.size <= YONETICI_LISTE_EN_COK) return;
    for (const [id, k] of [...this.#kayitlar]) {
      if (this.#kayitlar.size <= YONETICI_LISTE_EN_COK) break;
      if (k.durum !== 'bekliyor' && k.durum !== 'calisiyor') this.#kayitlar.delete(id);
    }
  }

  #bildir(): void {
    for (const fn of [...this.#dinleyiciler]) {
      try {
        fn();
      } catch {
        // dinleyici hatası istek akışını bozmaz
      }
    }
  }
}
