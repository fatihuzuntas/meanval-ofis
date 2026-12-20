// Bağlantı hazırlık mantığı: ham durumdan "Bağlı / Eksik / Hatalı" kalemleri ve hazır oranı. Saf; DOM yok.
import type { BaglantiDurumSonucu, MobilDurumSonucu, TakvimListeSonucu } from '@ofis/contracts';
import { telegramAcik } from '../../ozellikler.js';
import type { Ton } from '../../tasarim/ton.js';
import { ADIM, DINLEME, YAPILANDIRMA_IPUCU, botMetni, sohbetMetni, PIN, ANAHTAR, TELEFON, TELEFON_ADIM } from './metinler.js';

export type BaglantiHali = 'bagli' | 'eksik' | 'hatali' | 'kapali' | 'bilinmiyor';

export const HAL_TONU: Readonly<Record<BaglantiHali, Ton>> = {
  bagli: 'iyi',
  eksik: 'uyari',
  hatali: 'hata',
  kapali: 'durgun',
  bilinmiyor: 'bilinmiyor',
};

export const HAL_ETIKETI: Readonly<Record<BaglantiHali, string>> = {
  bagli: 'Bağlı',
  eksik: 'Eksik',
  hatali: 'Hatalı',
  kapali: 'Kapalı',
  bilinmiyor: 'Bilinmiyor',
};

export type TakvimOzeti =
  | { durum: 'yukleniyor' | 'kapali' | 'kasa_kilitli' | 'hata' }
  | { durum: 'tamam'; veri: TakvimListeSonucu };

export interface HazirlikAdimi {
  metin: string;
  hedefId?: string;
  sekme?: 'kisisel';
}

export interface HazirlikKalemi {
  id: string;
  grup: 'mesajlasma' | 'sunucular' | 'takvim' | 'diger';
  ad: string;
  hal: BaglantiHali;
  ayrinti: string;
  adim: HazirlikAdimi | null;
}

export const HEDEF = {
  bot: 'baglanti-telegram-bot',
  sohbet: 'baglanti-telegram-sohbet',
  pin: 'baglanti-telegram-pin',
  showcase: 'baglanti-showcase-okuma',
  telefonAnahtar: 'baglanti-telefon-anahtar',
  telefonEsleme: 'baglanti-telefon-esleme',
} as const;

export const coolifyHedefi = (panelId: string, tur: 'okuma' | 'yazma'): string => `baglanti-coolify-${panelId}-${tur}`;

type VarYok = 'var' | 'yok' | 'gecersiz';

function varYokHali(d: VarYok): BaglantiHali {
  return d === 'var' ? 'bagli' : d === 'yok' ? 'eksik' : 'hatali';
}

export function telegramKalemleri(t: BaglantiDurumSonucu['telegram']): HazirlikKalemi[] {
  const botVar = t.bot === 'var';
  const sohbetAdimi = botVar
    ? { metin: ADIM.eslemeyeGit, hedefId: HEDEF.sohbet }
    : { metin: ADIM.onceBot, hedefId: HEDEF.bot };
  const botAdimi = t.bot === 'yok' ? ADIM.botGir : ADIM.botYenile;
  const dinleme: HazirlikKalemi = (() => {
    const temel = { id: 'telegram-dinleme', grup: 'mesajlasma', ad: 'Mesaj dinleme' } as const;
    if (t.yapilandirma !== 'etkin') return { ...temel, hal: 'kapali', ayrinti: YAPILANDIRMA_IPUCU[t.yapilandirma], adim: null };
    if (t.dinleme === 'dinliyor') return { ...temel, hal: 'bagli', ayrinti: DINLEME.dinliyor, adim: null };
    if (t.dinleme === 'hatali') {
      return { ...temel, hal: 'hatali', ayrinti: DINLEME.hatali, adim: { metin: ADIM.botYenile, hedefId: HEDEF.bot } };
    }
    return { ...temel, hal: 'eksik', ayrinti: DINLEME.kapali, adim: null };
  })();
  return [
    {
      id: 'telegram-bot', grup: 'mesajlasma', ad: 'Telegram bot anahtarı', hal: varYokHali(t.bot), ayrinti: botMetni(t),
      adim: t.bot === 'var' ? null : { metin: botAdimi, hedefId: HEDEF.bot },
    },
    {
      id: 'telegram-sohbet', grup: 'mesajlasma', ad: 'Telegram sohbet eşlemesi', hal: varYokHali(t.sohbet), ayrinti: sohbetMetni(t),
      adim: t.sohbet === 'var' ? null : t.sohbet === 'gecersiz' ? { metin: ADIM.eslemeYenile, hedefId: HEDEF.sohbet } : sohbetAdimi,
    },
    {
      id: 'telegram-pin', grup: 'mesajlasma', ad: 'Telefon PIN’i', hal: t.pin === 'var' ? 'bagli' : 'eksik', ayrinti: PIN[t.pin],
      adim: t.pin === 'var' ? null : { metin: ADIM.pinGit, hedefId: HEDEF.pin },
    },
    dinleme,
  ];
}

function coolifyKalemleri(paneller: BaglantiDurumSonucu['coolify']): HazirlikKalemi[] {
  return paneller.map((p) => ({
    id: `coolify-${p.panelId}-okuma`,
    grup: 'sunucular',
    ad: `${p.panelId} okuma`,
    hal: varYokHali(p.okuma),
    ayrinti: `Okuma anahtarı: ${ANAHTAR[p.okuma]}`,
    adim: p.okuma === 'var' ? null : { metin: p.okuma === 'yok' ? ADIM.okumaEkle : ADIM.okumaYenile, hedefId: coolifyHedefi(p.panelId, 'okuma') },
  }));
}

export function takvimKalemi(t: TakvimOzeti): HazirlikKalemi {
  const temel = { id: 'takvim', grup: 'takvim', ad: 'Takvim' } as const;
  if (!('veri' in t)) {
    if (t.durum === 'yukleniyor') return { ...temel, hal: 'bilinmiyor', ayrinti: 'Takvim durumu okunuyor.', adim: null };
    if (t.durum === 'kapali') return { ...temel, hal: 'kapali', ayrinti: 'Takvim kapalı.', adim: null };
    if (t.durum === 'kasa_kilitli') return { ...temel, hal: 'hatali', ayrinti: 'Kişisel kasa kilitli.', adim: null };
    return { ...temel, hal: 'bilinmiyor', ayrinti: 'Takvim durumu okunamadı.', adim: null };
  }
  const g = t.veri.google.baglantilar;
  const adim = { metin: ADIM.takvimAc, sekme: 'kisisel' } as const;
  // Çalışan bir kaynak, yeniden bağlanması gereken hesabı gizlemez.
  if (g.some((b) => b.durum === 'yeniden_baglan')) return { ...temel, hal: 'hatali', ayrinti: 'Google hesabı yeniden bağlanmalı.', adim };
  if (t.veri.mac?.takvim === 'tamam' || g.some((b) => b.durum === 'bagli')) {
    return { ...temel, hal: 'bagli', ayrinti: 'Takvim kaynağı bağlı.', adim: null };
  }
  return { ...temel, hal: 'eksik', ayrinti: 'Bağlı takvim kaynağı yok.', adim };
}

function showcaseKalemi(s: BaglantiDurumSonucu['showcase']): HazirlikKalemi {
  const temel = { id: 'showcase', grup: 'diger', ad: 'Showcase okuma' } as const;
  if (s === undefined) return { ...temel, hal: 'bilinmiyor', ayrinti: 'Durum okunamadı.', adim: null };
  if (s.hedef === 'yok') return { ...temel, hal: 'kapali', ayrinti: 'Showcase hedefi tanımlı değil.', adim: null };
  if (s.okuma === 'okunamadi') return { ...temel, hal: 'hatali', ayrinti: 'Keychain okunamadı; anahtar durumu bilinmiyor.', adim: null };
  if (s.okuma === 'yok') return { ...temel, hal: 'eksik', ayrinti: 'Okuma anahtarı yok.', adim: { metin: ADIM.showcaseOkuma, hedefId: HEDEF.showcase } };
  return { ...temel, hal: 'bagli', ayrinti: 'Okuma anahtarı kayıtlı.', adim: null };
}

/** Telefon kalemi yalnız mobil etkinken sayılır. */
export function telefonKalemi(d: MobilDurumSonucu): HazirlikKalemi | null {
  if (!d.etkin) return null;
  const temel = { id: 'telefon', grup: 'mesajlasma', ad: 'Telefon eşli' } as const;
  if (d.macAnahtari === null) {
    return { ...temel, hal: 'eksik', ayrinti: TELEFON.anahtarYokIpucu, adim: { metin: TELEFON_ADIM.anahtar, hedefId: HEDEF.telefonAnahtar } };
  }
  if (d.cihaz?.durum === 'etkin') return { ...temel, hal: 'bagli', ayrinti: `${TELEFON.cihaz}: ${d.cihaz.kimlikKisa}`, adim: null };
  const ayrinti = d.cihaz === null ? TELEFON.cihazYok : TELEFON.iptalIpucu;
  return { ...temel, hal: 'eksik', ayrinti, adim: { metin: TELEFON_ADIM.esle, hedefId: HEDEF.telefonEsleme } };
}

export function hazirlikKalemleri(durum: BaglantiDurumSonucu, takvim: TakvimOzeti, mobil: MobilDurumSonucu | null = null): HazirlikKalemi[] {
  const telefon = mobil === null ? null : telefonKalemi(mobil);
  return [
    // Telegram kapalıyken yalnız telefon PIN’i kalemi sayılır.
    ...telegramKalemleri(durum.telegram).filter((k) => telegramAcik() || k.id === 'telegram-pin'),
    ...(telefon === null ? [] : [telefon]),
    ...coolifyKalemleri(durum.coolify),
    takvimKalemi(takvim),
    showcaseKalemi(durum.showcase),
  ];
}

/** Yalnız kapalı kalemler paydaya girmez; bilinmeyen durum hazır sayılmaz, payda kalır. */
export function hazirlikOrani(kalemler: readonly HazirlikKalemi[]): { hazir: number; toplam: number } {
  const sayilan = kalemler.filter((k) => k.hal !== 'kapali');
  return { hazir: sayilan.filter((k) => k.hal === 'bagli').length, toplam: sayilan.length };
}

/** Hatalılar önce, sonra eksikler; yalnız adımı olanlar. */
export function siradakiAdimlar(kalemler: readonly HazirlikKalemi[], sinir = 4): HazirlikKalemi[] {
  const sirali = [...kalemler.filter((k) => k.hal === 'hatali'), ...kalemler.filter((k) => k.hal === 'eksik')];
  return sirali.filter((k) => k.adim !== null).slice(0, sinir);
}
