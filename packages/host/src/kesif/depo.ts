// Keşif deposu: `kesif_alan` (elle liste) ve yalnız eklenen `kesif_gozlemi`. "Hata eski doğrulanmış
// tarihi silmez" okuma sorgusunda sağlanır: doğrulanmış bitiş, sicil (`rdap`/`whois`) + `tamam` + bitişli en yeni satırdır.
import type { Db } from '../db.js';
import type { DnsGozlemi } from './dnsToplayici.js';
import type { SicilGozlemi } from './rdap.js';

export interface SicilSatiri {
  kaynak: 'rdap' | 'whois';
  durum: 'tamam' | 'bulunamadi' | 'hata';
  bitis: string | null;
  kayit_sirketi: string | null;
  hata_kodu: string | null;
  gozlem_at: number;
}

export interface DnsSatiri {
  fqdn: string;
  durum: 'tamam' | 'bulunamadi' | 'hata';
  ns_json: string;
  a_json: string;
  aaaa_json: string;
  mx_json: string;
  cname: string | null;
  ip_grubu: string | null;
  gozlem_at: number;
}

export interface SicilOzeti {
  son: SicilSatiri | null;
  dogrulanmis: SicilSatiri | null;
  ardisikHata: number;
  /** En yeni beş denemenin durumu (yeniden eskiye). */
  sonDurumlar: SicilSatiri['durum'][];
}

/** Bir alanın sicil ve DNS durumu (fark kartı karşılaştırması için). */
export interface KesifAnligi {
  sicil: SicilOzeti;
  dns: ReadonlyMap<string, DnsSatiri | null>;
}

const SICIL_SUTUNLARI = 'kaynak, durum, bitis, kayit_sirketi, hata_kodu, gozlem_at';
const SICIL_KAYNAKLARI = "kaynak IN ('rdap', 'whois')";
const ARDISIK_HATA_PENCERESI = 5;

export class KesifDepo {
  constructor(private readonly db: Db) {}

  elleListe(): string[] {
    return this.db.all<{ alan: string }>('SELECT alan FROM kesif_alan ORDER BY alan').map((s) => s.alan);
  }

  elleVar(alan: string): boolean {
    return this.db.get('SELECT 1 AS var FROM kesif_alan WHERE alan = ?', alan) !== undefined;
  }

  elleSayisi(): number {
    return this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM kesif_alan')?.n ?? 0;
  }

  elleEkle(alan: string, simdi: number): void {
    this.db.run('INSERT INTO kesif_alan(alan, eklendi_at) VALUES (?, ?)', alan, simdi);
  }

  /** Yalnız elle satırını siler; gözlem geçmişi kalır. */
  elleSil(alan: string): boolean {
    return this.db.run('DELETE FROM kesif_alan WHERE alan = ?', alan).changes > 0;
  }

  sicilYaz(alan: string, g: SicilGozlemi, simdi: number, kaynak: SicilSatiri['kaynak'] = 'rdap'): void {
    this.db.run(
      `INSERT INTO kesif_gozlemi(fqdn, kayitli_alan, kaynak, durum, tarih_turu, bitis, kayit_sirketi, hata_kodu, gozlem_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      alan, alan, kaynak, g.durum, g.bitis === null ? null : 'sicil_bitis', g.bitis, g.kayitSirketi, g.hata, simdi,
    );
  }

  dnsYaz(alan: string, g: DnsGozlemi, simdi: number): void {
    this.db.run(
      `INSERT INTO kesif_gozlemi(fqdn, kayitli_alan, kaynak, durum, ns_json, a_json, aaaa_json, mx_json, cname, ip_grubu, gozlem_at)
        VALUES (?, ?, 'dns', ?, ?, ?, ?, ?, ?, ?, ?)`,
      g.fqdn, alan, g.durum, JSON.stringify(g.ns), JSON.stringify(g.a), JSON.stringify(g.aaaa), JSON.stringify(g.mx),
      g.cname, g.ipGrubu, simdi,
    );
  }

  /** `enCokId` verilirse yalnız o gözleme kadarki geçmiş okunur (fark kartı tabanı). */
  sicilOzeti(alan: string, enCokId = Number.MAX_SAFE_INTEGER): SicilOzeti {
    const sonlar = this.db.all<SicilSatiri>(
      `SELECT ${SICIL_SUTUNLARI} FROM kesif_gozlemi WHERE kayitli_alan = ? AND ${SICIL_KAYNAKLARI} AND id <= ?
        ORDER BY gozlem_at DESC, id DESC LIMIT ${ARDISIK_HATA_PENCERESI}`, alan, enCokId,
    );
    const dogrulanmis = this.db.get<SicilSatiri>(
      `SELECT ${SICIL_SUTUNLARI} FROM kesif_gozlemi WHERE kayitli_alan = ? AND ${SICIL_KAYNAKLARI} AND durum = 'tamam'
        AND bitis IS NOT NULL AND id <= ? ORDER BY gozlem_at DESC, id DESC LIMIT 1`, alan, enCokId,
    ) ?? null;
    const ilkBasarili = sonlar.findIndex((s) => s.durum !== 'hata');
    return {
      son: sonlar[0] ?? null, dogrulanmis, ardisikHata: ilkBasarili === -1 ? sonlar.length : ilkBasarili,
      sonDurumlar: sonlar.map((s) => s.durum),
    };
  }

  anlik(alan: string, fqdnler: readonly string[], enCokId = Number.MAX_SAFE_INTEGER): KesifAnligi {
    return { sicil: this.sicilOzeti(alan, enCokId), dns: new Map(fqdnler.map((f) => [f, this.dnsSon(f, enCokId)])) };
  }

  /** Adın en yeni DNS gözlemi (`enCokId`e kadar). */
  dnsSon(fqdn: string, enCokId = Number.MAX_SAFE_INTEGER): DnsSatiri | null {
    return this.db.get<DnsSatiri>(
      `SELECT fqdn, durum, ns_json, a_json, aaaa_json, mx_json, cname, ip_grubu, gozlem_at FROM kesif_gozlemi
        WHERE fqdn = ? AND kaynak = 'dns' AND id <= ? ORDER BY gozlem_at DESC, id DESC LIMIT 1`, fqdn, enCokId,
    ) ?? null;
  }

  /** En büyük gözlem kimliği (taban için). */
  sonGozlemId(): number {
    return this.db.get<{ id: number | null }>('SELECT MAX(id) AS id FROM kesif_gozlemi')?.id ?? 0;
  }

  /**
   * Fark kartı tabanı: alanın son başarıyla karşılaştırılan gözlem kimliği (`env_snapshot`, kind `kesif_taban`).
   * Kart üretimi kesilirse taban ilerlemez; sonraki tarama aynı farkı yeniden üretir (dedupe_key tekilleştirir).
   */
  tabanOku(alan: string): number | null {
    const s = this.db.get<{ data_json: string }>("SELECT data_json FROM env_snapshot WHERE kind = 'kesif_taban' AND target = ?", alan);
    if (s === undefined) return null;
    try {
      const id: unknown = (JSON.parse(s.data_json) as { id?: unknown }).id;
      return typeof id === 'number' && Number.isSafeInteger(id) && id >= 0 ? id : null;
    } catch {
      return null;
    }
  }

  tabanYaz(alan: string, id: number, simdi: number): void {
    this.db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('kesif_taban', ?, ?, ?)
      ON CONFLICT(kind, target) DO UPDATE SET observed_at = excluded.observed_at, data_json = excluded.data_json`,
    alan, simdi, JSON.stringify({ id }));
  }

  /** En yeni gözlem zamanı (son taramanın bitişine yaklaşık; açılışta bellek boşken kullanılır). */
  sonGozlemAt(): number | null {
    return this.db.get<{ t: number | null }>('SELECT MAX(gozlem_at) AS t FROM kesif_gozlemi')?.t ?? null;
  }
}
