// ÇALIŞTIR testleri için ortak kurulum: geçici veri dizini, DB, kukla proje kopyası, servis.
import { cp, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CalistirProfili, ProcDurum, ProcDurumu } from '@ofis/contracts';
import { fetchSarmalOlustur } from '../../src/ag/fetchSarmal.js';
import { fetchYoklayici } from '../../src/calistir/saglik.js';
import { CalistirServisi, type ProjeBilgisi, type ServisSecenekleri } from '../../src/calistir/servis.js';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';

export const DEPOLAR = fileURLToPath(new URL('./fixtures/depolar/', import.meta.url));

/**
 * Kukla depoyu geçici dizine kopyalar (testler fixture'a yazmaz). `.kukla-sahip` bu işçinin pid'idir:
 * kukla sunucu işçi ölünce (kesilen koşu) kendini kapatır, yetim kalmaz.
 */
export async function kuklaKopyala(ad: string, hedefKok: string): Promise<string> {
  const hedef = join(hedefKok, ad);
  await cp(join(DEPOLAR, ad), hedef, { recursive: true });
  await writeFile(join(hedef, '.kukla-sahip'), String(process.pid));
  return hedef;
}

export async function geciciVeri(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'calistir-'));
}

export function dbKur(yol = ':memory:'): Db {
  const db = dbAc(yol);
  migrationUygula(db);
  return db;
}

export interface Kurulum {
  servis: CalistirServisi;
  olaylar: unknown[];
}

export function servisKur(
  db: Db, veriDizini: string, projeler: Record<string, ProjeBilgisi>, ek: Partial<ServisSecenekleri> = {},
): Kurulum {
  const olaylar: unknown[] = [];
  const servis = new CalistirServisi({
    db, veriDizini,
    yokla: fetchYoklayici(fetchSarmalOlustur({ varsayilanTelegram: false })),
    projeCoz: id => projeler[id] ?? null,
    araliklar: { hazirlik: 200, saglik: 500, durdurBekle: 5_000 },
    olayYaz: o => olaylar.push(o),
    ...ek,
  });
  return { servis, olaylar };
}

export function proje(kok: string, portTabani: number, elleProfiller: CalistirProfili[] = []): ProjeBilgisi {
  return { kok, portTabani, elleProfiller };
}

/** Durum koşulu sağlanana dek yoklar (gerçek zaman). */
export async function bekleDurum(
  servis: CalistirServisi, procId: string, kosul: (d: ProcDurumu) => boolean, ms = 90_000,
): Promise<ProcDurumu> {
  const son = Date.now() + ms;
  let d: ProcDurumu | null = null;
  while (Date.now() < son) {
    d = await servis.yonetici.yokla(procId);
    if (d !== null && kosul(d)) return d;
    await new Promise(c => setTimeout(c, 150));
  }
  throw new Error(`Durum beklenirken zaman aşımı: ${JSON.stringify(d)}`);
}

export const hazirMi = (d: ProcDurumu): boolean => (['hazir', 'saglikli'] as ProcDurum[]).includes(d.durum);
