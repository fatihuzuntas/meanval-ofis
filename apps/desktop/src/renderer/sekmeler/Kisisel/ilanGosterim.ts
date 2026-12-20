import { ilanSirketAdresiHatasi, type IlanDurumSonucu, type IlanIsareti, type IlanKayitDurumu, type IlanKaynagiSozlesme, type IlanSuren } from '@ofis/contracts';
import { zamanMetni } from '../../ortak/bicim.js';
import type { TerminalSekmesi } from '../terminal/TerminalPaneli.js';

export const ILAN_YENILEYEN_OLAYLAR: ReadonlySet<string> = new Set(['ilan.guncellendi', 'config.degisti']);

export const ILAN_KAYNAK_ETIKETLERI: Readonly<Record<IlanKaynagiSozlesme, string>> = {
  kariyer_net: 'Kariyer.net',
  kariyer_kapisi: 'Kariyer Kapısı',
  iskur: 'İŞKUR',
  linkedin: 'LinkedIn',
  sirket: 'Şirket',
};

export const ILAN_DURUM_ETIKETLERI: Readonly<Record<IlanKayitDurumu, string>> = {
  yeni: 'Yeni',
  uygun: 'Uygun',
  basvuruldu: 'Başvuruldu (beyan)',
  belirsiz: 'Belirsiz',
  vazgecildi: 'Vazgeçildi',
  engel: 'Engel',
  elendi: 'Elendi',
};

export const ILAN_ISARET_ETIKETLERI = {
  basvuruldu: 'Başvuruldu',
  vazgecildi: 'Vazgeç',
  elendi: 'Ele',
} as const satisfies Record<IlanIsareti, string>;

export function ilanHazirlikEksikleri(hazir: IlanDurumSonucu['hazir']): string[] {
  const eksikler: string[] = [];
  if (!hazir.hesap) eksikler.push('Claude hesabı eksik.');
  if (!hazir.chrome) eksikler.push('Chrome eşlemesi eksik.');
  if (!hazir.cv) eksikler.push('CV eksik. Tarama yapılabilir, başvuru adımı atlanır.');
  return eksikler;
}

export function ilanTarihMetni(zaman: number | null, bos = '—'): string {
  return zaman === null || Number.isNaN(new Date(zaman).getTime()) ? bos : zamanMetni(zaman);
}

export function ilanAdresi(adres: string): string | null {
  return ilanSirketAdresiHatasi(adres) === null ? adres : null;
}

export function ilanTerminalSekmesi({ termId, sessionId, hesapId, konu }: IlanSuren): TerminalSekmesi {
  return { termId, sessionId, hesapId, hedef: { tur: 'kisisel', konu }, baslik: 'İş taraması' };
}

export function ilanHatasiSessizMi(kod: string): boolean {
  return kod === 'ilan_kapali' || kod === 'kayit_modu' || kod === 'bilinmeyen_metod';
}
