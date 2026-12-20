// Güncelleme sonrası etkin görev, canlı Claude terminali veya kabuk varsa eski host çalışmaya devam eder.
// Arayüz şerit gösterir ve sayı dakikada bir yenilenir. Sayı sıfıra düşünce otomatik yeniden başlatma denenir.
// Kayıt modunda listeler oturumları ve özel görevleri gizlediği için sayı bilinmez sayılır.
import type { BaglantiDurumu, HostSurumDurumu, HostYenidenBaslatSonucu } from '../ortak/kopru.js';
import { hostSurumuEskiMi } from './hostBaslatici.js';
import { VekilHatasi, type HostVekili } from './hostVekili.js';

/**
 * Host sürecini ayakta tutan görev durumları (kuyruk, limit, onay dahil `suruyor`). `planlaniyor` eski host'lar
 * için; GM router planlaması satır yazmaz ve sayılmaz (mobil iş açılışta kurtarılır).
 */
const ETKIN_GOREV_DURUMLARI = new Set(['planlaniyor', 'suruyor']);

/** `eski` durumda etkin koşu bu aralıkla yeniden sayılır. */
export const YENIDEN_SAYIM_MS = 60_000;

export interface HostSurumSecenekleri {
  vekili: Pick<HostVekili, 'durumDinle' | 'cagir' | 'yenidenBaglan'>;
  /** Bu uygulamanın başlatacağı host girişinin sürümü; okunamazsa null (karşılaştırma yapılmaz). */
  beklenenSurum: () => Promise<string | null>;
  /** Host'u düzenli kapatır ve çıkışını bekler; kapandıysa true. */
  hostuDurdur: () => Promise<boolean>;
  gunluk: (mesaj: string) => void;
  /** Eski host etkin koşu yüzünden yerinde kaldığında bir kez (Mac bildirimi). */
  uyar?: () => void;
  /** Varsayılan YENIDEN_SAYIM_MS (test). */
  yenidenSayimMs?: number;
}

const SURUYOR: HostYenidenBaslatSonucu = { ok: false, kod: 'suruyor', mesaj: 'Host zaten yeniden başlatılıyor' };

function nesneMi(deger: unknown): deger is Record<string, unknown> {
  return typeof deger === 'object' && deger !== null && !Array.isArray(deger);
}

/** `gorev.liste` sonucundan etkin görev sayısı; eski host şeması farklı olabilir, gevşek okunur. */
export function etkinGorevSayisi(sonuc: unknown): number | null {
  if (!nesneMi(sonuc) || !Array.isArray(sonuc['gorevler'])) return null;
  return sonuc['gorevler'].filter((g) => nesneMi(g) && ETKIN_GOREV_DURUMLARI.has(String(g['durum']))).length;
}

export function canliTerminalSayisi(sonuc: unknown): number | null {
  if (!nesneMi(sonuc)) return null;
  const canliSayisi = sonuc['canliSayisi'];
  if (typeof canliSayisi === 'number' && Number.isInteger(canliSayisi) && canliSayisi >= 0) return canliSayisi;
  if (!Array.isArray(sonuc['oturumlar'])) return null;
  let sayi = 0;
  for (const oturum of sonuc['oturumlar']) {
    if (!nesneMi(oturum) || typeof oturum['durum'] !== 'string') return null;
    if (oturum['durum'] === 'canli') sayi++;
  }
  return sayi;
}

export function kabukSayisi(sonuc: unknown): number | null {
  return nesneMi(sonuc) && Array.isArray(sonuc['oturumlar']) ? sonuc['oturumlar'].length : null;
}

export class HostSurumDenetcisi {
  readonly #sec: HostSurumSecenekleri;
  readonly #dinleyiciler = new Set<(d: HostSurumDurumu) => void>();
  /** Otomatik yeniden başlatma denenmiş host sürümleri: yeni host da eski görünürse döngü olmaz. */
  readonly #otomatikDenenen = new Set<string>();
  #durum: HostSurumDurumu = { durum: 'guncel' };
  #nesil = 0;
  #uyarildi = false;
  #birak: (() => void) | null = null;
  /** Tek uçuş: sayım + durdurma sürerken ikinci yeniden başlatma aynı pid'e ikinci SIGTERM göndermez. */
  #ucusta = false;
  #sayim: ReturnType<typeof setTimeout> | null = null;

  constructor(sec: HostSurumSecenekleri) {
    this.#sec = sec;
  }

  get durum(): HostSurumDurumu {
    return this.#durum;
  }

  baslat(): void {
    this.#birak ??= this.#sec.vekili.durumDinle((d) => void this.#baglantiDegisti(d));
  }

  kapat(): void {
    this.#sayimDurdur();
    this.#birak?.();
    this.#birak = null;
    this.#nesil++;
    this.#dinleyiciler.clear();
  }

  /** Dinleyiciyi hemen güncel durumla çağırır; dönen fonksiyon bırakır. */
  dinle(fn: (d: HostSurumDurumu) => void): () => void {
    this.#dinleyiciler.add(fn);
    fn(this.#durum);
    return () => this.#dinleyiciler.delete(fn);
  }

  /** Arayüzden "Şimdi yeniden başlat": `zorla` olmadan etkin koşu (ya da bilinmeyen sayı) varken reddeder. */
  async yenidenBaslat(zorla: boolean): Promise<HostYenidenBaslatSonucu> {
    if (this.#durum.durum === 'yeniden_baslatiliyor' || this.#ucusta) return SURUYOR;
    if (!zorla) {
      this.#ucusta = true;
      let etkinKosu: number | null;
      try {
        etkinKosu = await this.#etkinKosuSay();
      } finally {
        this.#ucusta = false;
      }
      if (etkinKosu !== 0) {
        return { ok: false, kod: 'etkin_kosu', mesaj: 'Host’ta etkin koşu var ya da sayı alınamadı', etkinKosu };
      }
    }
    return this.#yenidenBaslat(zorla ? 'elle (zorla)' : 'elle');
  }

  async #baglantiDegisti(d: BaglantiDurumu): Promise<void> {
    if (d.durum === 'hata') {
      this.#nesil++;
      if (d.kod === 'surum_uyusmazligi') this.#ayarla({ durum: 'eski', etkinKosu: null });
      // Yeni host başlatılamadıysa hatayı bağlantı satırı gösterir; şerit "yeniden başlatılıyor"da kalmaz.
      else if (this.#durum.durum === 'yeniden_baslatiliyor') this.#ayarla({ durum: 'guncel' });
      return;
    }
    if (d.durum !== 'bagli') return;
    const nesil = ++this.#nesil;
    const beklenen = await this.#sec.beklenenSurum();
    if (nesil !== this.#nesil) return;
    if (beklenen === null || !hostSurumuEskiMi(d.hostVersion, beklenen)) {
      this.#ayarla({ durum: 'guncel' });
      return;
    }
    const etkinKosu = await this.#etkinKosuSay();
    if (nesil !== this.#nesil) return;
    this.#sec.gunluk(`eski host sürümü (${d.hostVersion}, beklenen ${beklenen}); etkin koşu ${etkinKosu ?? '?'}`);
    if (etkinKosu === 0 && !this.#otomatikDenenen.has(d.hostVersion)) {
      this.#otomatikDenenen.add(d.hostVersion);
      await this.#yenidenBaslat('otomatik');
      return;
    }
    this.#ayarla({ durum: 'eski', etkinKosu });
    this.#sayimKur(nesil, d.hostVersion);
    if (!this.#uyarildi) {
      this.#uyarildi = true;
      this.#sec.uyar?.();
    }
  }

  /** `eski` durumda koşular bitince şerit güncellenir ve (bu sürümde denenmediyse) otomatik yeniden başlatılır. */
  #sayimKur(nesil: number, hostVersion: string): void {
    this.#sayimDurdur();
    this.#sayim = setTimeout(() => {
      this.#sayim = null;
      void (async () => {
        if (nesil !== this.#nesil || this.#durum.durum !== 'eski') return;
        if (this.#ucusta) {
          this.#sayimKur(nesil, hostVersion);
          return;
        }
        const etkinKosu = await this.#etkinKosuSay();
        if (nesil !== this.#nesil || this.#durum.durum !== 'eski') return;
        if (etkinKosu === 0 && !this.#otomatikDenenen.has(hostVersion)) {
          this.#otomatikDenenen.add(hostVersion);
          await this.#yenidenBaslat('otomatik (koşular bitti)');
          return;
        }
        if (etkinKosu !== this.#durum.etkinKosu) this.#ayarla({ durum: 'eski', etkinKosu });
        this.#sayimKur(nesil, hostVersion);
      })();
    }, this.#sec.yenidenSayimMs ?? YENIDEN_SAYIM_MS);
    this.#sayim.unref?.();
  }

  #sayimDurdur(): void {
    if (this.#sayim !== null) clearTimeout(this.#sayim);
    this.#sayim = null;
  }

  async #etkinKosuSay(): Promise<number | null> {
    try {
      const durum = (await this.#sec.vekili.cagir('ofis.durum', {})).result;
      if (nesneMi(durum) && durum['kayitModu'] === true) return null;
      const gorev = etkinGorevSayisi((await this.#sec.vekili.cagir('gorev.liste', {})).result);
      if (gorev === null) return null;
      const terminal = canliTerminalSayisi((await this.#sec.vekili.cagir('terminal.liste', {})).result);
      if (terminal === null) return null;
      let kabuk: number | null;
      try {
        kabuk = kabukSayisi((await this.#sec.vekili.cagir('terminal.kabukListe', {})).result);
      } catch (hata) {
        if (!(hata instanceof VekilHatasi) || hata.kod !== 'bilinmeyen_metod') return null;
        kabuk = 0;
      }
      return kabuk === null ? null : gorev + terminal + kabuk;
    } catch {
      return null;
    }
  }

  async #yenidenBaslat(neden: string): Promise<HostYenidenBaslatSonucu> {
    if (this.#ucusta) return SURUYOR;
    this.#ucusta = true;
    try {
      return await this.#durdurVeBaglan(neden);
    } finally {
      this.#ucusta = false;
    }
  }

  async #durdurVeBaglan(neden: string): Promise<HostYenidenBaslatSonucu> {
    const onceki = this.#durum;
    this.#nesil++;
    this.#sayimDurdur();
    this.#ayarla({ durum: 'yeniden_baslatiliyor' });
    this.#sec.gunluk(`host yeniden başlatılıyor (${neden})`);
    const kapandi = await this.#sec.hostuDurdur().catch(() => false);
    if (!kapandi) {
      this.#sec.gunluk('host kapanmadı; yeniden başlatma bırakıldı');
      this.#ayarla(onceki.durum === 'eski' ? onceki : { durum: 'eski', etkinKosu: null });
      return { ok: false, kod: 'durdurulamadi', mesaj: 'Host kapanışı sürüyor; birkaç dakika bekleyip yeniden deneyin' };
    }
    // Soket kapandı; vekil geri çekilmeyi atlayıp yeni host'u başlatır. Yeni bağlantı sürümü yeniden denetler.
    this.#sec.vekili.yenidenBaglan();
    return { ok: true };
  }

  #ayarla(d: HostSurumDurumu): void {
    this.#durum = d;
    for (const fn of this.#dinleyiciler) {
      try {
        fn(d);
      } catch {
        // dinleyici hatası denetçiyi bozmaz
      }
    }
  }
}
