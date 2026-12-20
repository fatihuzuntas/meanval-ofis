// Soru bütçesi (mobil-uygulama §10): ayrı soru.db; günlük token tavanı (ROLE_SAAT_DILIMI takvim günü)
// ve saatlik istek sayacı. İstekten önce tahmin atomik ayrılır, bitince gerçek kullanımla değişir.
// Soru metni ve yanıt bu veritabanına YAZILMAZ; yalnız sayılar.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RoleHatasi } from '../http/yanit.js';

const SEMA = `
CREATE TABLE IF NOT EXISTS soru_gun (gun TEXT PRIMARY KEY, kullanilan INTEGER NOT NULL DEFAULT 0, ayrilan INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS soru_saat (saat INTEGER PRIMARY KEY, sayi INTEGER NOT NULL DEFAULT 0);
`;

export type ButceAyari = { gunlukTavan: number; saatlik: number; saatDilimi: string };

export type ButceDurumu = { tavan: number; kullanilan: number; kalan: number; yenilenme: number; saatlikKalan: number };

export type Ayirma = { gun: string; miktar: number };

const SAAT_MS = 3_600_000;

/** Saat dilimindeki takvim günü ('YYYY-MM-DD') ve o günün bitişi (epoch ms). */
export function gunBilgisi(simdi: number, saatDilimi: string): { gun: string; yenilenme: number } {
  const bicim = new Intl.DateTimeFormat('en-CA', {
    timeZone: saatDilimi,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const p = Object.fromEntries(bicim.formatToParts(new Date(simdi)).map((x) => [x.type, x.value]));
  const gun = `${p.year}-${p.month}-${p.day}`;
  const gecen = (Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second)) * 1000 + (simdi % 1000);
  return { gun, yenilenme: simdi - gecen + 86_400_000 };
}

export class SoruButcesi {
  readonly #db: DatabaseSync;
  readonly #ayar: ButceAyari;

  constructor(dizin: string, ayar: ButceAyari) {
    mkdirSync(dizin, { recursive: true, mode: 0o700 });
    this.#db = new DatabaseSync(join(dizin, 'soru.db'));
    this.#db.exec('PRAGMA busy_timeout = 5000');
    this.#db.exec('PRAGMA journal_mode = WAL');
    this.#db.exec(SEMA);
    // Önceki süreçten kalan ayırmalar kullanılmış sayılır.
    this.#db.exec('UPDATE soru_gun SET kullanilan = kullanilan + ayrilan, ayrilan = 0 WHERE ayrilan > 0');
    this.#ayar = ayar;
  }

  #gunSatiri(gun: string): { kullanilan: number; ayrilan: number } {
    const s = this.#db.prepare('SELECT kullanilan, ayrilan FROM soru_gun WHERE gun = ?').get(gun) as
      | { kullanilan: number; ayrilan: number }
      | undefined;
    return s ?? { kullanilan: 0, ayrilan: 0 };
  }

  #saatSayisi(saat: number): number {
    const s = this.#db.prepare('SELECT sayi FROM soru_saat WHERE saat = ?').get(saat) as { sayi: number } | undefined;
    return s?.sayi ?? 0;
  }

  #tx<T>(fn: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      this.#db.exec('COMMIT');
      return r;
    } catch (h) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw h;
    }
  }

  durum(simdi: number): ButceDurumu {
    const { gun, yenilenme } = gunBilgisi(simdi, this.#ayar.saatDilimi);
    const s = this.#gunSatiri(gun);
    const harcanan = s.kullanilan + s.ayrilan;
    return {
      tavan: this.#ayar.gunlukTavan,
      kullanilan: s.kullanilan,
      kalan: Math.max(0, this.#ayar.gunlukTavan - harcanan),
      yenilenme,
      saatlikKalan: Math.max(0, this.#ayar.saatlik - this.#saatSayisi(Math.floor(simdi / SAAT_MS))),
    };
  }

  /** Tahmini atomik ayırır; tavan ya da saatlik sınır aşılırsa RoleHatasi. */
  ayir(tahmin: number, simdi: number): Ayirma {
    const { gun } = gunBilgisi(simdi, this.#ayar.saatDilimi);
    const saat = Math.floor(simdi / SAAT_MS);
    return this.#tx(() => {
      if (this.#saatSayisi(saat) >= this.#ayar.saatlik) throw new RoleHatasi('soru_saatlik');
      const s = this.#gunSatiri(gun);
      if (s.kullanilan + s.ayrilan + tahmin > this.#ayar.gunlukTavan) throw new RoleHatasi('soru_tavan');
      this.#db
        .prepare('INSERT INTO soru_gun (gun, ayrilan) VALUES (?, ?) ON CONFLICT(gun) DO UPDATE SET ayrilan = ayrilan + excluded.ayrilan')
        .run(gun, tahmin);
      this.#db
        .prepare('INSERT INTO soru_saat (saat, sayi) VALUES (?, 1) ON CONFLICT(saat) DO UPDATE SET sayi = sayi + 1')
        .run(saat);
      this.#db.prepare('DELETE FROM soru_saat WHERE saat < ?').run(saat - 48);
      return { gun, miktar: tahmin };
    });
  }

  /** Ayrılanı gerçek kullanımla değiştirir (gercek=null: ayrılan kullanılmış sayılır). */
  kesinlestir(a: Ayirma, gercek: number | null): void {
    const kullanilan = gercek ?? a.miktar;
    this.#tx(() => {
      this.#db
        .prepare('UPDATE soru_gun SET ayrilan = MAX(0, ayrilan - ?), kullanilan = kullanilan + ? WHERE gun = ?')
        .run(a.miktar, kullanilan, a.gun);
    });
  }

  kapat(): void {
    if (this.#db.isOpen) this.#db.close();
  }
}
