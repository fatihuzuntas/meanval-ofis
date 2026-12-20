// Telefon (Meanval Cep) kartı mantığı: `mobil.durum` sonucundan kart durumu, köprü tonu, biçimler. Saf; DOM yok.
import type { MobilDurumSonucu, MobilKopruDurumu } from '@ofis/contracts';
import type { Ton } from '../../tasarim/ton.js';
import { baglantiHataMetni, KOPRU_ETIKETI, MOBIL_HATA, TELEFON } from './metinler.js';

export type TelefonKartDurumu = 'kapali' | 'anahtar_yok' | 'role_bekleniyor' | 'eslenmemis' | 'eslesik' | 'iptal';

const ROLE_BAGLI: ReadonlySet<MobilKopruDurumu> = new Set(['canli', 'bosaltiyor']);

/** Sıra: yapılandırma → anahtar → röle → cihaz. */
export function telefonKartDurumu(d: MobilDurumSonucu): TelefonKartDurumu {
  if (!d.etkin || d.roleUrl === null || d.kopru === 'kapali') return 'kapali';
  if (d.macAnahtari === null || d.kopru === 'anahtar_yok') return 'anahtar_yok';
  if (!ROLE_BAGLI.has(d.kopru)) return 'role_bekleniyor';
  if (d.cihaz === null) return 'eslenmemis';
  return d.cihaz.durum === 'etkin' ? 'eslesik' : 'iptal';
}

/** Eşleme yalnız röle bağlıyken başlatılabilir. */
export function eslemeBaslatilabilirMi(d: TelefonKartDurumu): boolean {
  return d === 'eslenmemis' || d === 'eslesik' || d === 'iptal';
}

export const KART_TONU: Readonly<Record<TelefonKartDurumu, Ton>> = {
  kapali: 'durgun',
  anahtar_yok: 'uyari',
  role_bekleniyor: 'surec',
  eslenmemis: 'uyari',
  eslesik: 'iyi',
  iptal: 'uyari',
};

export const KART_ETIKETI: Readonly<Record<TelefonKartDurumu, string>> = {
  kapali: 'Kapalı',
  anahtar_yok: 'Anahtar yok',
  role_bekleniyor: 'Röle bekleniyor',
  eslenmemis: 'Eşlenmedi',
  eslesik: 'Eşli',
  iptal: 'İptal edildi',
};

/** Kart durumuna göre üstte gösterilen ipucu; eşli ve eşlenmemişte yok. */
export function kartIpucu(d: TelefonKartDurumu): string | null {
  switch (d) {
    case 'kapali': return TELEFON.kapaliIpucu;
    case 'anahtar_yok': return TELEFON.anahtarYokIpucu;
    case 'role_bekleniyor': return TELEFON.roleBekleniyorIpucu;
    case 'iptal': return TELEFON.iptalIpucu;
    default: return null;
  }
}

export const KOPRU_TONU: Readonly<Record<MobilKopruDurumu, Ton>> = {
  kapali: 'durgun',
  anahtar_yok: 'uyari',
  baglaniyor: 'surec',
  dogrulaniyor: 'surec',
  bosaltiyor: 'surec',
  canli: 'iyi',
  bekliyor: 'uyari',
};

export function kopruEtiketi(k: MobilKopruDurumu): string {
  return KOPRU_ETIKETI[k];
}

/** Açık anahtarı kısaltır: ilk 8 … son 6. */
export function kisaAnahtar(a: string): string {
  return a.length <= 16 ? a : `${a.slice(0, 8)}…${a.slice(-6)}`;
}

/** SAS 3+3 gruplu: "123 456". */
export function sasBicimi(sas: string): string {
  return /^\d{6}$/.test(sas) ? `${sas.slice(0, 3)} ${sas.slice(3)}` : sas;
}

/** Kalan süre "d:ss" (en az 0). */
export function kalanSure(bitis: number, simdi: number): string {
  const sn = Math.max(0, Math.ceil((bitis - simdi) / 1000));
  return `${Math.floor(sn / 60)}:${String(sn % 60).padStart(2, '0')}`;
}

/** Mobil hata kodları Türkçe; diğerleri Bağlantılar ortak eşlemesine düşer. Ham kod görünmez. */
export function telefonHataMetni(s: { kod: string; mesaj: string }): string {
  const tablo: Readonly<Record<string, string>> = MOBIL_HATA;
  return (Object.hasOwn(tablo, s.kod) ? tablo[s.kod] : undefined) ?? baglantiHataMetni(s);
}
