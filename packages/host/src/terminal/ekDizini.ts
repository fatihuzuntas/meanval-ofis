// Terminal ek dizini (`<veri>-ekler/<termId>`) ajanın yazabildiği yerde: bağlamadan önce kök ve terminal dizini
// bağ izlenmeden onarılır, silme kök bağa dönmüşse yapılmaz (veri dizinine sapmasın).
import { dirname } from 'node:path';
import { IpcHatasi } from '../ipc/tipler.js';
import { bagsizDizinHazirla, bagsizDizinMi } from '../yollar.js';

/** Kökü ve terminal dizinini onarıp 0700 hazırlar; olmazsa fırlatır. */
export async function terminalEkDizininiHazirla(ekDizini: string): Promise<void> {
  await bagsizDizinHazirla(dirname(ekDizini));
  await bagsizDizinHazirla(ekDizini);
}

/** `ekBagla` sarmalayıcısı: dizin hazırlanamazsa açık `ek_gecersiz`. */
export async function terminalEkBagla(
  bagla: (ekId: string, dizin: string) => Promise<string>, ekId: string, ekDizini: string,
): Promise<string> {
  try {
    await terminalEkDizininiHazirla(ekDizini);
  } catch {
    throw new IpcHatasi('ek_gecersiz', 'Terminal ek dizini hazırlanamadı');
  }
  return bagla(ekId, ekDizini);
}

/** Silinecek terminal dizinleri: ek dizini yalnız kökü gerçek dizinse (ya da yoksa) eklenir. */
export function silinecekDizinler(ayarDizini: string, ekDizini: string): string[] {
  return bagsizDizinMi(dirname(ekDizini)) ? [ayarDizini, ekDizini] : [ayarDizini];
}
