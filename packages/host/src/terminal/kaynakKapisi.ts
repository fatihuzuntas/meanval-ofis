// Terminal ve kabuk açılışında ortak disk/bellek kaynak kapısı yardımcıları.
import { TERMINAL_HATA_KODLARI as K } from '@ofis/contracts';
import { IpcHatasi } from '../ipc/tipler.js';
import type { KaynakKoruma } from '../kaynak/izleyici.js';

/** Disk kritik düzeydeyken yeni Claude terminali / sürdürme başlatılmaz (onayla aşılmaz). */
export function terminalDiskDenetle(kaynak: KaynakKoruma | undefined): void {
  if (kaynak?.diskKritikMi()) {
    throw new IpcHatasi(K.diskDolu, 'Disk kritik düzeyde dolu; yeni terminal açılamaz');
  }
}

/** Bellek baskısı kritikken açık `kaynakOnayi: true` ya da muafiyet (Cep/ilan) yoksa reddedilir. */
export function terminalBellekDenetle(
  kaynak: KaynakKoruma | undefined,
  onay: true | undefined,
  muaf: boolean,
  tur: 'terminal' | 'kabuk' = 'terminal',
): void {
  if (!muaf && onay !== true && kaynak?.bellekKritikMi()) {
    throw new IpcHatasi(K.bellekKritik, `Bellek baskısı kritik; onay olmadan ${tur} açılamaz`);
  }
}
