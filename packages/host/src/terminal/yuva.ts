// Terminal yuvaları: aynı sessionId için tek canlı terminal, depo başına tek yazar ve hesap başına tek
// Chrome. Kural SDK kuyruğuyla (orkestrasyon/kuyruk.ts) aynıdır: terminal her zaman yazar sayılır.
// SDK → terminal: aktif koşular DB + sabit profilden, ayrıca motorun bellekteki yuvaları (seçilmiş ama DB'de
// hâlâ `kuyrukta` olanlar dahil) `al` anında senkron okunur. Terminal → SDK: `terminalKuyrukOgeleri` motorun
// `aktif` listesine `onayBekliyor` öğe olarak eklenir (sağlayıcı yuvası tutmaz, depo/Chrome kilidini tutar).
// Onaylı eylemler: eylemin tuttuğu depoda terminal açılmaz; terminalin tuttuğu depoda eylem yürümez (depoTutucuBagla).
import { realpathSync } from 'node:fs';
import { TERMINAL_HATA_KODLARI as K } from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { depoTutucuBagla, eylemDepoyuTutuyor } from '../kalkan/oneri.js';
import { TERMINAL_KANCA_ONEKI } from '../ipc/kancaYetki.js';
import type { KuyrukOgesi } from '../orkestrasyon/kuyruk.js';
import { profilOku, tarayiciliProfil } from '../orkestrasyon/profil.js';

export interface TerminalYuvasi {
  termId: string;
  sessionId: string;
  /** Gerçek yol (depo anahtarı). */
  cwd: string;
  hesapId: string;
  tarayici: boolean;
}

/** SDK'nın yuva tutan koşusu. */
export interface SdkYuvasi { runId: string; hesapId: string; cwd: string; yazar: boolean; tarayici: boolean }

const YUVA_TUTAN = ['basliyor', 'calisiyor', 'onay_bekliyor'] as const;

export function depoAnahtari(cwd: string): string {
  try {
    return realpathSync(cwd);
  } catch {
    return cwd;
  }
}

/** SDK'nın şu an yuva tutan koşuları; profil okunamazsa temkinli (yazar, Claude'da tarayıcılı). */
export async function sdkYuvalari(db: Db, kosularDizini: string): Promise<SdkYuvasi[]> {
  const satirlar = db.all<{ id: string; provider: string; account_id: string; cwd: string }>(
    `SELECT id, provider, account_id, cwd FROM run WHERE status IN (${YUVA_TUTAN.map(() => '?').join(', ')})`,
    ...YUVA_TUTAN,
  );
  return Promise.all(satirlar.map(async (k) => {
    const profil = await profilOku(kosularDizini, k.id);
    return {
      runId: k.id, hesapId: k.account_id, cwd: depoAnahtari(k.cwd),
      yazar: profil === null || profil.erisim === 'tam',
      tarayici: profil === null ? k.provider === 'claude' : tarayiciliProfil(profil),
    };
  }));
}

/** Motorun bellekteki yuva tutan öğeleri (senkron). */
export type MotorYuvalari = () => readonly KuyrukOgesi[];

export class TerminalYuvalari {
  readonly #yuvalar = new Map<string, TerminalYuvasi>();
  #motor: MotorYuvalari = () => [];

  constructor(private readonly db?: Db) {}

  /** Motor kendi `#yuvalar`ını bağlar; `al` her çağrıda güncel listeyi okur. */
  motorBagla(fn: MotorYuvalari): void {
    this.#motor = fn;
  }

  /** DB anlık görüntüsü + motor belleği (aynı runId bir kez). */
  #sdk(sdk: readonly SdkYuvasi[]): SdkYuvasi[] {
    const gorulen = new Set(sdk.map((s) => s.runId));
    const bellek = this.#motor().filter((o) => !gorulen.has(o.runId)).map((o) => ({
      runId: o.runId, hesapId: o.hesapId, cwd: o.cwd, yazar: o.yazar, tarayici: o.tarayici === true,
    }));
    return [...sdk, ...bellek];
  }

  /** Bu gerçek yolda canlı terminal var mı (onaylı eylem kapısı). */
  depoTutuyor(cwd: string): boolean {
    return [...this.#yuvalar.values()].some((y) => y.cwd === cwd);
  }

  /** Bu gerçek yolu tutan terminalin kimliği (iş girişi canlı terminali yeniden kullanır). */
  cwdTutan(cwd: string): string | undefined {
    return [...this.#yuvalar.values()].find((y) => y.cwd === cwd)?.termId;
  }

  get sayi(): number {
    return this.#yuvalar.size;
  }

  canliSessionMi(sessionId: string): boolean {
    return [...this.#yuvalar.values()].some((y) => y.sessionId === sessionId);
  }

  /** Hesabın Chrome yuvası boş mu (SDK, motor belleği ve diğer terminaller). */
  tarayiciBos(hesapId: string, sdk: readonly SdkYuvasi[]): boolean {
    return ![...this.#yuvalar.values(), ...this.#sdk(sdk)].some((y) => y.tarayici && y.hesapId === hesapId);
  }

  /**
   * Yuvayı senkron alır (çift tıklamada ikinci çağrı reddedilir); bırakma işlevi döner. SDK listesi await
   * öncesinden kalmış olabilir: motorun bellekteki seçimi ve onaylı eylem depoları burada, aynı tick'te sorulur.
   */
  al(y: TerminalYuvasi, sdk: readonly SdkYuvasi[]): () => void {
    if (this.#yuvalar.has(y.termId) || this.canliSessionMi(y.sessionId)) {
      throw new IpcHatasi(K.oturumMesgul, 'Bu oturum zaten açık');
    }
    if (this.db !== undefined && eylemDepoyuTutuyor(this.db, y.cwd)) {
      throw new IpcHatasi(K.oturumMesgul, 'Bu klasörde onaylı eylem sürüyor');
    }
    const yazan = [...this.#yuvalar.values()].find((d) => d.cwd === y.cwd) ?? this.#sdk(sdk).find((s) => s.yazar && s.cwd === y.cwd);
    if (yazan !== undefined) throw new IpcHatasi(K.oturumMesgul, 'Bu klasörde başka bir terminal ya da Ofis koşusu yazıyor');
    if (y.tarayici && !this.tarayiciBos(y.hesapId, sdk)) {
      throw new IpcHatasi(K.oturumMesgul, 'Bu hesabın Chrome yuvası dolu');
    }
    const kayit = { ...y };
    this.#yuvalar.set(y.termId, kayit);
    return () => {
      if (this.#yuvalar.get(y.termId) === kayit) this.#yuvalar.delete(y.termId);
    };
  }

  /** Oturum içi /clear ya da /resume sonrası yeni session_id. */
  oturumDegisti(termId: string, sessionId: string): void {
    const y = this.#yuvalar.get(termId);
    if (y !== undefined) y.sessionId = sessionId;
  }

  /** SDK kuyruğuna verilecek öğeler: sağlayıcı yuvası tutmaz, depo ve Chrome kilidini tutar. */
  kuyrukOgeleri(): KuyrukOgesi[] {
    return [...this.#yuvalar.values()].map((y) => ({
      runId: TERMINAL_KANCA_ONEKI + y.termId, calisanId: TERMINAL_KANCA_ONEKI + y.termId, saglayici: 'claude',
      hesapId: y.hesapId, cwd: y.cwd, yazar: true, tarayici: y.tarayici, onayBekliyor: true,
    }));
  }
}

// Veritabanı başına tek kayıt (kalkan/oneri.ts EYLEM_DEPOLARI deseni): motor yalnız db ile sorar.
const YUVALAR = new WeakMap<Db, TerminalYuvalari>();

export function terminalYuvalari(db: Db): TerminalYuvalari {
  let y = YUVALAR.get(db);
  if (y === undefined) {
    const yeni = new TerminalYuvalari(db);
    depoTutucuBagla(db, (cwd) => yeni.depoTutuyor(cwd));
    YUVALAR.set(db, yeni);
    y = yeni;
  }
  return y;
}

/** Motorun `pompala` aktif listesine eklenecek terminal öğeleri (kuyrukKarari kuralı değişmez). */
export function terminalKuyrukOgeleri(db: Db): KuyrukOgesi[] {
  return YUVALAR.get(db)?.kuyrukOgeleri() ?? [];
}
