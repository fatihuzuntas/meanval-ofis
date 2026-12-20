// Röle HTTP gövde şemaları (mobil-uygulama §8) ve push düz metni (§9).
import { z } from 'zod';
import { RoleHataKoduSemasi } from './hatalar.js';
import { Kimlik22Semasi } from './kimlik.js';
import { ONERILEN_IS_ONEKI } from './soru.js';
import { PushUcDurumuSemasi, TESLIM_EN_COK } from './ws.js';
import { ZarfSemasi } from './zarf.js';
import { PushUcSemasi } from './yukler.js';

const Tam = z.int().nonnegative();

export const ROLE_YOLLARI = {
  saglik: '/v1/saglik',
  vapid: '/v1/vapid',
  eslemeKatil: '/v1/esleme/katil',
  eslemeDurum: '/v1/esleme/durum',
  zarf: '/v1/zarf',
  zarflar: '/v1/zarflar',
  teslim: '/v1/teslim',
  pushAbone: '/v1/push/abone',
  pushErtele: '/v1/push/ertele',
  durum: '/v1/durum',
  soru: '/v1/soru',
  soruButce: '/v1/soru/butce',
  ws: '/v1/ws',
} as const;

export const HataGovdesiSemasi = z.strictObject({
  hata: z.strictObject({ kod: RoleHataKoduSemasi, mesaj: z.string().max(500) }),
});
export type HataGovdesi = z.infer<typeof HataGovdesiSemasi>;

export const SaglikYanitiSemasi = z.strictObject({ tamam: z.literal(true), surum: z.literal(1) });
export const VapidYanitiSemasi = z.strictObject({ acikAnahtar: z.string().length(87).regex(/^[A-Za-z0-9_-]+$/) });
export const EslemeKatilYanitiSemasi = z.strictObject({ durum: z.literal('bekliyor') });
export const EslemeDurumSorgusuSemasi = z.strictObject({ eslemeId: Kimlik22Semasi });
export const EslemeDurumYanitiSemasi = z.strictObject({
  durum: z.enum(['bekliyor', 'etkin', 'reddedildi', 'suresi_doldu']),
});
export const ZarfGonderYanitiSemasi = z.strictObject({ alindi: Kimlik22Semasi });
export const ZARFLAR_EN_COK = 100;
export const ZarflarYanitiSemasi = z.strictObject({ zarflar: z.array(ZarfSemasi).max(ZARFLAR_EN_COK), kalan: Tam });
export const TeslimIstegiSemasi = z.strictObject({ idler: z.array(Kimlik22Semasi).min(1).max(TESLIM_EN_COK) });
export const TamamYanitiSemasi = z.strictObject({ tamam: z.literal(true) });
export const PushAboneIstegiSemasi = z.strictObject({ endpoint: PushUcSemasi });
export const PushErteleIstegiSemasi = z.strictObject({ pushId: Kimlik22Semasi });
export const PushErteleYanitiSemasi = z.strictObject({ yeniZaman: Tam, kalanHak: Tam });
export const RoleDurumYanitiSemasi = z.strictObject({
  macCevrimici: z.boolean(),
  macSonGorulme: Tam.nullable(),
  bekleyenTm: Tam,
  bekleyenMt: Tam,
  pushPlaniBitis: Tam.nullable(),
  pushDurumu: PushUcDurumuSemasi,
});

// ---- Soru (istek şemaları ve sistem istemi: soru.ts) ----
export const SORU_OLAYLARI = ['kaynak', 'parca', 'bitti', 'hata'] as const;
export const SoruParcaVerisiSemasi = z.strictObject({ metin: z.string() });
export const SoruBittiVerisiSemasi = z.strictObject({ girdi: Tam, cikti: Tam, kalan: Tam, yenilenme: Tam });
export const SoruHataVerisiSemasi = z.strictObject({ kod: RoleHataKoduSemasi });
export const SoruButceYanitiSemasi = z.strictObject({
  etkin: z.boolean(),
  tavan: Tam,
  kullanilan: Tam,
  kalan: Tam,
  yenilenme: Tam,
  saatlikKalan: Tam,
});

/** Yanıtın son satırındaki "ÖNERİLEN İŞ: ..." önerisini ayırır. */
export function onerilenIsAyir(metin: string): { govde: string; onerilenIs: string | null } {
  const satirlar = metin.trimEnd().split('\n');
  const son = satirlar.at(-1)?.trim() ?? '';
  if (!son.startsWith(ONERILEN_IS_ONEKI)) return { govde: metin, onerilenIs: null };
  const is = son.slice(ONERILEN_IS_ONEKI.length).trim();
  return { govde: satirlar.slice(0, -1).join('\n').trimEnd(), onerilenIs: is.length > 0 ? is.slice(0, 20000) : null };
}

// ---- Push düz metni (telefonda tarayıcı çözer; başlık/gövde her zaman nötr) ----
export const PUSH_DUZ_METIN_EN_COK = 3993;
export const PushDuzMetinSemasi = z.strictObject({
  v: z.literal(1),
  pushId: Kimlik22Semasi,
  tur: z.enum(['ilac', 'takvim', 'vade', 'is', 'onay', 'deneme']),
  baslik: z.string().max(60),
  govde: z.string().max(120),
  etiket: z.string().max(64),
  zaman: Tam,
  fireId: z.uuid().optional(),
  tabanRevizyon: z.int().min(1).optional(),
  eylemler: z.array(z.enum(['aldim', 'ertele'])).max(2).optional(),
});
export type PushDuzMetin = z.infer<typeof PushDuzMetinSemasi>;
