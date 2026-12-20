// Masaüstü görevleri telefonda (Faz 5): durdurma (tel → mac), görev listesi ve kota özeti (mac → tel).
// Mac → tel türleri bayrak arkasında gönderilir: eski Cep bilinmeyen türü reddeder.
// yukler.ts buradan alır; tersi yok (döngü olmasın).
import { z } from 'zod';
import { IS_YANIT_SINIRI, IsSorusuSemasi } from './isYanit.js';
import { Kimlik22Semasi, OfisIdSemasi } from './kimlik.js';

const Tam = z.int().nonnegative();
const Metin = (en: number) => z.string().max(en);
const GorevId = z.string().min(1).max(64);

export const IS_ASAMALARI = [
  'alindi', 'planlandi', 'plan_bekliyor', 'calisiyor', 'onay_bekliyor', 'bitti', 'hata', 'iptal',
] as const;
export const IsAsamasiSemasi = z.enum(IS_ASAMALARI);

/**
 * Görevi durdurur; `metin` varsa durdur ve yönlendir. `kosul` (terminal "Kes ve işlet"): Cep'in gördüğü tur (en
 * eski açık aracın başlangıcı, döngü); Mac tur değiştiyse kesmez. Eski Mac bu alanı tanımaz (önce Mac yayınlanır).
 */
export const IsDurdurYukuSemasi = z.strictObject({
  tur: z.literal('is.durdur'),
  islemId: Kimlik22Semasi,
  gorevId: GorevId,
  metin: z.string().trim().min(1).max(IS_YANIT_SINIRI).optional(),
  kosul: z.strictObject({ acikArac: Tam.optional(), dongu: z.literal(true).optional() })
    .refine((k) => k.acikArac !== undefined || k.dongu !== undefined, 'boş koşul').optional(),
});

/** Masaüstü görev satırı; `gizli` (hassas ya da kayıt modu) satır içeriksiz gider. */
export const MasaIsiSemasi = z.strictObject({
  gorevId: GorevId,
  asama: IsAsamasiSemasi,
  gizli: z.boolean(),
  baslik: Metin(200).optional(),
  projeId: OfisIdSemasi.optional(),
  adimlar: z.array(z.strictObject({ calisanId: OfisIdSemasi, durum: Metin(40) })).max(20).optional(),
  olusturuldu: Tam,
  guncellendi: Tam,
  ozet: Metin(1000).optional(),
  soru: IsSorusuSemasi.optional(),
});

export const TERMINAL_IS_DURUMLARI = ['calisiyor', 'onayBekliyor', 'yanitBekliyor', 'bitti', 'kesildi'] as const;
export const TerminalIsDurumuSemasi = z.enum(TERMINAL_IS_DURUMLARI);
export const TERMINAL_SATIR_EN_COK = 10;
const TERM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TerminalIdSemasi = z.string().regex(TERM_ID);
export const TERMINAL_SIRADA_EN_COK = 9;
export const TERMINAL_ARAC_AD_EN_COK = 40;
const MESGUL_ALANLARI = ['sonOlay', 'acikArac', 'sirada', 'dongu', 'teslimSorunu'] as const;

/** Gömülü Claude terminali satırı: içeriksiz. `gizli` (kayıt modu) satırda hedefTur/projeId yok, uzaktan false. */
export const TerminalIsiSemasi = z.strictObject({
  termId: TerminalIdSemasi,
  durum: TerminalIsDurumuSemasi,
  gizli: z.boolean(),
  hedefTur: z.enum(['proje', 'kisisel']).optional(),
  projeId: OfisIdSemasi.optional(),
  uzaktan: z.boolean(),
  // Remote Control oturum adresi (TERMINAL_AYRINTI_GONDER arkasında; yalnız canlı, gizli olmayan satırda).
  adres: z.string().regex(/^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{8,64}$/).optional(),
  olusturuldu: Tam,
  guncellendi: Tam,
  // Meşgul alanları (TERMINAL_MESGUL_GONDER arkasında; yalnız canlı, gizli olmayan satırda).
  sonOlay: Tam.optional(),
  acikArac: z.strictObject({ ad: z.string().min(1).max(TERMINAL_ARAC_AD_EN_COK), baslangic: Tam }).optional(),
  sirada: z.int().min(1).max(TERMINAL_SIRADA_EN_COK).optional(),
  dongu: z.literal(true).optional(),
  teslimSorunu: z.literal(true).optional(),
}).superRefine((t, ctx) => {
  const mesgul = MESGUL_ALANLARI.some((a) => t[a] !== undefined);
  if (t.gizli && mesgul) ctx.addIssue({ code: 'custom', message: 'gizli satırda meşgul alanı yok' });
  if ((t.durum === 'bitti' || t.durum === 'kesildi') && mesgul) ctx.addIssue({ code: 'custom', message: 'biten satırda meşgul alanı yok' });
  if (t.gizli && (t.hedefTur !== undefined || t.projeId !== undefined || t.uzaktan)) {
    ctx.addIssue({ code: 'custom', message: 'gizli satır içeriksiz olmalı' });
  }
  if (t.gizli && t.adres !== undefined) ctx.addIssue({ code: 'custom', message: 'gizli satırda adres yok' });
  if ((t.durum === 'bitti' || t.durum === 'kesildi') && t.adres !== undefined) ctx.addIssue({ code: 'custom', message: 'biten satırda adres yok' });
  if ((t.durum === 'bitti' || t.durum === 'kesildi') && t.uzaktan) ctx.addIssue({ code: 'custom', message: 'biten satırda uzaktan yok' });
  if (t.projeId !== undefined && t.hedefTur !== 'proje') ctx.addIssue({ code: 'custom', message: 'projeId yalnız proje hedefinde' });
});

export const IsListeYukuSemasi = z.strictObject({
  tur: z.literal('is.liste'),
  modRev: Tam,
  rev: Tam,
  isler: z.array(MasaIsiSemasi).max(30),
  // Bayrak arkasında (TERMINAL_CEP_GONDER): eski Cep bu anahtarı tanımaz.
  terminaller: z.array(TerminalIsiSemasi).max(TERMINAL_SATIR_EN_COK).optional(),
});

/** Kota penceresi; hesap etiketi telefona gitmez, `id` opak sıradır (`claude-1`). */
export const KotaPenceresiSemasi = z.strictObject({
  ad: Metin(64),
  kullanim: z.number().nonnegative().nullable(),
  sifirlanma: z.int().nullable(),
  grup: Metin(64).optional(),
});

export const KotaHesabiSemasi = z.strictObject({
  id: z.string().min(1).max(64),
  saglayici: z.enum(['claude', 'codex', 'agy']),
  saglik: Metin(40),
  limitBitis: z.int().nullable(),
  bayat: z.boolean(),
  pencereler: z.array(KotaPenceresiSemasi).max(12),
});

export const KotaOzetYukuSemasi = z.strictObject({
  tur: z.literal('kota.ozet'),
  modRev: Tam,
  rev: Tam,
  guncellendi: Tam,
  hesaplar: z.array(KotaHesabiSemasi).max(20),
});

export type IsDurdurYuku = z.infer<typeof IsDurdurYukuSemasi>;
export type MasaIsi = z.infer<typeof MasaIsiSemasi>;
export type IsListeYuku = z.infer<typeof IsListeYukuSemasi>;
export type TerminalIsi = z.infer<typeof TerminalIsiSemasi>;
export type TerminalIsDurumu = z.infer<typeof TerminalIsDurumuSemasi>;
export type KotaOzetYuku = z.infer<typeof KotaOzetYukuSemasi>;
