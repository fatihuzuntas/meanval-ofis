// Röle ortam değişkenleri (mobil-uygulama §16): zod ile ayrıştırılır, sırlar yalnız buradan gelir.
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { b64dUzunluk, ZARF_EN_BUYUK_VARSAYILAN } from '@ofis/mobil-protokol';

export const VARSAYILAN_PUSH_KOKLERI = [
  'https://fcm.googleapis.com',
  'https://updates.push.services.mozilla.com',
  'https://web.push.apple.com',
  '*.notify.windows.com',
] as const;

export type VapidAyari = { acik: string; gizliD: string; konu: string };

export type SoruSaglayici = 'anthropic' | 'gemini';
export const SORU_VARSAYILAN_MODEL: Record<SoruSaglayici, string> = {
  anthropic: 'claude-sonnet-5-5',
  gemini: 'gemini-3.8-flash',
};

export type RoleAyari = {
  port: number;
  adres: string;
  veriDizini: string;
  macAnahtari: string | null;
  genelUrl: string | null;
  vapid: VapidAyari | null;
  /** Seçilen soru sağlayıcısı; null: soru kapalı. Seçilenin anahtarı yoksa da kapalı. */
  soruSaglayici: SoruSaglayici | null;
  anthropicAnahtari: string | null;
  geminiAnahtari: string | null;
  soruModel: string;
  gunlukTokenTavani: number;
  soruCiktiTavani: number;
  soruSaatlik: number;
  saatDilimi: string;
  pwaDizini: string;
  pushIzinliKokler: string[];
  zarfEnBuyuk: number;
  kuyrukEnCok: number;
  /** Önündeki güvenilir vekil sayısı (X-Forwarded-For); yok/0: soket adresi. */
  guvenilirVekil?: number;
  gelistirme: boolean;
};

export class AyarHatasi extends Error {
  constructor(mesaj: string) {
    super(mesaj);
    this.name = 'AyarHatasi';
  }
}

const bos = (d: unknown) => (typeof d === 'string' && d.trim() === '' ? undefined : d);
const metin = () => z.preprocess(bos, z.string().trim().optional());
const tamsayi = (varsayilan: number, en: number, enCok: number) =>
  z.preprocess(bos, z.coerce.number().int().min(en).max(enCok).default(varsayilan));

function b64Uzunlukta(bayt: number) {
  return (d: string) => {
    try {
      b64dUzunluk(d, bayt);
      return true;
    } catch {
      return false;
    }
  };
}

function saatDilimiGecerli(d: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: d });
    return true;
  } catch {
    return false;
  }
}

const KokSemasi = z.string().refine((d) => {
  if (/^\*\.[a-z0-9.-]+$/i.test(d)) return true;
  try {
    const u = new URL(d);
    return u.origin === d && (u.protocol === 'https:' || u.protocol === 'http:');
  } catch {
    return false;
  }
}, 'push kökü geçersiz');

const OrtamSemasi = z.object({
  ROLE_PORT: tamsayi(8787, 0, 65535),
  ROLE_ADRES: metin(),
  ROLE_VERI_DIZINI: metin(),
  ROLE_MAC_ANAHTARI: metin().refine((d) => d === undefined || b64Uzunlukta(32)(d), 'ROLE_MAC_ANAHTARI 32 bayt b64url olmalı'),
  ROLE_GENEL_URL: metin().refine((d) => {
    if (d === undefined) return true;
    try {
      const u = new URL(d);
      return u.protocol === 'https:' || u.protocol === 'http:';
    } catch {
      return false;
    }
  }, 'ROLE_GENEL_URL geçerli bir URL olmalı'),
  ROLE_VAPID_ACIK: metin().refine((d) => d === undefined || b64Uzunlukta(65)(d), 'ROLE_VAPID_ACIK 65 bayt b64url olmalı'),
  ROLE_VAPID_GIZLI: metin().refine((d) => d === undefined || b64Uzunlukta(32)(d), 'ROLE_VAPID_GIZLI 32 bayt b64url olmalı'),
  ROLE_VAPID_KONU: metin().refine((d) => d === undefined || /^(mailto:|https:)/.test(d), 'ROLE_VAPID_KONU mailto: ya da https: olmalı'),
  ROLE_ANTHROPIC_API_KEY: metin(),
  ROLE_GEMINI_API_KEY: metin(),
  ROLE_SORU_SAGLAYICI: z.preprocess(bos, z.enum(['anthropic', 'gemini']).optional()),
  ROLE_SORU_MODEL: metin(),
  ROLE_GUNLUK_TOKEN_TAVANI: tamsayi(100_000, 0, 1_000_000_000),
  ROLE_SORU_CIKTI_TAVANI: tamsayi(1024, 1, 64_000),
  ROLE_SORU_SAATLIK: tamsayi(30, 0, 10_000),
  ROLE_SAAT_DILIMI: metin().refine((d) => d === undefined || saatDilimiGecerli(d), 'ROLE_SAAT_DILIMI geçersiz'),
  ROLE_PWA_DIZINI: metin(),
  ROLE_PUSH_IZINLI_KOKLER: metin(),
  ROLE_ZARF_EN_BUYUK: tamsayi(ZARF_EN_BUYUK_VARSAYILAN, 1024, 1_000_000),
  ROLE_KUYRUK_EN_COK: tamsayi(1000, 1, 100_000),
  ROLE_GUVENILIR_VEKIL: tamsayi(0, 0, 5),
  ROLE_GELISTIRME: z.preprocess(bos, z.enum(['0', '1']).optional()),
});

/** dist/ içinden çalışırken repo kökündeki PWA çıktısı. */
export function varsayilanPwaDizini(): string {
  return fileURLToPath(new URL('../../../apps/cep/dist', import.meta.url));
}

function vapidAyari(o: z.infer<typeof OrtamSemasi>): VapidAyari | null {
  const { ROLE_VAPID_ACIK: acik, ROLE_VAPID_GIZLI: gizliD, ROLE_VAPID_KONU: konu } = o;
  if (acik === undefined && gizliD === undefined && konu === undefined) return null;
  if (acik === undefined || gizliD === undefined || konu === undefined) {
    throw new AyarHatasi('ROLE_VAPID_ACIK, ROLE_VAPID_GIZLI ve ROLE_VAPID_KONU birlikte verilmeli');
  }
  return { acik, gizliD, konu };
}

function kokleriAyristir(ham: string | undefined): string[] {
  if (ham === undefined) return [...VARSAYILAN_PUSH_KOKLERI];
  const kokler = ham.split(',').map((k) => k.trim()).filter((k) => k.length > 0);
  for (const kok of kokler) {
    if (!KokSemasi.safeParse(kok).success) throw new AyarHatasi(`ROLE_PUSH_IZINLI_KOKLER geçersiz öğe: ${kok}`);
  }
  return kokler;
}

/** Açık seçim kazanır (anahtarı yoksa soru kapalı); yoksa Gemini, sonra Anthropic anahtarı; hiçbiri yoksa null. */
export function soruSaglayiciSec(o: {
  ROLE_SORU_SAGLAYICI?: SoruSaglayici | undefined;
  ROLE_GEMINI_API_KEY?: string | undefined;
  ROLE_ANTHROPIC_API_KEY?: string | undefined;
}): SoruSaglayici | null {
  if (o.ROLE_SORU_SAGLAYICI !== undefined) return o.ROLE_SORU_SAGLAYICI;
  if (o.ROLE_GEMINI_API_KEY !== undefined) return 'gemini';
  if (o.ROLE_ANTHROPIC_API_KEY !== undefined) return 'anthropic';
  return null;
}

/** Ortamı ayrıştırır; geçersizse anlamlı `AyarHatasi` fırlatır (değer içermez). */
export function ayarOku(ortam: Record<string, string | undefined>): RoleAyari {
  const sonuc = OrtamSemasi.safeParse(ortam);
  if (!sonuc.success) {
    const alanlar = sonuc.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new AyarHatasi(`Geçersiz röle ayarı — ${alanlar}`);
  }
  const o = sonuc.data;
  const gelistirme = o.ROLE_GELISTIRME === '1';
  const saglayici = soruSaglayiciSec(o);
  return {
    port: o.ROLE_PORT,
    adres: o.ROLE_ADRES ?? '127.0.0.1',
    veriDizini: o.ROLE_VERI_DIZINI ?? './veri',
    macAnahtari: o.ROLE_MAC_ANAHTARI ?? null,
    genelUrl: o.ROLE_GENEL_URL === undefined ? null : new URL(o.ROLE_GENEL_URL).origin,
    vapid: vapidAyari(o),
    soruSaglayici: saglayici,
    anthropicAnahtari: o.ROLE_ANTHROPIC_API_KEY ?? null,
    geminiAnahtari: o.ROLE_GEMINI_API_KEY ?? null,
    soruModel: o.ROLE_SORU_MODEL ?? SORU_VARSAYILAN_MODEL[saglayici ?? 'anthropic'],
    gunlukTokenTavani: o.ROLE_GUNLUK_TOKEN_TAVANI,
    soruCiktiTavani: o.ROLE_SORU_CIKTI_TAVANI,
    soruSaatlik: o.ROLE_SORU_SAATLIK,
    saatDilimi: o.ROLE_SAAT_DILIMI ?? 'Europe/Istanbul',
    pwaDizini: o.ROLE_PWA_DIZINI ?? varsayilanPwaDizini(),
    pushIzinliKokler: kokleriAyristir(o.ROLE_PUSH_IZINLI_KOKLER),
    zarfEnBuyuk: o.ROLE_ZARF_EN_BUYUK,
    kuyrukEnCok: o.ROLE_KUYRUK_EN_COK,
    guvenilirVekil: o.ROLE_GUVENILIR_VEKIL,
    gelistirme,
  };
}
