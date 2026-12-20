// Unix soket IPC sunucusu: el sıkışma, token'dan türeyen rol, metot tablosu, sonuç sözleşmesi,
// çıkış hattı (plan §3.1, §3.2, §3.6, §8.4; v4 §28.4). Kanca yetkisi her istekte yeniden denetlenir.
import { chmod, lstat } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { dirname } from 'node:path';
import {
  ElSikismaSemasi, KISISEL_METOTLAR, PROTOKOL_SURUMU, SONUC_SOZLESMELERI, type Istek, type Metod, type SonucSozlesmesi,
} from '@ofis/contracts';
import { cikisaHazirla, type YanitGovdesi } from '../cikis/cikis.js';
import { parametreleriCoz } from '../cikis/tersEsleme.js';
import { KayitModu, type ModAnligi } from '../cikis/kayitModu.js';
import { ozelDizinHazirla } from '../yollar.js';
import { AsiriBuyukHatasi, SatirCozucu, satirYap } from './cerceve.js';
import { istekDogrula, jsonCoz, nesneMi } from './istek.js';
import { kancaMetoduYetkili } from './kancaYetki.js';
import { IpcHatasi, type IstekBaglami, type Isleyici, type MetotSecenekleri, type Rol } from './tipler.js';
import { KancaTokenDeposu, tokenEsit } from './token.js';

export { PROTOKOL_SURUMU };
export { istekDogrula, type DogrulamaSonucu } from './istek.js';
export {
  IpcHatasi,
  type CerceveBasincSonucu,
  type IstekBaglami,
  type Isleyici,
  type MetotSecenekleri,
  type OlayGonderimi,
  type Rol,
} from './tipler.js';

export interface SunucuSecenekleri {
  soketYolu: string;
  /** `ui` token'ı. Verilmezse `tokenAyarla` çağrılana dek `dinle` reddedilir. */
  token?: string;
  hostVersion: string;
  protocolVersion?: number;
  /** El sıkışma gelmezse bağlantı bu sürede kapanır. */
  elSikismaMs?: number;
  kayitModu?: KayitModu;
  saat?: () => number;
}

interface Kayit {
  isleyici: Isleyici;
  roller: ReadonlySet<Rol>;
  sonuc: SonucSozlesmesi;
  modGecisi: boolean;
}

interface Kimlik {
  rol: Rol;
  runId: string | null;
  /** Kanca bağlantısının token'ı (her istekte yeniden doğrulanır); `ui` için null. */
  token: string | null;
}

interface Uretilen {
  govde: YanitGovdesi;
  kayit: Kayit | null;
  /** Mod geçişi metodunda işleyicinin kesinleştirdiği mod (yanıt zarfı bununla damgalanır). */
  zarf?: ModAnligi;
}

interface Baglanti {
  no: number;
  soket: Socket;
  kimlik: Kimlik | null;
  kapaniyor: boolean;
  kapanis: (() => void)[];
}

export class IpcSunucusu {
  readonly kayitModu: KayitModu;
  readonly #metotlar = new Map<Metod, Kayit>();
  readonly #baglantilar = new Set<Baglanti>();
  readonly #soketYolu: string;
  readonly #hostVersion: string;
  readonly #protocolVersion: number;
  readonly #elSikismaMs: number;
  readonly #kanca: KancaTokenDeposu;
  #token = '';
  #sunucu: Server | null = null;
  #sayac = 0;

  constructor(sec: SunucuSecenekleri) {
    this.#soketYolu = sec.soketYolu;
    this.#hostVersion = sec.hostVersion;
    this.#protocolVersion = sec.protocolVersion ?? PROTOKOL_SURUMU;
    this.#elSikismaMs = sec.elSikismaMs ?? 5000;
    this.kayitModu = sec.kayitModu ?? new KayitModu();
    this.#kanca = new KancaTokenDeposu(sec.saat);
    if (sec.token !== undefined) this.tokenAyarla(sec.token);
  }

  /** `ui` rolünün token'ı (host.token). */
  tokenAyarla(token: string): void {
    if (token.length === 0) throw new Error('Boş token kullanılamaz');
    this.#token = token;
  }

  /** Koşu başına süreli `kanca` token'ı üretir (yalnız bellekte). */
  kancaTokenUret(runId: string, sureMs: number): string {
    return this.#kanca.uret(runId, sureMs);
  }

  /** Kanca token'ının bağlı olduğu koşu kimliği; geçersiz/süresi dolmuşsa null (yönetici soketi atfı). */
  kancaTokenDogrula(gelen: unknown): string | null {
    return this.#kanca.dogrula(gelen);
  }

  /** Token'ı siler ve o koşunun açık kanca bağlantılarını koparır. */
  kancaTokenIptal(runId: string): void {
    this.#kanca.iptal(runId);
    for (const b of this.#baglantilar) {
      if (b.kimlik?.rol === 'kanca' && b.kimlik.runId === runId) b.soket.destroy();
    }
  }

  metotKaydet(ad: Metod, isleyici: Isleyici, secenekler: MetotSecenekleri = {}): void {
    if (this.#metotlar.has(ad)) throw new Error(`Metot zaten kayıtlı: ${ad}`);
    const sozlesme = SONUC_SOZLESMELERI[ad];
    // Kişisel metodun sonuç şeması ve kayıt modu kuralı yalnız contracts'tan gelir (v4 §28.2 madde 6).
    if (KISISEL_METOTLAR.has(ad) && (sozlesme === undefined || sozlesme.adIcermez)) {
      throw new Error(`Kişisel metodun sınıflı sonuç sözleşmesi contracts'ta tanımlı olmalı: ${ad}`);
    }
    // Modül sözleşmeyi yineleyebilir (aynı şema nesnesi, aynı kural) ama geçersiz kılamaz.
    const ayni = (a: SonucSozlesmesi, b: SonucSozlesmesi): boolean => a.sema === b.sema && a.adIcermez === b.adIcermez;
    if (sozlesme !== undefined && secenekler.sonuc !== undefined && !ayni(secenekler.sonuc, sozlesme)) {
      throw new Error(`Sözleşmedeki sonuç şeması geçersiz kılınamaz: ${ad}`);
    }
    const sonuc = sozlesme ?? secenekler.sonuc;
    if (sonuc === undefined) throw new Error(`Metodun sonuç sözleşmesi yok: ${ad}`);
    this.#metotlar.set(ad, {
      isleyici,
      roller: new Set(secenekler.roller ?? ['ui']),
      sonuc,
      modGecisi: secenekler.modGecisi === true,
    });
  }

  get baglantiSayisi(): number {
    return this.#baglantilar.size;
  }

  /**
   * Soket dizinini 0700 hazırlar, soketi dinlemeye açar, 0600 yapıp doğrular.
   * umask kullanılmaz: dizin 0700 ve bize ait olduğundan bind ile chmod arasında
   * başka kullanıcı bağlanamaz; süreç geneli umask yarışı da doğmaz.
   */
  async dinle(): Promise<void> {
    if (this.#token.length === 0) throw new Error('Token ayarlanmadan soket kabulü başlamaz');
    const yol = this.#soketYolu;
    await ozelDizinHazirla(dirname(yol));
    const sunucu = createServer((soket) => this.#baglan(soket));
    await new Promise<void>((coz, reddet) => {
      sunucu.once('error', reddet);
      sunucu.listen(yol, () => {
        sunucu.off('error', reddet);
        coz();
      });
    });
    this.#sunucu = sunucu;
    await chmod(yol, 0o600);
    const bilgi = await lstat(yol);
    const uid = process.getuid?.();
    if (!bilgi.isSocket() || (bilgi.mode & 0o777) !== 0o600 || (uid !== undefined && bilgi.uid !== uid)) {
      await this.kapat();
      throw new Error(`Soket izinleri doğrulanamadı: ${yol}`);
    }
  }

  /** Yeni bağlantı almayı keser, açık bağlantıları kapatır (Node soket dosyasını siler). */
  async kapat(): Promise<void> {
    const sunucu = this.#sunucu;
    this.#sunucu = null;
    for (const b of this.#baglantilar) b.soket.destroy();
    if (sunucu === null) return;
    await new Promise<void>((coz) => sunucu.close(() => coz()));
  }

  #baglan(soket: Socket): void {
    const b: Baglanti = { no: ++this.#sayac, soket, kimlik: null, kapaniyor: false, kapanis: [] };
    this.#baglantilar.add(b);
    const cozucu = new SatirCozucu();
    const zamanlayici = setTimeout(() => soket.destroy(), this.#elSikismaMs);
    zamanlayici.unref();
    soket.on('data', (parca: Buffer) => {
      if (b.kapaniyor) return;
      let satirlar: string[];
      try {
        satirlar = cozucu.ekle(parca);
      } catch (hata) {
        if (hata instanceof AsiriBuyukHatasi && b.kimlik !== null) {
          // Yalnız doğrulanmış istemciye neden bildirilir; sonra bağlantı kapanır.
          const govde = hataGovdesi(null, 'asiri_buyuk', 'İstek satırı 1 MB sınırını aşıyor');
          this.#kapanisaGec(b, this.#yanitCikisi(govde, this.kayitModu.anlik()));
        } else {
          soket.destroy();
        }
        return;
      }
      for (const satir of satirlar) {
        if (b.kapaniyor || soket.destroyed) return;
        if (b.kimlik === null) {
          if (this.#elSikis(b, satir)) clearTimeout(zamanlayici);
        } else {
          void this.#istekIsle(b, b.kimlik, satir);
        }
      }
    });
    soket.on('error', () => soket.destroy());
    soket.on('close', () => {
      clearTimeout(zamanlayici);
      this.#baglantilar.delete(b);
      for (const fn of b.kapanis.splice(0)) guvenliCagir(fn);
    });
  }

  /** Rol, sunulan token'dan türer; beyan edilen rol uyuşmazsa ayrıntısız ret. */
  #kimlikTuret(token: unknown): Kimlik | null {
    // İki karşılaştırma da her zaman yapılır.
    const ui = tokenEsit(this.#token, token);
    const kancaRunId = this.#kanca.dogrula(token);
    if (ui) return { rol: 'ui', runId: null, token: null };
    if (kancaRunId !== null && typeof token === 'string') return { rol: 'kanca', runId: kancaRunId, token };
    return null;
  }

  /** true → el sıkışma başarılı. Başarısızlıkta bağlantı kapanır. */
  #elSikis(b: Baglanti, satir: string): boolean {
    const mesaj = jsonCoz(satir);
    const kimlik = this.#kimlikTuret(nesneMi(mesaj) ? mesaj['token'] : undefined);
    // Token yok/yanlış → ayrıntı vermeden kapat (sürüm bilgisi de sızmaz).
    const istek = ElSikismaSemasi.safeParse(mesaj);
    if (kimlik === null || !istek.success || istek.data.rol !== kimlik.rol) {
      b.soket.destroy();
      return false;
    }
    const protocolVersion = this.#protocolVersion;
    const hostVersion = this.#hostVersion;
    if (istek.data.protocolVersion !== protocolVersion) {
      // contracts `ElSikismaYanitiSemasi` hata dalı
      this.#kapanisaGec(b, {
        ok: false,
        protocolVersion,
        hostVersion,
        hata: { kod: 'surum_uyusmazligi', mesaj: 'Protokol sürümü uyuşmuyor' },
      });
      return false;
    }
    b.kimlik = kimlik;
    b.soket.write(satirYap({ ok: true, protocolVersion, hostVersion }));
    return true;
  }

  /** Son satırı yazar, yazma yönünü kapatır; istemci kapatmazsa kısa süre sonra koparır. */
  #kapanisaGec(b: Baglanti, sonSatir: unknown): void {
    b.kapaniyor = true;
    b.soket.end(satirYap(sonSatir));
    setTimeout(() => b.soket.destroy(), 1000).unref();
  }

  #yazilabilir(b: Baglanti): boolean {
    return !b.kapaniyor && !b.soket.destroyed && b.soket.writable;
  }

  #yanitCikisi(govde: YanitGovdesi, baslangic: ReturnType<KayitModu['anlik']>): unknown {
    return cikisaHazirla({ tur: 'yanit', yanit: govde, baslangic }, this.kayitModu);
  }

  /** Kanca token'ı hâlâ geçerli ve aynı koşuya mı bağlı (süre dolumu ve iptal her istekte). */
  #kimlikGecerli(kimlik: Kimlik): boolean {
    if (kimlik.rol === 'ui') return true;
    return kimlik.token !== null && this.#kanca.dogrula(kimlik.token) === kimlik.runId;
  }

  async #istekIsle(b: Baglanti, kimlik: Kimlik, satir: string): Promise<void> {
    if (!this.#kimlikGecerli(kimlik)) {
      b.soket.destroy();
      return;
    }
    // Yanıt, isteğin başladığı andaki revizyonu taşır (geç yanıt ayırt edilsin).
    const baslangic = this.kayitModu.anlik();
    const sonrakiler: (() => void)[] = [];
    const uretilen = await this.#yanitUret(b, kimlik, satir, sonrakiler);
    const { kayit, zarf: gecis } = uretilen;
    if (!this.#yazilabilir(b)) return;
    // Modu değiştiren metodun yanıtı, yazım anındaki değil işleyicinin kesinleştirdiği revizyonu taşır.
    const zarf = kayit?.modGecisi === true ? (gecis ?? this.kayitModu.anlik()) : baslangic;
    // İşleyici kapalı mod görünümü üretmiş olabilir: yazımdan önce mod açılıp revizyon değiştiyse ad
    // içerebilen sonuç içeriksiz reddedilir (genel sözlük hesap/rol/kişisel satırı kapsamaz).
    const modKaydi = this.kayitModu.acik && this.kayitModu.rev !== zarf.rev;
    const govde = modKaydi && uretilen.govde.ok && (kayit?.sonuc.adIcermez !== true || kayit.sonuc.modGecisindeRet === true)
      ? hataGovdesi(uretilen.govde.id, 'kayit_modu', 'Kayıt modu değişti')
      : uretilen.govde;
    const adIcermez = govde.ok && kayit?.sonuc.adIcermez === true;
    const sunum = govde.ok ? kayit?.sonuc.sunum : undefined;
    b.soket.write(satirYap(cikisaHazirla({ tur: 'yanit', yanit: govde, baslangic: zarf, adIcermez, sunum }, this.kayitModu)));
    for (const fn of sonrakiler) guvenliCagir(fn);
  }

  async #yanitUret(b: Baglanti, kimlik: Kimlik, satir: string, sonrakiler: (() => void)[]): Promise<Uretilen> {
    const dogrulama = istekDogrula(jsonCoz(satir));
    if (dogrulama.tur !== 'gecerli') {
      const govde =
        dogrulama.tur === 'bilinmeyen'
          ? hataGovdesi(dogrulama.id, 'bilinmeyen_metod', 'Bilinmeyen metot')
          : hataGovdesi(dogrulama.id, 'gecersiz_istek', 'İstek biçimi geçersiz');
      return { govde, kayit: null };
    }
    const { istek } = dogrulama;
    const kayit = this.#metotlar.get(istek.method);
    if (kayit === undefined) return { govde: hataGovdesi(istek.id, 'bilinmeyen_metod', 'Bilinmeyen metot'), kayit: null };
    if (!kayit.roller.has(kimlik.rol) || (kimlik.rol === 'kanca' && !kancaMetoduYetkili(kimlik.runId, istek.method))) {
      return { govde: hataGovdesi(istek.id, 'yetkisiz', 'Bu rol bu metodu çağıramaz'), kayit: null };
    }
    return { ...(await this.#cagir(b, kimlik, istek, kayit, sonrakiler)), kayit };
  }

  async #cagir(
    b: Baglanti,
    kimlik: Kimlik,
    istek: Istek,
    kayit: Kayit,
    sonrakiler: (() => void)[],
  ): Promise<{ govde: YanitGovdesi; zarf?: ModAnligi }> {
    const baglam: IstekBaglami = {
      rol: kimlik.rol,
      baglantiNo: b.no,
      runId: kimlik.runId,
      olayGonder: (abonelikId, olay) => {
        if (!this.#yazilabilir(b)) return 'yazilamaz';
        // Kayıt modunda `ozel`/`finans` görevin olayı hiç satır oluşturmaz (v4 §26.2).
        if (this.kayitModu.olayGizliMi(olay)) return 'atlandi';
        const cerceve = cikisaHazirla({ tur: 'olay', abonelikId, olay }, this.kayitModu);
        // Süzülemeyen çerçeve gönderilmez (fail-closed); abone bunu duraklama olarak ele alır.
        if (cerceve === null) return 'suzulemedi';
        b.soket.write(satirYap(cerceve));
        return 'gonderildi';
      },
      kapaninca: (fn) => {
        if (b.soket.destroyed) fn();
        else b.kapanis.push(fn);
      },
      cerceveGonder: (cerceve) => {
        if (cerceve.tur === 'olay' || !this.#yazilabilir(b)) return false;
        b.soket.write(satirYap(cerceve));
        return true;
      },
      cerceveGonderBasincli: (cerceve) => {
        if (cerceve.tur === 'olay' || !this.#yazilabilir(b)) return 'yazilamaz';
        return b.soket.write(satirYap(cerceve)) ? 'gonderildi' : 'bekle';
      },
      bosalinca: (fn) => {
        if (!this.#yazilabilir(b)) return () => undefined;
        const cagir = (): void => guvenliCagir(fn);
        b.soket.once('drain', cagir);
        return () => { b.soket.off('drain', cagir); };
      },
      yanittanSonra: (fn) => {
        sonrakiler.push(fn);
      },
    };
    // Mod geçişi senkron uygulanır: zarf, çağrının hemen ardından (başka istek araya girmeden) alınır.
    const gecisMi = kayit.modGecisi;
    let zarf: ModAnligi | undefined;
    try {
      // Kayıt modunda sahne/panodan dönen takma ad gerçek kimliğe çözülür (D8 sahne.ts:98).
      const ham: unknown = kayit.isleyici(parametreleriCoz(istek.method, istek.params, this.kayitModu), baglam);
      if (gecisMi) zarf = this.kayitModu.anlik();
      const result: unknown = await ham;
      // Sözleşmeye uymayan sonuç (ör. sınıfsız kişisel alan) gönderilmez.
      const dogru = kayit.sonuc.sema.safeParse(result ?? null);
      if (!dogru.success) return zarfla(hataGovdesi(istek.id, 'ic_hata', 'İç hata'), zarf);
      return zarfla({ id: istek.id, ok: true, result: dogru.data }, zarf);
    } catch (hata) {
      if (gecisMi) zarf ??= this.kayitModu.anlik();
      if (hata instanceof IpcHatasi) return zarfla(hataGovdesi(istek.id, hata.kod, hata.message), zarf);
      // İç ayrıntı istemciye sızmaz.
      return zarfla(hataGovdesi(istek.id, 'ic_hata', 'İç hata'), zarf);
    }
  }
}

function zarfla(govde: YanitGovdesi, zarf: ModAnligi | undefined): { govde: YanitGovdesi; zarf?: ModAnligi } {
  return zarf === undefined ? { govde } : { govde, zarf };
}

function hataGovdesi(id: string | null, kod: string, mesaj: string): YanitGovdesi {
  return { id, ok: false, hata: { kod, mesaj } };
}

function guvenliCagir(fn: () => void): void {
  try {
    fn();
  } catch {
    // temizlik/son iş hatası bağlantıyı etkilemez
  }
}
