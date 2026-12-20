// Telefon anahtarları: X25519 (mühür) + Ed25519 (imza) ve önbellek AES-GCM; hepsi çıkarılamaz.
import { altKripto, ucAnahtariUret, type KriptoAnahtari } from '@ofis/mobil-protokol';
import type { CepDepo, CihazAnahtarlari } from './depo.js';

export async function cihazAnahtarlariUret(): Promise<CihazAnahtarlari> {
  const [x, e] = await Promise.all([ucAnahtariUret('X25519', false), ucAnahtariUret('Ed25519', false)]);
  return { x, e };
}

export function onbellekAnahtariUret(): Promise<KriptoAnahtari> {
  return altKripto().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Önbellek anahtarını depodan alır; yoksa üretip yazar. */
export async function onbellekAnahtariHazirla(depo: CepDepo): Promise<KriptoAnahtari> {
  const mevcut = await depo.onbellekAnahtariAl();
  if (mevcut !== null) return mevcut;
  const yeni = await onbellekAnahtariUret();
  await depo.onbellekAnahtariYaz(yeni);
  return yeni;
}
