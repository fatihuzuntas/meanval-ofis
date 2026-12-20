// Europe/Istanbul takvim günü ve tarih-only yardımcıları (plan §20.2, §20.5, v4 §27.2).
// Tarih-only değerler asla UTC/yerel saat kaymasına uğratılmaz; "bugün" her zaman İstanbul günüdür.
import type { VadeDilimi } from '@ofis/contracts';

export const FINANS_SAAT_DILIMI = 'Europe/Istanbul';
const GUN_MS = 86_400_000;
const ISO_TARIH = /^(\d{4})-(\d{2})-(\d{2})$/;

const gunBicimleyici = new Intl.DateTimeFormat('en-CA', {
  timeZone: FINANS_SAAT_DILIMI,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const saatBicimleyici = new Intl.DateTimeFormat('en-GB', {
  timeZone: FINANS_SAAT_DILIMI,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Verilen epoch ms anı için Europe/Istanbul takvim günü (YYYY-MM-DD). */
export function istanbulGunu(ms: number): string {
  return gunBicimleyici.format(new Date(ms));
}

export interface IstanbulZamani {
  gun: string;
  saat: number;
  dakika: number;
  etiket: string;
}

/** Verilen anın Europe/Istanbul yerel gün, saat, dakika ve kısa damga bilgisini döndürür. */
export function istanbulZamani(ms: number): IstanbulZamani {
  const parcalar = saatBicimleyici.formatToParts(new Date(ms));
  const bul = (tur: string): string => parcalar.find((p) => p.type === tur)?.value ?? '00';
  const yil = bul('year');
  const ay = bul('month');
  const gunNo = bul('day');
  // Bazı ortamlarda gece yarısı '24' dönebilir; 00'a indirge.
  const saatStr = bul('hour') === '24' ? '00' : bul('hour');
  const dakikaStr = bul('minute');
  const gun = `${yil}-${ay}-${gunNo}`;
  return {
    gun,
    saat: Number(saatStr),
    dakika: Number(dakikaStr),
    etiket: `${gun} ${saatStr}:${dakikaStr}`,
  };
}

function tarihParcala(iso: string): { y: number; a: number; g: number } | undefined {
  const m = ISO_TARIH.exec(iso);
  if (!m) return undefined;
  const y = Number(m[1]);
  const a = Number(m[2]);
  const g = Number(m[3]);
  const t = new Date(Date.UTC(y, a - 1, g));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== a - 1 || t.getUTCDate() !== g) return undefined;
  return { y, a, g };
}

/**
 * Tarih-only ya da ISO tarih/saat metnini saf YYYY-MM-DD takvim gününe indirger.
 * Boş/null/geçersiz değer null döner. Saat dilimi kayması uygulanmaz.
 */
export function tarihOnlyNormalize(ham: string | null | undefined): string | null {
  if (ham === null || ham === undefined) return null;
  const s = ham.trim();
  if (s.length < 10) return null;
  const ilkOn = s.slice(0, 10);
  return tarihParcala(ilkOn) ? ilkOn : null;
}

/** İki takvim tarihi arasındaki tam gün farkı: hedef - bugun (negatif = gecikmiş). */
export function gunFarki(hedefIso: string, bugunIso: string): number {
  const h = tarihParcala(hedefIso);
  const b = tarihParcala(bugunIso);
  if (!h || !b) throw new RangeError(`Geçersiz takvim tarihi: ${hedefIso} / ${bugunIso}`);
  const hMs = Date.UTC(h.y, h.a - 1, h.g);
  const bMs = Date.UTC(b.y, b.a - 1, b.g);
  return Math.round((hMs - bMs) / GUN_MS);
}

/** Kalan güne göre ayrık (çakışmasız) vade dilimi (S7 §6: gecikmiş, bugün, 1-7, 8-30, ileri). */
export function vadeDilimiBelirle(kalanGun: number | null): VadeDilimi {
  if (kalanGun === null) return 'tarih_eksik';
  if (kalanGun < 0) return 'gecikmis';
  if (kalanGun === 0) return 'bugun';
  if (kalanGun <= 7) return 'gun_1_7';
  if (kalanGun <= 30) return 'gun_8_30';
  return 'ileri';
}
