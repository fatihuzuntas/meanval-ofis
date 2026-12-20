// Yetenek/artefakt testleri için ortak kurulum. Migration listesi KENDİ verilir: 006 lead kaydına bağlı değil.
import { dbAc, type Db } from '../../src/db.js';
import { cekirdek001 } from '../../src/migrations/001_cekirdek.js';
import { kayitModu002 } from '../../src/migrations/002_kayit_modu.js';
import { intake003 } from '../../src/migrations/003_m1a_intake.js';
import { m1aOutbox004 } from '../../src/migrations/004_m1a_outbox.js';
import { envanter005 } from '../../src/migrations/005_m2_envanter.js';
import { yetenek006 } from '../../src/migrations/006_m3_yetenek.js';
import { migrationUygula } from '../../src/migrations/index.js';
import type { MCPEnvanterSonucu, MCPKaydi, MCPSaglayici } from '../../src/ortamlar/mcp-envanter/index.js';

export const TEST_MIGRATIONLARI = [cekirdek001, kayitModu002, intake003, m1aOutbox004, envanter005, yetenek006];

export function testDb(): Db {
  const db = dbAc(':memory:');
  migrationUygula(db, TEST_MIGRATIONLARI);
  return db;
}

export function kosuEkle(db: Db, runId = 'run1'): void {
  db.run(`INSERT OR IGNORE INTO task(id, created_at, source, prompt, target, status)
    VALUES ('task1', 1, 'kullanici', 'sahte', 'x', 'bitti')`);
  db.run(`INSERT OR IGNORE INTO step(id, task_id, idx, employee_id, instruction, status)
    VALUES ('step1', 'task1', 0, 'kisi', 'sahte', 'bitti')`);
  db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status)
    VALUES (?, 'step1', 1, 'codex', 'test', '.', 'h', 'bitti')`, runId);
}

export interface SahteKayitOz {
  basladi?: boolean;
  toolSayisi?: number;
  tasiyici?: 'stdio' | 'http' | 'sse';
  devreDisi?: boolean;
  durum?: MCPKaydi['yoklama']['durum'];
  sunucuAdi?: string;
}

export function sahteKayit(saglayici: MCPSaglayici, ad: string, oz: SahteKayitOz = {}): MCPKaydi {
  const basladi = oz.basladi ?? true;
  return {
    saglayici, kaynak: 'sahte', ad, tasiyici: oz.tasiyici ?? 'stdio', komut: 'node', argvMaskeli: [ad],
    host: null, envAnahtarlari: [], baslikAnahtarlari: [], genisletilmemisDegisken: false,
    devreDisi: oz.devreDisi ?? false, yazmaYetenekli: false,
    yoklama: {
      durum: oz.durum ?? (basladi ? 'basladi' : 'atlandi'),
      ...(oz.sunucuAdi !== undefined ? { sunucuAdi: oz.sunucuAdi } : {}),
      ...(basladi ? { toolSayisi: oz.toolSayisi ?? 3, toolAdlari: ['a'] } : {}),
      artikSurec: 0,
    },
  };
}

/** Sahte envanter: istenen kaynaklara göre kayıt döndürür; yoklama istendi mi izler. */
export function sahteEnvanter(kayitlar: MCPKaydi[]) {
  const cagrilar: boolean[] = [];
  const fn = async (istek: { kaynaklar: MCPSaglayici[]; yokla: boolean }): Promise<MCPEnvanterSonucu> => {
    cagrilar.push(istek.yokla);
    return {
      zaman: 1,
      kayitlar: kayitlar.filter((k) => istek.kaynaklar.includes(k.saglayici)),
      saglayiciCliBaslatildi: 0,
    };
  };
  return { fn, cagrilar, kayitlar };
}
