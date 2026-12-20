// AI rutinleri ve telafi sözleşmesi (plan §11.4, §16 M11): telafi kartı kararı (`rutin.calistir|atla`),
// liste ve `rutin.tetik` olay yükü. Yük yalnız kimlik + durum + zaman taşır; istem metni yoktur.
import { z } from 'zod';

const OfisKimligi = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).max(200);

/** Rutin RPC'lerinin özel hata kodları. */
export const RUTIN_HATA_KODLARI = {
  rutinYok: 'rutin_yok',
  rutinKapali: 'rutin_kapali',
  telafiYok: 'telafi_yok',
  /** Rutinin günlük tetik tavanı doldu. */
  rutinTavan: 'rutin_tavan',
} as const;

export const RutinKararParamsSemasi = z.strictObject({
  rutinId: OfisKimligi,
  /** Telafi kartının planlanan tetik anı (epoch ms; kartta gösterilen). */
  zaman: z.int().positive(),
});
export type RutinKararParams = z.infer<typeof RutinKararParamsSemasi>;
export const RutinCalistirParamsSemasi = RutinKararParamsSemasi;
export const RutinAtlaParamsSemasi = RutinKararParamsSemasi;

export const RutinSonucuSemasi = z.strictObject({
  rutinId: OfisKimligi,
  zaman: z.int().positive(),
  durum: z.enum(['calisti', 'atlandi']),
  gorevId: z.string().min(1).max(200).optional(),
});
export type RutinSonucu = z.infer<typeof RutinSonucuSemasi>;

export const RutinListeParamsSemasi = z.strictObject({});

/** Rutinin görev başlatmış son kaydının kalıcı özeti: yalnız zaman, görev durumu, çıktı sayısı. */
export const RutinSonIsSemasi = z.strictObject({
  zaman: z.int().nonnegative(),
  durum: z.enum(['planlaniyor', 'plan_bekliyor', 'suruyor', 'bitti', 'hata', 'iptal']),
  ciktiSayisi: z.int().nonnegative(),
});
export type RutinSonIs = z.infer<typeof RutinSonIsSemasi>;

export const RutinKartiSemasi = z.strictObject({
  rutinId: OfisKimligi,
  calisanId: OfisKimligi,
  /** Projeli rol rutininin çalıştığı proje. */
  projeId: OfisKimligi.optional(),
  her: z.enum(['gun', 'hafta', 'ay']),
  saat: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** hafta: 0=Pazar … 6=Cumartesi; ay: 1-31 (host varsayılanı uygulanmış). Eski host göndermez. */
  gunu: z.int().min(0).max(31).optional(),
  /** Günlük rutinde her N günde bir. */
  aralikGun: z.int().min(2).max(30).optional(),
  etkin: z.boolean(),
  /** Rutinin kabul ölçütü (ofis.yaml, 1-500 karakter); tanımsızsa ve eski hostta yok. */
  kabulOlcutu: z.string().trim().min(1).max(500).optional(),
  /** Kapalıysa neden: ofis.yaml'da açılmamış ya da projesiz bağlanmış projeli rol çalışanı (proje seçimi ister). */
  kapaliNedeni: z.enum(['ayarda_kapali', 'proje_secimi']).optional(),
  telafi: z.enum(['sor', 'calistir', 'atla']),
  /** Bir sonraki planlı tetik (etkin değilse null). */
  sonraki: z.number().nullable(),
  /** Karar bekleyen tek telafi kaydının tetik anı. */
  bekleyenZaman: z.number().nullable(),
  /** Son başlatılan iş özeti; hiç iş başlatmamışsa ve eski hostta yok. */
  sonIs: RutinSonIsSemasi.optional(),
});
export type RutinKarti = z.infer<typeof RutinKartiSemasi>;

export const RutinListeSonucuSemasi = z.strictObject({ rutinler: z.array(RutinKartiSemasi) });
export type RutinListeSonucu = z.infer<typeof RutinListeSonucuSemasi>;

/** `rutin.tetik` olay yükü (`type` ve `ts` ayrıca olay tabanındadır). */
export const RutinTetikYukuSemasi = z.strictObject({
  rutinId: OfisKimligi,
  calisanId: OfisKimligi,
  zaman: z.int().positive(),
  durum: z.enum(['bekliyor', 'calisti', 'atlandi']),
  /** Atlanma/ bekleme nedeni: telafi, kapi kodu (ofis_dur, gunluk_tavan …), rutin_tavan, hata, kullanici. */
  neden: z.string().max(64).optional(),
  gorevId: z.string().max(200).optional(),
});
export type RutinTetikYuku = z.infer<typeof RutinTetikYukuSemasi>;
