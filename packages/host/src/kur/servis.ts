// Döviz kuru servisi: `doviz_kuru` önbelleği (TCMB Döviz Satış bülteni ve onaylı ödendi yazımında elle girilen kur).
// Bir gün için geçerli kur: o güne girilmiş elle kur, yoksa o günden ÖNCEKİ son TCMB bülteni (en çok 14 gün geri).
// Elle kur yalnız kendi gününe uygulanır, sonraki günlerin TCMB kuruna geçmez. Ağ yalnız döviz portföyü varken (günde en
// çok iki deneme) ya da kursuz TL tahsilat önizlemesinde çağrılır; hata yutulur.
import {
  DovizParaSemasi, type DovizKuruKaynagi, type DovizPara, type KurBilgisi, type KurListeSonucu,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { gunFarki, istanbulGunu } from '../finans/tarih.js';
import { tcmbAdresi, tcmbCoz, type TcmbBulteni } from './tcmb.js';

export const KUR_PENCERE_GUN = 14;
/** Bülten istenen günden bu kadar günden eskiyse kart `eski` işareti taşır. */
export const KUR_ESKI_GUN = 4;
export const KUR_GUNLUK_DENEME = 2;
/** Günlük iki deneme arasında en az bu kadar beklenir (açılışta ağ yoksa ikinci deneme hemen yanmasın). */
export const KUR_DENEME_ARALIGI_MS = 60 * 60 * 1000;
const LISTE_VARSAYILAN = 60;

/** Sırsız, parametresiz GET; 200 ya da 404 döner, başka durum ve ağ hatası atar. */
export type KurGetirici = (url: string, sinyal?: AbortSignal) => Promise<{ durum: 200 | 404; govde: Uint8Array }>;

interface KurSatiriDb { para: DovizPara; gun: string; kaynak: DovizKuruKaynagi; kur_e4: number; cekildi_at: number }
interface KurDurumuDb { son_basarili_gun: string | null; deneme_gunu: string | null; deneme_adedi: number }

export function gunEkle(gun: string, n: number): string {
  const d = new Date(`${gun}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const haftaSonuMu = (gun: string): boolean => {
  const g = new Date(`${gun}T00:00:00.000Z`).getUTCDay();
  return g === 0 || g === 6;
};

export class KurServisi {
  readonly #suren = new Map<string, Promise<boolean>>();
  /** TCMB'nin 404 verdiği (bülten yayımlanmamış) iş günleri; yalnız bellek. */
  readonly #yayinYok = new Set<string>();
  #surum = 0;
  #sonDeneme = Number.NEGATIVE_INFINITY;

  /** Önbellek her değiştiğinde artar (yeni bülten ya da elle kur). */
  get surum(): number {
    return this.#surum;
  }

  /** `getir` null: ağ kapalı (yalnız önbellek). */
  constructor(private readonly db: Db, private readonly getir: KurGetirici | null, private readonly saat: () => number = Date.now) {}

  /** Senkron: `gun`e girilmiş elle kur; yoksa `gun`den önceki son TCMB bülteni (en çok 14 gün geri). */
  gecerli(para: string, gun: string): KurBilgisi | null {
    const p = DovizParaSemasi.safeParse(para);
    if (!p.success || !/^\d{4}-\d{2}-\d{2}$/.test(gun)) return null;
    const s = this.db.get<KurSatiriDb>(`SELECT gun, kaynak, kur_e4 FROM doviz_kuru WHERE para = ?
      AND ((kaynak = 'elle' AND gun = ?) OR (kaynak = 'tcmb' AND gun < ? AND gun >= ?))
      ORDER BY kaynak = 'elle' DESC, gun DESC LIMIT 1`, p.data, gun, gun, gunEkle(gun, -KUR_PENCERE_GUN));
    if (s === undefined) return null;
    return { kurE4: s.kur_e4, bultenGunu: s.gun, kaynak: s.kaynak, eski: gunFarki(gun, s.gun) > KUR_ESKI_GUN };
  }

  /**
   * `gun` için TCMB bülteni güncel mi: bülten günüyle `gun` arasındaki her iş günü ya hiç yayımlanmamış (TCMB 404,
   * bu süreçte görüldü) ya da yoktur. Elle kur her zaman güncel sayılır. Ağ hatasında eski bülten güncel sayılmaz.
   */
  guncelMi(kur: KurBilgisi, gun: string): boolean {
    if (kur.kaynak === 'elle') return true;
    for (let d = gunEkle(gun, -1); d > kur.bultenGunu; d = gunEkle(d, -1)) {
      if (!haftaSonuMu(d) && !this.#yayinYok.has(d)) return false;
    }
    return true;
  }

  /** `gun − 1`'den geri yürür: hafta sonu atlanır, önbellekteki bülten yeter, 404'te devam, ağ ya da biçim hatasında durur. */
  hazirla(gun: string, sinyal?: AbortSignal): Promise<boolean> {
    const suren = this.#suren.get(gun);
    if (suren !== undefined) return suren;
    const is = this.#hazirla(gun, sinyal).finally(() => { this.#suren.delete(gun); });
    this.#suren.set(gun, is);
    return is;
  }

  async #hazirla(gun: string, sinyal?: AbortSignal): Promise<boolean> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(gun)) return false;
    for (let i = 1; i <= KUR_PENCERE_GUN; i += 1) {
      const d = gunEkle(gun, -i);
      if (haftaSonuMu(d)) continue;
      if (this.#tcmbVar(d)) return true;
      if (this.getir === null) return false;
      let yanit: Awaited<ReturnType<KurGetirici>>;
      try {
        yanit = await this.getir(tcmbAdresi(d), sinyal);
      } catch {
        return false;
      }
      if (yanit.durum === 404) {
        this.#yayinYok.add(d);
        continue;
      }
      const bulten = tcmbCoz(new TextDecoder().decode(yanit.govde));
      if (bulten === null || bulten.gun >= gun) return false;
      this.#kaydet(bulten);
      return true;
    }
    return false;
  }

  /** Bakım tikinin peşinden: döviz portföyü yoksa sıfır çağrı; son iş gününün bülteni varsa çağrı yok. Değişti mi döner. */
  async gunluk(simdi: number, gerekli: boolean, sinyal?: AbortSignal): Promise<boolean> {
    if (!gerekli || this.getir === null) return false;
    const bugun = istanbulGunu(simdi);
    let beklenen = gunEkle(bugun, -1);
    while (haftaSonuMu(beklenen)) beklenen = gunEkle(beklenen, -1);
    if (this.#tcmbVar(beklenen) || simdi - this.#sonDeneme < KUR_DENEME_ARALIGI_MS) return false;
    const durum = this.#durum();
    const adet = durum?.deneme_gunu === bugun ? durum.deneme_adedi : 0;
    if (adet >= KUR_GUNLUK_DENEME) return false;
    this.#sonDeneme = simdi;
    this.db.run(`INSERT INTO kur_durumu(id, deneme_gunu, deneme_adedi) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET
      deneme_gunu = excluded.deneme_gunu, deneme_adedi = excluded.deneme_adedi`, bugun, adet + 1);
    const once = this.#surum;
    await this.hazirla(bugun, sinyal);
    return this.#surum !== once;
  }

  /**
   * Onaylı ödendi yazımında elle girilen kur; TCMB satırını ezmez. `onayAt` yazımın onay anıdır: geç gelen makbuz
   * aynı güne daha sonra onaylanmış kuru ezmez.
   */
  elleKaydet(para: string, gun: string, kurE4: number, onayAt: number = this.saat()): void {
    const p = DovizParaSemasi.safeParse(para);
    if (!p.success) return;
    const r = this.db.run(`INSERT INTO doviz_kuru(para, gun, kaynak, kur_e4, cekildi_at) VALUES (?, ?, 'elle', ?, ?)
      ON CONFLICT(para, gun, kaynak) DO UPDATE SET kur_e4 = excluded.kur_e4, cekildi_at = excluded.cekildi_at
      WHERE kur_e4 <> excluded.kur_e4 AND excluded.cekildi_at >= cekildi_at`, p.data, gun, kurE4, onayAt);
    if (r.changes > 0) this.#surum += 1;
  }

  liste(limit = LISTE_VARSAYILAN): KurListeSonucu {
    const kurlar = this.db.all<KurSatiriDb>(`SELECT para, gun, kaynak, kur_e4, cekildi_at FROM doviz_kuru
      ORDER BY gun DESC, para, kaynak LIMIT ?`, limit).map((s) => ({
      para: s.para, gun: s.gun, kaynak: s.kaynak, kurE4: s.kur_e4, cekildiAt: s.cekildi_at,
    }));
    return { gizli: false, kurlar, sonBasariliGun: this.#durum()?.son_basarili_gun ?? null };
  }

  #durum(): KurDurumuDb | undefined {
    return this.db.get<KurDurumuDb>('SELECT son_basarili_gun, deneme_gunu, deneme_adedi FROM kur_durumu WHERE id = 1');
  }

  /** O günün bülteni önbellekte tam mı (USD ve EUR); eksik para birimli bülten yeniden çekilir. */
  #tcmbVar(gun: string): boolean {
    return this.db.get<{ adet: number }>(`SELECT COUNT(DISTINCT para) AS adet FROM doviz_kuru WHERE gun = ? AND kaynak = 'tcmb'
      AND para IN ('USD', 'EUR')`, gun)?.adet === 2;
  }

  #kaydet(b: TcmbBulteni): void {
    const simdi = this.saat();
    this.db.tx(() => {
      for (const [para, kur] of b.kurlar) {
        const r = this.db.run(`INSERT INTO doviz_kuru(para, gun, kaynak, kur_e4, cekildi_at) VALUES (?, ?, 'tcmb', ?, ?)
          ON CONFLICT(para, gun, kaynak) DO UPDATE SET kur_e4 = excluded.kur_e4, cekildi_at = excluded.cekildi_at
          WHERE kur_e4 <> excluded.kur_e4`, para, b.gun, kur, simdi);
        if (r.changes > 0) this.#surum += 1;
      }
      this.db.run(`INSERT INTO kur_durumu(id, son_basarili_gun) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET
        son_basarili_gun = excluded.son_basarili_gun`, istanbulGunu(simdi));
    });
  }
}

export const GIZLI_KUR_LISTESI: KurListeSonucu = { gizli: true, kurlar: [], sonBasariliGun: null };
