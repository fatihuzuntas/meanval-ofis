// Bitmiş koşuların git kanca dizini temizliği (D6/D7): süreç grubu kalmadığı pid kaydıyla doğrulanınca silinir.
// Kayıtsız ya da canlı grup dizini korunur (kancasız push yok). Motordan ayrıldı (motor.ts ≤ 400 satır).
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { GIT_KANCA_DIZIN_ADI, kancaDiziniTemizle } from '../git/kanca.js';
import type { GorevDeposu } from './depo.js';
import { grupCanli, pidKaydiOku } from './surecKaydi.js';

const BITMIS_KOSULAR: ReadonlySet<string> = new Set(['bitti', 'hata', 'iptal', 'interrupted', 'external', 'limit_bekliyor']);

export async function bitmisKancalariTemizle(
  veriDizini: string, kosularDizini: string, depo: GorevDeposu, log: (satir: string) => void,
): Promise<void> {
  const kok = join(veriDizini, GIT_KANCA_DIZIN_ADI);
  const adlar = await readdir(kok).catch(() => [] as string[]);
  for (const ad of adlar) {
    const k = depo.kosu(ad);
    if (k === undefined || !BITMIS_KOSULAR.has(k.status)) continue;
    const kayit = await pidKaydiOku(kosularDizini, k.id);
    if (kayit === null || grupCanli(kayit.pgid)) continue;
    await kancaDiziniTemizle(kok, k.id).catch(() => log('eski koşunun kanca dizini temizlenemedi'));
  }
}
