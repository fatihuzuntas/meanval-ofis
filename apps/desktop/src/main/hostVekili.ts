// Host vekili (plan §3.1, §3.2): host.sock'a bağlanır, `ui` rolüyle el sıkışır; bağlanamazsa
// host'u başlatıp 5 sn dener; koparsa üstel geri çekilmeyle yeniden bağlanır. İstek kimliği,
// zaman aşımı, 1 MB çerçeve sınırı, modRev taşıma ve tek paylaşılan abonelik akışı burada.
import type { Socket } from 'node:net';
import {
  OlayAboneSonucuSemasi,
  OlayCercevesiSemasi,
  PROTOKOL_SURUMU,
  YanitSemasi,
  type KayitliOlay,
  type Metod,
} from '@ofis/contracts';
import type { BaglantiDurumu } from '../ortak/kopru.js';
import { AbonelikCoklayici, type AboneYonetimi } from './abonelikCoklayici.js';
import { jsonCoz, satirYap } from './cerceve.js';
import { elSikis, type Deneme } from './elSikisma.js';
import { istekZamanAsimiMs, VARSAYILAN_ISTEK_ZAMAN_ASIMI_MS } from './zamanAsimlari.js';

export class VekilHatasi extends Error {
  readonly kod: string;
  readonly modRev?: number;
  constructor(kod: string, mesaj: string, modRev?: number) {
    super(mesaj);
    this.kod = kod;
    if (modRev !== undefined) this.modRev = modRev;
    this.name = 'VekilHatasi';
  }
}

export interface VekilYaniti {
  result: unknown;
  modRev: number;
}

export interface HostBaslatmaSecenekleri {
  /** Önceki başlatma penceresi başarısız olduysa `runtime.json` atlanıp yeniden keşif yapılır (§3.3). */
  runtimeYenile?: boolean;
}

export interface HostVekiliSecenekleri {
  soketYolu: string;
  tokenYolu: string;
  /** Host'a ulaşılamazsa tur başına bir kez çağrılır (süreci başlatır, beklemez). */
  hostuBaslat?: (sec?: HostBaslatmaSecenekleri) => Promise<void>;
  /** Başlatmadan sonra bağlanmayı deneme süresi (plan §3.2: 5 sn). */
  baslatmaBeklemeMs?: number;
  denemeAraligiMs?: number;
  ilkGeriCekilmeMs?: number;
  enCokGeriCekilmeMs?: number;
  istekZamanAsimiMs?: number;
  elSikismaZamanAsimiMs?: number;
}

interface Bekleyen {
  method: Metod;
  coz: (yanit: VekilYaniti) => void;
  reddet: (hata: VekilHatasi) => void;
  zamanlayici: NodeJS.Timeout;
  /** Yanıt işlenirken, sonraki satırlardan önce eşzamanlı çağrılır (abonelik yarışı için). */
  hemen?: (yanit: VekilYaniti) => void;
}

function bekle(ms: number): Promise<void> {
  return new Promise((coz) => setTimeout(coz, ms).unref());
}

function guvenli(fn: () => void): void {
  try {
    fn();
  } catch {
    // dinleyici hatası vekili bozmaz
  }
}

function nesneMi(deger: unknown): deger is Record<string, unknown> {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger);
}

export class HostVekili {
  readonly #sec: Required<Omit<HostVekiliSecenekleri, 'hostuBaslat'>> & Pick<HostVekiliSecenekleri, 'hostuBaslat'>;
  readonly #bekleyenler = new Map<string, Bekleyen>();
  readonly #coklayici = new AbonelikCoklayici();
  readonly #durumDinleyicileri = new Set<(d: BaglantiDurumu) => void>();
  readonly #mainDinleyicileri = new Set<(cerceve: Record<string, unknown>) => void>();
  readonly #modGecisiDinleyicileri = new Set<() => void>();
  #sonModRev: number | null = null;
  #durum: BaglantiDurumu = { durum: 'kapali' };
  #soket: Socket | null = null;
  #zamanlayici: NodeJS.Timeout | null = null;
  #nesil = 0;
  #sayac = 0;
  #deneme = 0;
  #geriCekilme: number;
  #runtimeYenile = false;
  #basladi = false;
  #kapali = false;

  constructor(sec: HostVekiliSecenekleri) {
    this.#sec = {
      baslatmaBeklemeMs: 5000,
      denemeAraligiMs: 200,
      ilkGeriCekilmeMs: 250,
      enCokGeriCekilmeMs: 10_000,
      istekZamanAsimiMs: VARSAYILAN_ISTEK_ZAMAN_ASIMI_MS,
      elSikismaZamanAsimiMs: 3000,
      ...sec,
    };
    this.#geriCekilme = this.#sec.ilkGeriCekilmeMs;
  }

  get durum(): BaglantiDurumu {
    return this.#durum;
  }

  /** Dinleyiciyi hemen güncel durumla çağırır; dönen fonksiyon bırakır. */
  durumDinle(fn: (d: BaglantiDurumu) => void): () => void {
    this.#durumDinleyicileri.add(fn);
    guvenli(() => fn(this.#durum));
    return () => this.#durumDinleyicileri.delete(fn);
  }

  /**
   * Yanıt ve olay çerçevesi dışındaki host çerçeveleri (ör. ileride `bildirim.mac`, v4 §27.0).
   * Yalnız main tüketir; renderer'a iletilmez.
   */
  mainCercevesiDinle(fn: (cerceve: Record<string, unknown>) => void): () => void {
    this.#mainDinleyicileri.add(fn);
    return () => this.#mainDinleyicileri.delete(fn);
  }

  /** Kayıt modu geçişi (`modRev` artışı ya da `kayitModu: true` yanıtı) algılandığında çağrılır (v4 §28.4). */
  modGecisiDinle(fn: () => void): () => void {
    this.#modGecisiDinleyicileri.add(fn);
    return () => this.#modGecisiDinleyicileri.delete(fn);
  }

  baslat(): void {
    if (this.#basladi || this.#kapali) return;
    this.#basladi = true;
    void this.#tur();
  }

  /** Bekleyen geri çekilmeyi iptal eder, mevcut bağlantıyı bırakıp hemen yeniden dener. */
  yenidenBaglan(): void {
    if (this.#kapali) return;
    this.#basladi = true;
    this.#nesil++;
    this.#zamanlayiciTemizle();
    this.#soketiBirak('yeniden_baglaniliyor');
    this.#geriCekilme = this.#sec.ilkGeriCekilmeMs;
    void this.#tur();
  }

  /** Bağlantıyı kapatır; host'a dokunmaz (pencere kapanınca host yaşar, §3.2 madde 7). */
  kapat(): void {
    if (this.#kapali) return;
    this.#kapali = true;
    this.#nesil++;
    this.#zamanlayiciTemizle();
    this.#soketiBirak('vekil_kapandi');
    this.#coklayici.temizle();
    this.#durumAyarla({ durum: 'kapali' });
    this.#durumDinleyicileri.clear();
    this.#mainDinleyicileri.clear();
    this.#modGecisiDinleyicileri.clear();
  }

  cagir(method: Metod, params?: unknown, zamanAsimiMs?: number): Promise<VekilYaniti> {
    return this.#istek(method, params, zamanAsimiMs);
  }

  /** `afterEventId` sonrasından olaylar; soket başına tek host aboneliğini yerel abonelere çoklar. */
  abone(afterEventId: number, cb: (olay: KayitliOlay, modRev: number) => void): () => void {
    return this.#coklayici.ekle(afterEventId, cb, this.#durum.durum === 'bagli', this.#aboneYonetimi());
  }

  #istek(
    method: Metod,
    params: unknown,
    zamanAsimiMs?: number,
    hemen?: (yanit: VekilYaniti) => void,
  ): Promise<VekilYaniti> {
    const soket = this.#soket;
    if (soket === null || this.#durum.durum !== 'bagli') {
      return Promise.reject(new VekilHatasi('baglanti_yok', 'Host bağlantısı yok'));
    }
    const id = `m${++this.#sayac}`;
    const satir = satirYap({ v: PROTOKOL_SURUMU, id, method, params: params === undefined ? {} : params });
    if (satir === null) return Promise.reject(new VekilHatasi('asiri_buyuk', 'İstek 1 MB sınırını aşıyor'));
    return new Promise((coz, reddet) => {
      const zamanlayici = setTimeout(() => {
        this.#bekleyenler.delete(id);
        reddet(new VekilHatasi('zaman_asimi', 'Host yanıt vermedi'));
      }, istekZamanAsimiMs(method, this.#sec.istekZamanAsimiMs, zamanAsimiMs));
      zamanlayici.unref();
      this.#bekleyenler.set(id, { method, coz, reddet, zamanlayici, ...(hemen === undefined ? {} : { hemen }) });
      soket.write(satir);
    });
  }

  #aboneYonetimi(): AboneYonetimi {
    return {
      aboneAc: (baslangic, nesil) => this.#aboneGonder(baslangic, nesil),
      aboneIptal: (abonelikId) => this.#aboneIptalGonder(abonelikId),
    };
  }

  #aboneGonder(afterEventId: number, nesil: number): void {
    const kaydet = ({ result }: VekilYaniti): void => {
      const r = OlayAboneSonucuSemasi.safeParse(result);
      if (r.success) {
        this.#coklayici.abonelikKaydet(r.data.abonelikId, nesil, (id) => this.#aboneIptalGonder(id));
      } else {
        this.#coklayici.abonelikBasarisiz(nesil);
      }
    };
    this.#istek('olay.abone', { afterEventId }, undefined, kaydet).catch(() => {
      this.#coklayici.abonelikBasarisiz(nesil);
    });
  }

  #aboneIptalGonder(abonelikId: string): void {
    this.#istek('olay.aboneIptal', { abonelikId }).catch(() => undefined);
  }

  async #tur(): Promise<void> {
    const nesil = this.#nesil;
    this.#zamanlayiciTemizle();
    this.#durumAyarla({ durum: 'baglaniyor', deneme: ++this.#deneme });
    let bitis = 0;
    let baslatildi = false;
    let son: Deneme;
    for (;;) {
      son = await elSikis(this.#sec.soketYolu, this.#sec.tokenYolu, this.#sec.elSikismaZamanAsimiMs);
      if (nesil !== this.#nesil || this.#kapali) {
        if (son.tur === 'bagli') son.soket.destroy();
        return;
      }
      if (son.tur === 'bagli') return this.#baglandi(son);
      if (son.tur === 'surum') {
        this.#durumAyarla({ durum: 'hata', kod: 'surum_uyusmazligi', mesaj: son.neden });
        return this.#planla(son.neden, this.#sec.enCokGeriCekilmeMs, false);
      }
      if (son.tur === 'ulasilamadi' && !baslatildi && this.#sec.hostuBaslat !== undefined) {
        baslatildi = true;
        try {
          await this.#sec.hostuBaslat({ runtimeYenile: this.#runtimeYenile });
          // 5 sn penceresi başlatma (runtime keşfi dahil) bittikten sonra başlar.
          bitis = Date.now() + this.#sec.baslatmaBeklemeMs;
        } catch (hata) {
          if (nesil !== this.#nesil) return;
          const kod = hata instanceof VekilHatasi ? hata.kod : 'host_baslatilamadi';
          const mesaj = hata instanceof Error ? hata.message : 'Host başlatılamadı';
          this.#durumAyarla({ durum: 'hata', kod, mesaj });
          return this.#planla(kod, undefined, false);
        }
      }
      // Başlatma denenmediyse beklemenin anlamı yok; doğrudan geri çekil.
      if (!baslatildi || Date.now() >= bitis) break;
      await bekle(this.#sec.denemeAraligiMs);
      if (nesil !== this.#nesil || this.#kapali) return;
    }
    // Başlatma penceresi bağlantısız bittiyse bir sonraki denemede runtime.json yeniden keşfedilir (§3.3).
    if (baslatildi && son.tur === 'ulasilamadi') this.#runtimeYenile = true;
    this.#planla(son.neden);
  }

  #planla(neden: string, sabitMs?: number, durumYaz = true): void {
    const ms = sabitMs ?? this.#geriCekilme;
    if (sabitMs === undefined) this.#geriCekilme = Math.min(this.#geriCekilme * 2, this.#sec.enCokGeriCekilmeMs);
    if (durumYaz) this.#durumAyarla({ durum: 'kopuk', neden, sonrakiDenemeMs: ms });
    const nesil = this.#nesil;
    this.#zamanlayici = setTimeout(() => {
      this.#zamanlayici = null;
      if (nesil === this.#nesil && !this.#kapali) void this.#tur();
    }, ms);
    this.#zamanlayici.unref();
  }

  #baglandi(d: Extract<Deneme, { tur: 'bagli' }>): void {
    const { soket, cozucu } = d;
    this.#soket = soket;
    this.#runtimeYenile = false;
    this.#geriCekilme = this.#sec.ilkGeriCekilmeMs;
    soket.on('data', (parca: Buffer) => {
      let satirlar: string[];
      try {
        satirlar = cozucu.ekle(parca);
      } catch {
        soket.destroy();
        return;
      }
      for (const satir of satirlar) this.#satirIsle(satir);
    });
    soket.on('error', () => undefined);
    soket.on('close', () => this.#koptu(soket));
    this.#durumAyarla({ durum: 'bagli', hostVersion: d.hostVersion, protocolVersion: d.protocolVersion });
    for (const satir of d.artik) this.#satirIsle(satir);
    this.#coklayici.baglandi(this.#aboneYonetimi());
  }

  #koptu(soket: Socket): void {
    if (this.#soket !== soket) return;
    this.#soket = null;
    this.#bekleyenleriReddet('baglanti_koptu');
    if (this.#kapali) return;
    this.#planla('baglanti_koptu');
  }

  #soketiBirak(neden: string): void {
    const soket = this.#soket;
    this.#soket = null;
    soket?.destroy();
    this.#bekleyenleriReddet(neden);
  }

  #bekleyenleriReddet(neden: string): void {
    for (const [id, b] of this.#bekleyenler) {
      clearTimeout(b.zamanlayici);
      this.#bekleyenler.delete(id);
      b.reddet(new VekilHatasi(neden, 'Host bağlantısı koptu'));
    }
    this.#coklayici.baglantiKoptu();
    this.#sonModRev = null;
  }

  #satirIsle(satir: string): void {
    const deger = jsonCoz(satir);
    if (!nesneMi(deger)) return;
    if (deger['tur'] === 'olay') {
      const cerceve = OlayCercevesiSemasi.safeParse(deger);
      if (cerceve.success) {
        if (this.#modRevIsle(cerceve.data.modRev)) this.#modGecisiBildir();
        this.#coklayici.dagit(cerceve.data.abonelikId, cerceve.data.olay, cerceve.data.modRev);
      }
      return;
    }
    if (typeof deger['tur'] === 'string') {
      for (const fn of this.#mainDinleyicileri) guvenli(() => fn(deger));
      return;
    }
    const yanit = YanitSemasi.safeParse(deger);
    if (!yanit.success || yanit.data.id === null) return;
    let modGecisi = this.#modRevIsle(yanit.data.modRev);
    const b = this.#bekleyenler.get(yanit.data.id);
    if (b === undefined) {
      if (modGecisi) this.#modGecisiBildir();
      return;
    }
    this.#bekleyenler.delete(yanit.data.id);
    clearTimeout(b.zamanlayici);
    if (yanit.data.ok) {
      if (
        nesneMi(yanit.data.result) &&
        b.method === 'ofis.durum' &&
        yanit.data.result['kayitModu'] === true
      ) {
        modGecisi = true;
      }
      if (modGecisi) this.#modGecisiBildir();
      const sonuc: VekilYaniti = { result: yanit.data.result, modRev: yanit.data.modRev };
      if (b.hemen !== undefined) guvenli(() => b.hemen?.(sonuc));
      b.coz(sonuc);
    } else {
      if (modGecisi) this.#modGecisiBildir();
      b.reddet(new VekilHatasi(yanit.data.hata.kod, yanit.data.hata.mesaj, yanit.data.modRev));
    }
  }

  #modRevIsle(modRev: number): boolean {
    this.#coklayici.modRevGoruldu(modRev);
    const artti = this.#sonModRev !== null && modRev > this.#sonModRev;
    if (this.#sonModRev === null || modRev > this.#sonModRev) this.#sonModRev = modRev;
    return artti;
  }

  #modGecisiBildir(): void {
    for (const fn of this.#modGecisiDinleyicileri) guvenli(fn);
  }

  #durumAyarla(d: BaglantiDurumu): void {
    this.#durum = d;
    for (const fn of this.#durumDinleyicileri) guvenli(() => fn(d));
  }

  #zamanlayiciTemizle(): void {
    if (this.#zamanlayici !== null) clearTimeout(this.#zamanlayici);
    this.#zamanlayici = null;
  }
}
