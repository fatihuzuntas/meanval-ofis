// Takvim modülünün iç tipleri ve gün hesabı. Kaynaktan bağımsız normalize olay/görev biçimi.
import type { TakvimIcerik, TakvimKaynakDurumu, TakvimKaynakTuru, TakvimSinif, TakvimTelegramGorunumu } from '@ofis/contracts';
import { z } from 'zod';
import type { Db } from '../../db.js';
import { gunlukOzetAni } from '../../zamanlayici/gunluk.js';

export const GUN_MS = 86_400_000;
const GUN = /^\d{4}-\d{2}-\d{2}$/;

/** Kasa erişimi: kasa.ts kendi AES-GCM anahtarıyla verir (AAD = tablo + 'veri_enc' + satır kimliği). */
export type TakvimTablosu = 'calendar_source' | 'calendar_event' | 'calendar_task' | 'google_baglanti_hesap';
export interface TakvimKasaErisimi {
  db: Db;
  sifrele(tablo: TakvimTablosu, id: string, veri: unknown): Uint8Array;
  coz<T>(tablo: TakvimTablosu, id: string, blob: Uint8Array, sema: z.ZodType<T>): T;
}

export interface OlayGirdisi {
  extId: string;
  /** Tekrarlanan/taşınan oluşumun özgün başlangıcı; tekil kayıtta 0 (taşınınca satır değişmez). */
  ozgunBaslangic: number;
  baslangic: number;
  bitis: number;
  tumGun: boolean;
  iptal: boolean;
  baslik: string;
  icalUid?: string;
  /** Tüm-gün: İstanbul günü (bitiş dışlayıcı). */
  baslangicGun?: string;
  bitisGun?: string;
}

export interface GorevGirdisi {
  extId: string;
  vadeGun: string | null;
  vadeAni: number | null;
  baslik: string;
  /** Google görev notu (yalnız şifreli veride). */
  not?: string;
  /** Google'da bugün tamamlandıysa tamamlanma anı; açık görevde yok. */
  tamamlandiAt?: number;
}

export const KaynakVeriSemasi = z.strictObject({
  harici: z.string().min(1),
  ad: z.string(),
  hesap: z.string(),
  syncToken: z.string().optional(),
  tamSenkronAt: z.int().optional(),
});
export type KaynakVeri = z.infer<typeof KaynakVeriSemasi>;

export const OlayVeriSemasi = z.strictObject({
  baslik: z.string(),
  icalUid: z.string().optional(),
  baslangicGun: z.string().regex(GUN).optional(),
  bitisGun: z.string().regex(GUN).optional(),
});
/** Eski satırlar yalnız `baslik` taşır; not ve tamamlanma sonradan eklenen opsiyonel alanlardır (göç yok). */
export const GorevVeriSemasi = z.strictObject({
  baslik: z.string(),
  not: z.string().optional(),
  tamamlandiAt: z.int().nonnegative().optional(),
});

export interface KaynakKaydi {
  id: string;
  tur: TakvimKaynakTuru;
  icerik: TakvimIcerik;
  sinif: TakvimSinif;
  telegramGorunumu: TakvimTelegramGorunumu;
  mantiksalId: string | null;
  durum: TakvimKaynakDurumu;
  sonBasari: number | null;
  baglantiId: string | null;
  veri: KaynakVeri;
}

export interface OlayKaydi extends OlayGirdisi {
  kaynakId: string;
}

export interface GorevKaydi extends GorevGirdisi {
  kaynakId: string;
}

export function gunMu(deger: string): boolean {
  return GUN.test(deger) && !Number.isNaN(Date.parse(`${deger}T00:00:00Z`));
}

/** İstanbul gününün 00:00 anı (tüm-gün kaydı bu ana sabitlenir; gece yarısında önceki güne düşmez). */
export function istanbulGunBasi(gun: string): number {
  return gunlukOzetAni(gun) - 9 * 3_600_000;
}

/** RFC 3339 / ISO 8601 zaman damgası → ms; geçersizse null. */
export function anCoz(metin: string | undefined): number | null {
  if (metin === undefined || !/^\d{4}-\d{2}-\d{2}T/.test(metin)) return null;
  const ms = Date.parse(metin);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}
