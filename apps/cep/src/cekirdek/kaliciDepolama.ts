import type { CepDepo, KaliciDepolama } from './depo.js';

export async function kaliciDepolamaIste(depo: CepDepo, depolama?: { persist?: () => Promise<boolean> }): Promise<void> {
  let sonuc: KaliciDepolama = 'desteklenmiyor';
  if (depolama?.persist !== undefined) {
    sonuc = (await depolama.persist().catch(() => false)) ? 'verildi' : 'verilmedi';
  }
  await depo.kaliciDepolamaYaz(sonuc);
}
