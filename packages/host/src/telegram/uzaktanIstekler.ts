// Masaüstü onayı bekleyen uzaktan çalıştırma istekleri (M13 `/çalıştır`, plan §21.4). Bellek içi ve
// süreli (varsayılan 10 dk); host yeniden başlarsa istekler düşer (kapalıyken gelen komut zaten yürümez).
// Onay: sabit plan yeniden doğrulanır, `CalistirServisi.baslat` ile aynı kuyruktan masaüstü onaylı yürür.
import { randomUUID } from 'node:crypto';
import type {
  Olay, UzaktanIstek, UzaktanIstekKararParams, UzaktanIstekKararSonucu, UzaktanIstekNedeni,
} from '@ofis/contracts';
import type { CalistirServisi } from '../calistir/servis.js';
import {
  guvenlikNedeni, ilgiliBetikler, planlarAyni, type BaslatmaPlani, type BetikGovdesi, type Betikler,
} from '../calistir/uzaktanGuvenlik.js';
import { CalistirHatasi } from '../calistir/yonetici.js';
import { IpcHatasi } from '../ipc/tipler.js';

export const UZAKTAN_ISTEK_SURESI_MS = 10 * 60_000;
const EN_COK = 20;

export interface UzaktanIstekKaydi {
  istekId: string;
  projeId: string;
  profilId: string;
  neden: UzaktanIstekNedeni;
  ts: number;
  sonGecerlilik: number;
  /** Onaylanınca birebir yürüyecek sabit plan; yoksa istek yalnız reddedilir. */
  plan: BaslatmaPlani | null;
  /** Uzaktan yetki (ofis.yaml `telegram.uzaktanCalistir` eşlemesi) hâlâ açık mı. */
  yetkiVar: () => boolean;
  /** Kart ayrıntısı (Fable F4): beyaz liste nedeni ve planın çağırdığı betik gövdeleri. */
  guvenlikNedeni: string | null;
  betikGovdeleri: BetikGovdesi[];
  /** Betikler kartta tam gösterilemedi (Fable2 bulgu 4): istek yalnız reddedilir. */
  betikEksik: boolean;
}

export type UzaktanIstekGirdisi = Pick<UzaktanIstekKaydi, 'projeId' | 'profilId' | 'neden' | 'plan' | 'yetkiVar'> & {
  /** Plan dizinindeki package.json betikleri (yoksa null); verilmezse ayrıntı hesaplanmaz. */
  betikler?: Betikler | null;
};

type KapanisDurumu = 'onaylandi' | 'reddedildi' | 'suresi_doldu' | 'plan_degisti' | 'uzaktan_kapali' | 'zaten_calisiyor' | 'hata';

export interface UzaktanIstekDeposuSecenekleri {
  saat?: () => number;
  sureMs?: number;
  olayYaz?: (olay: Olay) => void;
}

export class UzaktanIstekDeposu {
  readonly #saat: () => number;
  readonly #sureMs: number;
  readonly #olayYaz: ((olay: Olay) => void) | undefined;
  readonly #istekler = new Map<string, UzaktanIstekKaydi>();

  constructor(s: UzaktanIstekDeposuSecenekleri = {}) {
    this.#saat = s.saat ?? Date.now;
    this.#sureMs = Math.max(1, s.sureMs ?? UZAKTAN_ISTEK_SURESI_MS);
    this.#olayYaz = s.olayYaz;
  }

  /** Aynı proje/profil için açık istek varsa yenisi yerini alır; en çok 20 istek tutulur. */
  ekle(g: UzaktanIstekGirdisi): UzaktanIstekKaydi {
    // Prototip adı (`constructor`) gibi metin olmayan kimlik listeyi şemadan düşürür (Fable F7).
    if (typeof g.projeId !== 'string' || typeof g.profilId !== 'string') throw new TypeError('Uzaktan istek kimliği metin olmalı');
    for (const k of this.#istekler.values()) {
      if (k.projeId === g.projeId && k.profilId === g.profilId) this.#istekler.delete(k.istekId);
    }
    const ts = this.#saat();
    const { betikler, ...girdi } = g;
    const komut = g.plan !== null && betikler !== undefined ? g.plan.komut : null;
    const ilgili = komut === null ? { betikler: [], eksik: false } : ilgiliBetikler(komut, betikler ?? null);
    const kayit: UzaktanIstekKaydi = {
      ...girdi, istekId: randomUUID(), ts, sonGecerlilik: ts + this.#sureMs,
      guvenlikNedeni: komut === null ? null : guvenlikNedeni(komut, betikler ?? null),
      betikGovdeleri: ilgili.betikler, betikEksik: ilgili.eksik,
    };
    this.#istekler.set(kayit.istekId, kayit);
    for (const eski of this.#istekler.keys()) {
      if (this.#istekler.size <= EN_COK) break;
      this.#istekler.delete(eski);
    }
    return kayit;
  }

  liste(): UzaktanIstek[] {
    this.#temizle();
    return [...this.#istekler.values()].sort((a, b) => a.ts - b.ts).map((k) => ({
      istekId: k.istekId, projeId: k.projeId, profilId: k.profilId, neden: k.neden, ts: k.ts, sonGecerlilik: k.sonGecerlilik,
      guvenlikNedeni: k.guvenlikNedeni,
      plan: k.plan === null ? null : { cwd: k.plan.cwd, komut: k.plan.komut, betikler: k.betikGovdeleri, eksik: k.betikEksik },
      onaylanabilir: k.plan !== null && !k.betikEksik,
    }));
  }

  /** İsteği eşzamanlı olarak depodan alır (tek kullanımlık); yoksa ya da süresi dolduysa null. */
  devral(istekId: string): UzaktanIstekKaydi | null {
    this.#temizle();
    const k = this.#istekler.get(istekId);
    if (k === undefined) return null;
    this.#istekler.delete(istekId);
    return k;
  }

  /**
   * Giderilebilir engelde (kurulum/yerel değil) istek açık kalır. Onay beklerken aynı proje/profil için
   * yeni kart açıldıysa eskisi geri konmaz: tek istek kuralı (`ekle`) korunur (Fable F9).
   */
  geriKoy(k: UzaktanIstekKaydi): void {
    if (k.sonGecerlilik <= this.#saat()) return;
    for (const d of this.#istekler.values()) {
      if (d.istekId !== k.istekId && d.projeId === k.projeId && d.profilId === k.profilId) return;
    }
    this.#istekler.set(k.istekId, k);
  }

  kapat(k: UzaktanIstekKaydi, durum: KapanisDurumu, procId?: string): void {
    this.#istekler.delete(k.istekId);
    try {
      this.#olayYaz?.({
        type: 'telegram.komut', ts: this.#saat(), komut: 'calistir', istekId: k.istekId, projeId: k.projeId, profilId: k.profilId,
        durum, ...(procId === undefined ? {} : { procId }),
      });
    } catch {
      // olay yazımı kararı bozmaz
    }
  }

  #temizle(): void {
    const simdi = this.#saat();
    for (const k of [...this.#istekler.values()]) if (k.sonGecerlilik <= simdi) this.kapat(k, 'suresi_doldu');
  }
}

export type UzaktanBaslatici = Pick<CalistirServisi, 'uzaktanHazirlik' | 'baslat'>;

/**
 * Masaüstü kararı. Onayda: kayıt modu kapalı, sabit plan var, uzaktan yetki açık, güncel plan sabit
 * planla aynı; sonra `baslat` kuyruğunda plan ve yetki yeniden doğrulanır (beyaz liste yerine masaüstü onayı).
 */
export async function uzaktanIstekKarar(
  depo: UzaktanIstekDeposu, calistir: UzaktanBaslatici, p: UzaktanIstekKararParams, kayitModuAcik: boolean,
): Promise<UzaktanIstekKararSonucu> {
  if (p.karar === 'onayla' && kayitModuAcik) throw new IpcHatasi('kayit_modu', 'Komut ayrıntıları kayıt modunda gizli');
  const k = depo.devral(p.istekId);
  if (k === null) throw new IpcHatasi('uzaktan_istek_yok', 'İstek bulunamadı ya da süresi doldu');
  const sonuc = (durum: UzaktanIstekKararSonucu['durum'], procId: string | null = null): UzaktanIstekKararSonucu =>
    ({ istekId: k.istekId, durum, procId });
  if (p.karar === 'reddet') {
    depo.kapat(k, 'reddedildi');
    return sonuc('reddedildi');
  }
  const plan = k.plan;
  // Betikleri kartta tam görünmeyen plan onaylanamaz: Kullanıcı görmediği gövdeyi onaylamış olur.
  if (plan === null || k.betikEksik) {
    depo.geriKoy(k);
    throw new IpcHatasi('uzaktan_plan_yok', 'İsteğin onaylanabilir planı yok; yalnız reddedilebilir');
  }
  if (!k.yetkiVar()) {
    depo.kapat(k, 'uzaktan_kapali');
    throw new IpcHatasi('uzaktan_kapali', 'Proje uzaktan başlatmaya artık açık değil');
  }
  const h = await calistir.uzaktanHazirlik(k.projeId, k.profilId).catch(() => null);
  if (h?.durum === 'kurulum_gerekli' || h?.durum === 'yerelde_degil') {
    depo.geriKoy(k);
    return sonuc(h.durum);
  }
  if (h?.plan === undefined || !planlarAyni(h.plan, plan)) return planDegisti(depo, k);
  try {
    const d = await calistir.baslat(k.projeId, k.profilId, { plan, yetkiVar: k.yetkiVar, masaustuOnayi: true });
    depo.kapat(k, 'onaylandi', d.procId);
    return sonuc('baslatildi', d.procId);
  } catch (hata) {
    if (hata instanceof CalistirHatasi && hata.kod === 'zaten_calisiyor') {
      depo.kapat(k, 'zaten_calisiyor');
      return sonuc('zaten_calisiyor');
    }
    if (hata instanceof CalistirHatasi && hata.kod === 'plan_degisti') return planDegisti(depo, k);
    depo.kapat(k, 'hata');
    if (hata instanceof CalistirHatasi) throw new IpcHatasi(`calistir_${hata.kod}`, hata.message);
    throw new IpcHatasi('calistir_hata', 'ÇALIŞTIR işlemi başarısız');
  }
}

function planDegisti(depo: UzaktanIstekDeposu, k: UzaktanIstekKaydi): never {
  depo.kapat(k, 'plan_degisti');
  throw new IpcHatasi('calistir_plan_degisti', 'Başlatma planı onaydan önce değişti');
}
