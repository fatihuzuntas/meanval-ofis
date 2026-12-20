// Rutin tavanları (plan §11.4): görev tavanı (maxTurns/maxBudgetUsd/zaman aşımı) çalışanın profilinden
// orkestrasyonda uygulanır; burada rutine özgü ek sınır: günlük tetik tavanı. Claude ofisDur ve günlük
// Claude tavanı kapısı `OrkestraServisi.olustur` içindedir (yineDeCalistir verilmeyince bloklar).
import type { RutinDepo } from './depo.js';

export const GUN_MS = 86_400_000;
/** Bir rutin son 24 saatte en çok bu kadar kez başlatılır (kaçak döngüye karşı). */
export const RUTIN_GUNLUK_TAVANI = 4;

export function rutinTavaniAsildi(depo: RutinDepo, rutinId: string, simdi: number, tavan = RUTIN_GUNLUK_TAVANI): boolean {
  return depo.calistiSayisi(rutinId, simdi - GUN_MS) >= tavan;
}
