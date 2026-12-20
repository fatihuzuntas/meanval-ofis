// Rutin servisi (plan §11.4): 60 sn'lik tikte etkin rutinleri tarar; kaçan tetikler TEK telafi kaydına
// birleşir (varsayılan `sor`); rutinler kapalı gelir (`etkin: true` yoksa hiçbir şey olmaz → spawn 0).
// Projeli rol çalışanına projesiz bağlı rutin (eski onaylı yapılandırma) devre dışı sayılır ve bir kez uyarılır.
import {
  RUTIN_HATA_KODLARI as K, type Olay, type OfisYaml, type RutinKararParams, type RutinKarti,
  type RutinListeSonucu, type RutinSonucu, type RutinTetikYuku,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { IpcHatasi } from '../ipc/tipler.js';
import { projeDurumu } from '../yasam/kurallar.js';
import { RutinDepo } from './depo.js';
import { kacanTetikler, rutinSonraki } from './takvim.js';
import { RUTIN_GUNLUK_TAVANI, rutinTavaniAsildi } from './tavan.js';

export interface RutinBaslatma {
  rutinId: string;
  calisanId: string;
  zaman: number;
  projeId?: string;
  istem?: string;
  kabulOlcutu?: string;
}
export type RutinBaslatici = (g: RutinBaslatma) => Promise<{ gorevId: string }>;

type Rutin = NonNullable<OfisYaml['rutinler']>[number];

/** Arşivdeki projenin rutini: atlama nedeni / hata kodu. */
export const PROJE_ARSIVDE = 'proje_arsivde';
/** Beklemedeki (ya da durumu yazılmamış) projenin rutini: atlama nedeni / hata kodu. */
export const PROJE_BEKLEMEDE = 'proje_beklemede';

/**
 * Rutin projeli rol çalışanına mı bağlı: o çalışan görevde proje seçimi ister, rutin projesiz açıldığından
 * her tetikte atlanırdı (plan §10.2). Proje sorumlusu ve projesiz rol çalışanı uyumludur.
 */
export function rutinProjeSecimiIster(veri: OfisYaml | null, calisanId: string): boolean {
  const proje = veri?.projeler !== undefined && Object.hasOwn(veri.projeler, calisanId) ? veri.projeler[calisanId] : undefined;
  if (proje?.sorumlu !== undefined) return false;
  const projeler = veri?.calisanlar?.find((c) => c.id === calisanId)?.projeler;
  return projeler === 'tum-aktif' || (Array.isArray(projeler) && projeler.length > 0);
}

/** Rutin servisin çalıştıracağı mı: `etkin: true` ve projesi verilmiş ya da proje seçimi istemiyor (boşta hesabı da bunu sayar). */
export function rutinCalisirMi(veri: OfisYaml | null, r: Rutin): boolean {
  return r.etkin === true && (r.proje !== undefined || !rutinProjeSecimiIster(veri, r.calisan));
}

/**
 * Hedef proje (`proje` alanı ya da sorumlusu olunan proje) pasifse engel kodu; aktif ya da projesizse null.
 * Durumu yazılmamış proje beklemede sayılır.
 */
export function rutinProjeEngeli(veri: OfisYaml | null, r: Rutin): string | null {
  const projeler = veri?.projeler;
  if (projeler === undefined) return null;
  const hedef = r.proje ?? r.calisan;
  const proje = Object.hasOwn(projeler, hedef) ? projeler[hedef] : undefined;
  if (proje === undefined || (r.proje === undefined && proje.sorumlu === undefined)) return null;
  const durum = projeDurumu(proje);
  return durum === 'arsiv' ? PROJE_ARSIVDE : durum === 'beklemede' ? PROJE_BEKLEMEDE : null;
}

/** Görev başlatma girdisi: projeli rutin proje, istem ve kabul ölçütünü taşır. */
function baslatma(r: Rutin, zaman: number): RutinBaslatma {
  return {
    rutinId: r.id, calisanId: r.calisan, zaman,
    ...(r.proje === undefined ? {} : { projeId: r.proje }), ...(r.istem === undefined ? {} : { istem: r.istem }),
    ...(r.kabulOlcutu === undefined ? {} : { kabulOlcutu: r.kabulOlcutu }),
  };
}

/** Bu süreden geç kalan tek tetik de telafi sayılır (tik 60 sn; iki tik payı). */
export const TOLERANS_MS = 120_000;

export interface RutinSecenekleri {
  db: Db;
  etkin: () => OfisYaml | null;
  olayYaz: (o: Olay) => void;
  baslat: RutinBaslatici;
  saat?: () => number;
  log?: (satir: string) => void;
  gunlukTavan?: number;
}

export class RutinServisi {
  readonly #o: RutinSecenekleri;
  readonly #depo: RutinDepo;
  readonly #saat: () => number;
  /** Kapalıyken görülen son an: açılınca kapalı dönemin tetikleri telafi sayılmaz. */
  readonly #kapaliGorulen = new Map<string, number>();
  readonly #isleniyor = new Set<string>();
  /** Uyumsuz olduğu için devre dışı sayılan ve uyarısı yazılmış rutinler. */
  readonly #uyarilan = new Set<string>();

  constructor(o: RutinSecenekleri) {
    this.#o = o;
    this.#depo = new RutinDepo(o.db);
    this.#saat = o.saat ?? Date.now;
  }

  #rutinler(): readonly Rutin[] {
    return this.#o.etkin()?.rutinler ?? [];
  }

  #olay(r: Rutin, zaman: number, durum: RutinTetikYuku['durum'], neden?: string, gorevId?: string): void {
    const yuk: RutinTetikYuku = {
      rutinId: r.id, calisanId: r.calisan, zaman, durum,
      ...(neden === undefined ? {} : { neden }), ...(gorevId === undefined ? {} : { gorevId }),
    };
    try {
      this.#o.olayYaz({ type: 'rutin.tetik', ts: this.#saat(), ...yuk });
    } catch {
      this.#o.log?.('rutin olayı yazılamadı');
    }
  }

  /** Kapı ya da tavan engeli için kısa neden kodu; metin sızdırmaz. */
  static #neden(e: unknown): string {
    if (e instanceof IpcHatasi) return e.kod.slice(0, 64);
    return 'hata';
  }

  /** `etkin: true` ve uyumlu mu; projeli rol çalışanına bağlıysa devre dışıdır (uyarı rutin başına bir kez). */
  #etkin(r: Rutin): boolean {
    if (r.etkin !== true) return false;
    if (rutinCalisirMi(this.#o.etkin(), r)) return true;
    if (!this.#uyarilan.has(r.id)) {
      this.#uyarilan.add(r.id);
      this.#o.log?.(`rutin "${r.id}" devre dışı: projeli rol çalışanına bağlı; rutine proje verin ya da proje sorumlusunu seçin`);
    }
    return false;
  }

  /** Tek rutin tetiği: sahiplen → proje durumu → tavan → başlat. Sonuç satırı her zaman kapanır. */
  async #tetikle(r: Rutin, zaman: number): Promise<void> {
    if (!this.#depo.sahiplen(r.id, zaman, 'bekliyor')) return;
    const engel = rutinProjeEngeli(this.#o.etkin(), r);
    if (engel !== null) {
      this.#depo.atlandiIsaretle(r.id, zaman);
      this.#olay(r, zaman, 'atlandi', engel);
      return;
    }
    if (rutinTavaniAsildi(this.#depo, r.id, this.#saat(), this.#o.gunlukTavan ?? RUTIN_GUNLUK_TAVANI)) {
      this.#depo.atlandiIsaretle(r.id, zaman);
      this.#olay(r, zaman, 'atlandi', K.rutinTavan);
      return;
    }
    try {
      const { gorevId } = await this.#o.baslat(baslatma(r, zaman));
      this.#depo.calistiIsaretle(r.id, zaman, gorevId);
      this.#olay(r, zaman, 'calisti', undefined, gorevId);
    } catch (e) {
      this.#depo.atlandiIsaretle(r.id, zaman);
      this.#olay(r, zaman, 'atlandi', RutinServisi.#neden(e));
    }
  }

  async #rutinTik(r: Rutin, simdi: number): Promise<void> {
    if (!this.#etkin(r)) {
      this.#kapaliGorulen.set(r.id, simdi);
      return;
    }
    // Hiç tetiklenmemiş rutinin taban çizgisi kalıcı ilk görülme anıdır (D7 servis.ts:97).
    const taban = Math.max(this.#depo.sonZaman(r.id) ?? this.#depo.ilkGorulme(r.id, simdi), this.#kapaliGorulen.get(r.id) ?? 0);
    const tetikler = kacanTetikler(r, taban, simdi);
    const son = tetikler[tetikler.length - 1];
    if (son === undefined) return;
    if (tetikler.length === 1 && simdi - son <= TOLERANS_MS) return this.#tetikle(r, son);
    // Kaçan tetikler: yalnız SON slot kayda geçer, eskileri onunla birleşir (tek telafi).
    // Projesi pasif rutinde kart açılmaz; slot #tetikle ile engel koduyla kapanır.
    const politika = r.telafi ?? 'sor';
    if (politika === 'calistir' || rutinProjeEngeli(this.#o.etkin(), r) !== null) return this.#tetikle(r, son);
    const sonuc = politika === 'atla' ? 'atlandi' : 'bekliyor';
    if (!this.#depo.sahiplen(r.id, son, sonuc)) return;
    this.#olay(r, son, sonuc, 'telafi');
  }

  /** Zamanlayıcı tiki. Rutin başına hata diğerlerini durdurmaz. */
  async tik(durum: { simdi: number }): Promise<void> {
    for (const r of this.#rutinler()) {
      try {
        await this.#rutinTik(r, durum.simdi);
      } catch {
        this.#o.log?.('rutin tiki hata verdi');
      }
    }
  }

  #bul(rutinId: string): Rutin {
    const r = this.#rutinler().find((x) => x.id === rutinId);
    if (r === undefined) throw new IpcHatasi(K.rutinYok, 'Rutin bulunamadı');
    return r;
  }

  #bekleyen(rutinId: string, zaman: number): void {
    if (this.#depo.satir(rutinId, zaman)?.outcome !== 'bekliyor') throw new IpcHatasi(K.telafiYok, 'Karar bekleyen telafi kaydı yok');
  }

  /** Telafi kartı: "şimdi çalıştır". Kapı/tavan engelinde kart bekler, hata fırlar. */
  async calistir(p: RutinKararParams): Promise<RutinSonucu> {
    const r = this.#bul(p.rutinId);
    if (!this.#etkin(r)) throw new IpcHatasi(K.rutinKapali, 'Rutin kapalı');
    this.#bekleyen(p.rutinId, p.zaman);
    const anahtar = `${p.rutinId}@${p.zaman}`;
    if (this.#isleniyor.has(anahtar)) throw new IpcHatasi(K.telafiYok, 'Karar bekleyen telafi kaydı yok');
    this.#isleniyor.add(anahtar);
    try {
      const engel = rutinProjeEngeli(this.#o.etkin(), r);
      if (engel !== null) {
        throw new IpcHatasi(engel, engel === PROJE_ARSIVDE ? 'Rutinin projesi arşivde' : 'Rutinin projesi beklemede');
      }
      if (rutinTavaniAsildi(this.#depo, r.id, this.#saat(), this.#o.gunlukTavan ?? RUTIN_GUNLUK_TAVANI)) {
        throw new IpcHatasi(K.rutinTavan, 'Rutinin günlük tetik tavanı doldu');
      }
      const { gorevId } = await this.#o.baslat(baslatma(r, p.zaman));
      this.#depo.calistiIsaretle(r.id, p.zaman, gorevId);
      this.#olay(r, p.zaman, 'calisti', 'kullanici', gorevId);
      return { rutinId: r.id, zaman: p.zaman, durum: 'calisti', gorevId };
    } finally {
      this.#isleniyor.delete(anahtar);
    }
  }

  /** Telafi kartı: "atla". Spawn yok. */
  atla(p: RutinKararParams): RutinSonucu {
    const r = this.#bul(p.rutinId);
    this.#bekleyen(p.rutinId, p.zaman);
    this.#depo.atlandiIsaretle(r.id, p.zaman);
    this.#olay(r, p.zaman, 'atlandi', 'kullanici');
    return { rutinId: r.id, zaman: p.zaman, durum: 'atlandi' };
  }

  liste(): RutinListeSonucu {
    const simdi = this.#saat();
    const sonIsler = this.#depo.sonIsler();
    const rutinler: RutinKarti[] = this.#rutinler().map((r) => {
      const etkin = this.#etkin(r);
      const gunu = r.her === 'hafta' ? (r.gunu ?? 1) % 7 : r.her === 'ay' ? Math.max(1, r.gunu ?? 1) : undefined;
      const kapaliNedeni = etkin ? undefined : r.etkin === true && r.proje === undefined ? 'proje_secimi' as const : 'ayarda_kapali' as const;
      const sonIs = sonIsler.get(r.id);
      return {
        rutinId: r.id, calisanId: r.calisan, ...(r.proje === undefined ? {} : { projeId: r.proje }),
        her: r.her, saat: r.saat, ...(gunu === undefined ? {} : { gunu }),
        ...(r.aralikGun === undefined ? {} : { aralikGun: r.aralikGun }),
        ...(r.kabulOlcutu === undefined ? {} : { kabulOlcutu: r.kabulOlcutu }),
        etkin, ...(kapaliNedeni === undefined ? {} : { kapaliNedeni }), telafi: r.telafi ?? 'sor',
        sonraki: etkin ? rutinSonraki(r, simdi) : null, bekleyenZaman: this.#depo.bekleyenZaman(r.id),
        ...(sonIs === undefined ? {} : { sonIs }),
      };
    });
    return { rutinler };
  }
}

/** Kurulum: servis + tik işleyicisi (`zamanlayiciBaslat` ya da mevcut tik döngüsüne bağlanır). */
export function rutinServisiKur(o: RutinSecenekleri): RutinServisi {
  return new RutinServisi(o);
}
