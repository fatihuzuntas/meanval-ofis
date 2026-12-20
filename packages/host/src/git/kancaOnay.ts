// `kanca.onayIste` host tarafı (plan §7.4 madde 2): kanca bağlantısı koşu token'ıyla gelir, istek
// kart olur ve karar verilene dek bekler. Claude kartı 60 sn içinde onaylandıysa çift soruyu kalkan
// servisi (`kalkan/servis.ts`, `#gitIzinleri`) önler; bu kapı yalnız bekleyen kartları yönetir.
import { randomUUID } from 'node:crypto';
import { KancaOnayIstegiSemasi, type KancaOnayIstegi } from '@ofis/contracts';
import { IpcHatasi, type IstekBaglami, type MetotSecenekleri } from '../ipc/tipler.js';

/** Claude onayının ilk kanca isteğine yettiği pencere (kalkan servisi kullanır). */
export const OTOMATIK_ONAY_PENCERESI_MS = 60_000;

export interface KancaOnayKarti {
  onayId: string;
  runId: string;
  istek: KancaOnayIstegi;
  ts: number;
}

export type KancaKapanisNedeni = 'baglanti_koptu' | 'kosu_bitti' | 'host_kapandi';

export interface KancaOnaySecenekleri {
  /** Kart açıldı (onay tablosu / bildirim / Telegram hatırlatması buradan beslenir). */
  kartAc(kart: KancaOnayKarti): void;
  /** Karar gelmeden kapandı; `baglanti_koptu`da çağıran kartı host push önerisine çevirebilir. */
  kartKapandi?(kart: KancaOnayKarti, neden: KancaKapanisNedeni): void;
  saat?: () => number;
}

interface Bekleyen {
  kart: KancaOnayKarti;
  coz: (izin: boolean) => void;
}

export class KancaOnayKapisi {
  readonly #bekleyenler = new Map<string, Bekleyen>();
  readonly #sec: KancaOnaySecenekleri;
  readonly #saat: () => number;
  #kapali = false;

  constructor(sec: KancaOnaySecenekleri) {
    this.#sec = sec;
    this.#saat = sec.saat ?? Date.now;
  }

  /** IPC işleyicisi: geçersiz parametre → `gecersiz_istek`; koşu uyuşmazlığı → ret. */
  isle(params: unknown, baglam: Pick<IstekBaglami, 'runId' | 'kapaninca'>): Promise<{ izin: boolean }> {
    const cozum = KancaOnayIstegiSemasi.safeParse(params);
    if (!cozum.success) throw new IpcHatasi('gecersiz_istek', 'Kanca onay isteği geçersiz');
    const istek = cozum.data;
    if (this.#kapali || baglam.runId === null || istek.runId !== baglam.runId) return Promise.resolve({ izin: false });
    const runId = baglam.runId;
    const kart: KancaOnayKarti = { onayId: randomUUID(), runId, istek, ts: this.#saat() };
    return new Promise((coz) => {
      this.#bekleyenler.set(kart.onayId, { kart, coz: (izin) => coz({ izin }) });
      baglam.kapaninca(() => this.#kapat(kart.onayId, 'baglanti_koptu'));
      try {
        this.#sec.kartAc(kart);
      } catch {
        // Kart açılamadıysa bekleyen istek kapalı başarısızlıkla reddedilir.
        this.#bekleyenler.delete(kart.onayId);
        coz({ izin: false });
      }
    });
  }

  /** Kart kararı (İzin ver / Reddet). Bekleyen yoksa false. */
  karar(onayId: string, izin: boolean): boolean {
    const b = this.#bekleyenler.get(onayId);
    if (b === undefined) return false;
    this.#bekleyenler.delete(onayId);
    b.coz(izin);
    return true;
  }

  /** Koşu bitti: o koşunun bekleyen kartları reddedilir. */
  kosuBitti(runId: string): void {
    for (const b of [...this.#bekleyenler.values()]) if (b.kart.runId === runId) this.#kapat(b.kart.onayId, 'kosu_bitti');
  }

  /** Host kapanıyor: tüm bekleyenler reddedilir (`expired`). */
  kapat(): void {
    this.#kapali = true;
    for (const id of [...this.#bekleyenler.keys()]) this.#kapat(id, 'host_kapandi');
  }

  get bekleyenler(): readonly KancaOnayKarti[] {
    return [...this.#bekleyenler.values()].map((b) => b.kart);
  }

  #kapat(onayId: string, neden: KancaKapanisNedeni): void {
    const b = this.#bekleyenler.get(onayId);
    if (b === undefined) return;
    this.#bekleyenler.delete(onayId);
    b.coz(false);
    try {
      this.#sec.kartKapandi?.(b.kart, neden);
    } catch {
      // bildirim hatası kararı değiştirmez
    }
  }
}

export interface KancaMetotKaydi {
  metotKaydet(ad: 'kanca.onayIste', isleyici: (params: unknown, baglam: IstekBaglami) => unknown, sec?: MetotSecenekleri): void;
}

/** `kanca.onayIste`'yi yalnız `kanca` rolüne kaydeder (sonuç şeması contracts'tan). */
export function kancaOnayMetoduKaydet(sunucu: KancaMetotKaydi, kapi: KancaOnayKapisi): void {
  sunucu.metotKaydet('kanca.onayIste', (params, baglam) => kapi.isle(params, baglam), { roller: ['kanca'] });
}
