// Telegram'dan açılan görevlerin bitiş bildirimi, kalıcı kuyruk (TY-5, D4). İzlenen görev ve
// gönderilmeyi bekleyen bitiş `env_snapshot`'ta durur: host yeniden başlasa da teslim edilir.
// Satır yalnız gönderim başarılı olunca silinir (yeniden başlatmada çift teslim yok). Metin gönderim
// anında güncel kayıt moduyla kurulur; satır yalnız görev kimliği, durum ve alıcı özeti taşır.
import { createHash } from 'node:crypto';
import type { Db } from '../db.js';
import { raporAlintisi } from './onayKartlari.js';
import { kisaKimlik, temizMetin } from './yetkili.js';

const TUR = 'telegram_gorev_bildirim';
const EN_COK_IZLENEN = 200;
const EN_COK_BEKLEYEN = 20;
const BITIS: Readonly<Record<string, string>> = { bitti: 'bitti', hata: 'hata verdi', iptal: 'iptal edildi' };
const SIRADAKI = `(SELECT COALESCE(MAX(observed_at), 0) + 1 FROM env_snapshot WHERE kind = '${TUR}')`;
const ASAMA = "json_extract(data_json, '$.asama')";

/** Bildirimin gideceği kanal (onay köprüsünün göndericisi). `hedef`: bot–sohbet kimliği. */
export interface BitisGondericisi {
  gonder(metin: string): Promise<unknown>;
  readonly hedef?: string;
}

export interface GorevBildirimKurulumu {
  db: Db;
  gonderici: () => BitisGondericisi | null;
  kayitModuAcik: () => boolean;
  log: (s: string) => void;
}

interface Bekleyen {
  gorevId: string;
  durum: string;
  hedef: string | null;
}

/** Alıcı kimliği DB'ye açık yazılmaz. */
function hedefOzeti(hedef: string | undefined): string | null {
  return hedef === undefined ? null : createHash('sha256').update(hedef).digest('hex').slice(0, 32);
}

export class GorevBitisBildirimleri {
  readonly #k: GorevBildirimKurulumu;
  #surer: Promise<void> | null = null;
  #tekrar = false;

  constructor(k: GorevBildirimKurulumu) {
    this.#k = k;
  }

  /** Telegram'dan açılan görev; zaten izleniyor ya da bekliyorsa dokunulmaz. */
  izle(gorevId: string): void {
    const hedef = hedefOzeti(this.#k.gonderici()?.hedef);
    const db = this.#k.db;
    db.tx(() => {
      db.run(`INSERT INTO env_snapshot(kind, target, observed_at, data_json) VALUES ('${TUR}', ?, ${SIRADAKI}, ?)
        ON CONFLICT(kind, target) DO NOTHING`, gorevId, JSON.stringify({ asama: 'izleniyor', hedef }));
      this.#buda('izleniyor', EN_COK_IZLENEN);
    });
  }

  izleniyorMu(gorevId: string): boolean {
    return this.#k.db.get(`SELECT 1 FROM env_snapshot WHERE kind = '${TUR}' AND target = ? AND ${ASAMA} = 'izleniyor'`,
      gorevId) !== undefined;
  }

  /** Görev son durumdaysa bekleyen bitişe geçer ve teslim denenir; zincir sürüyorsa iz kalır. */
  async bitti(gorevId: string): Promise<void> {
    if (this.#bekleyeAl(gorevId)) await this.teslimEt();
  }

  /** Bot ya da sohbet değişti: eski alıcının izleri ve bekleyen bildirimleri düşer. */
  temizle(): void {
    this.#k.db.run(`DELETE FROM env_snapshot WHERE kind = '${TUR}'`);
  }

  /**
   * Bekleyenleri sırayla gönderir; ilk hatada durur (sonraki fırsatta yeniden). Önce kapalıyken
   * (yeniden başlatma, dinleyici kapalı) son duruma gelmiş izlenen görevler bekleyene alınır.
   * Aynı anda tek teslim döngüsü: eşzamanlı çağrılar aynı bildirimi iki kez göndermez.
   */
  teslimEt(): Promise<void> {
    if (this.#surer !== null) {
      this.#tekrar = true;
      return this.#surer;
    }
    this.#tekrar = false;
    const p: Promise<void> = this.#dongu().then(
      () => {
        this.#surer = null;
        return this.#tekrar ? this.teslimEt() : undefined;
      },
      () => {
        this.#surer = null;
        this.#k.log('telegram görev bildirimi kuyruğu okunamadı');
      },
    );
    this.#surer = p;
    return p;
  }

  async #dongu(): Promise<void> {
    this.#uzlastir();
    for (;;) {
      const g = this.#k.gonderici();
      const ilk = g === null ? undefined : this.#bekleyenler()[0];
      if (g === null || ilk === undefined) return;
      // Kayıt yeni bir alıcıya bağlıysa eski alıcının bildirimi gitmez.
      const hedef = hedefOzeti(g.hedef);
      if (ilk.hedef !== null && hedef !== null && ilk.hedef !== hedef) {
        this.#sil(ilk.gorevId);
        continue;
      }
      try {
        await g.gonder(this.#metin(ilk));
      } catch {
        this.#k.log('telegram görev bildirimi gönderilemedi; yeniden denenecek');
        return;
      }
      this.#sil(ilk.gorevId);
      if (g !== this.#k.gonderici()) return;
    }
  }

  #metin(b: Bekleyen): string {
    const fiil = BITIS[b.durum] ?? 'bitti';
    // Kayıt modunda kimlik (öneki dahil) ve rapor alıntısı gitmez.
    if (this.#k.kayitModuAcik()) return temizMetin(`Görev ${fiil}.`);
    const alinti = raporAlintisi(this.#k.db, b.gorevId);
    return temizMetin(`Görev ${kisaKimlik(b.gorevId)} ${fiil}.${alinti === null ? '' : `\n${alinti}`}`);
  }

  #bekleyeAl(gorevId: string): boolean {
    const db = this.#k.db;
    return db.tx(() => {
      if (!this.izleniyorMu(gorevId)) return false;
      const durum = db.get<{ status: string }>('SELECT status FROM task WHERE id = ?', gorevId)?.status;
      if (durum === undefined || BITIS[durum] === undefined) return false;
      db.run(`UPDATE env_snapshot SET observed_at = ${SIRADAKI},
        data_json = json_set(data_json, '$.asama', 'bekliyor', '$.durum', ?) WHERE kind = '${TUR}' AND target = ?`,
      durum, gorevId);
      this.#buda('bekliyor', EN_COK_BEKLEYEN);
      return true;
    });
  }

  #uzlastir(): void {
    const satirlar = this.#k.db.all<{ target: string }>(`SELECT e.target FROM env_snapshot e JOIN task t ON t.id = e.target
      WHERE e.kind = '${TUR}' AND json_extract(e.data_json, '$.asama') = 'izleniyor' AND t.status IN ('bitti', 'hata', 'iptal')
      ORDER BY e.observed_at`);
    for (const s of satirlar) this.#bekleyeAl(s.target);
  }

  #bekleyenler(): Bekleyen[] {
    return this.#k.db.all<Bekleyen>(`SELECT target AS gorevId, json_extract(data_json, '$.durum') AS durum,
      json_extract(data_json, '$.hedef') AS hedef FROM env_snapshot WHERE kind = '${TUR}' AND ${ASAMA} = 'bekliyor'
      ORDER BY observed_at LIMIT ${EN_COK_BEKLEYEN}`);
  }

  #sil(gorevId: string): void {
    this.#k.db.run(`DELETE FROM env_snapshot WHERE kind = '${TUR}' AND target = ?`, gorevId);
  }

  #buda(asama: 'izleniyor' | 'bekliyor', sinir: number): void {
    this.#k.db.run(`DELETE FROM env_snapshot WHERE kind = '${TUR}' AND ${ASAMA} = ? AND target NOT IN (
      SELECT target FROM env_snapshot WHERE kind = '${TUR}' AND ${ASAMA} = ? ORDER BY observed_at DESC LIMIT ${sinir})`,
    asama, asama);
  }
}
