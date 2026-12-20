import { EffortSemasi, MODEL_LISTESI_AZAMI, redact, type HesapDurumu, type KrediDurumu } from '@ofis/contracts';
import { dizi, metin, nesne } from './alanlar.js';
import { kullanimKredisi, kullanimPencereleri, type KullanimPenceresi } from './kullanim.js';
import type { ClaudeSorgu } from './sdk.js';
import { sinyalleBekle } from './surec.js';

/** Sıfırlanma zamanı bilinmeyen (ya da gözlemde zaten geçmiş) red kaydının ömrü. */
const KOTA_KAYDI_OMRU_MS = 60 * 60_000;

/** Koşu içi kota kaydı bayat mı: sıfırlanması geçmiş ya da (sıfırlanma bilinmiyorsa) ömrü dolmuş. */
export function kotaKaydiBayat(r: number | undefined, gozlem: number, simdi: number): boolean {
  // Saniye gelebilir (kota.ts `msYap` kuralı); gözlemde zaten geçmiş sıfırlanma bilinmiyor sayılır.
  const resetMs = r === undefined || !Number.isFinite(r) ? null : Math.ceil(r < 1e12 ? r * 1000 : r);
  const gecerli = resetMs !== null && resetMs > gozlem ? resetMs : null;
  return gecerli !== null ? gecerli <= simdi : simdi - gozlem >= KOTA_KAYDI_OMRU_MS;
}

/** SDK `ModelInfo` listesi → `HesapDurumu.modeller` (redakte, kısaltılmış, en çok 32). */
export function modelSecenekleri(ham: unknown): NonNullable<HesapDurumu['modeller']> {
  return dizi(ham).flatMap(x => {
    const m = nesne(x);
    const deger = metin(m?.value);
    if (m === undefined || deger === undefined) return [];
    const aciklama = metin(m.description);
    const effortlar = dizi(m.supportedEffortLevels).flatMap(e => {
      const p = EffortSemasi.safeParse(e);
      return p.success ? [p.data] : [];
    });
    return [{
      deger: kisalt(deger, 128), ad: kisalt(metin(m.displayName) ?? deger, 128),
      ...(aciklama === undefined ? {} : { aciklama: kisalt(aciklama, 500) }),
      ...(effortlar.length === 0 ? {} : { effortlar: [...new Set(effortlar)] }),
    }];
  }).slice(0, MODEL_LISTESI_AZAMI);
}

function kisalt(deger: string, sinir: number): string {
  return redact(deger).slice(0, sinir);
}

/** Token harcamayan `get_usage`; desteklenmez ya da hata verirse boş (yoklama düşmez). */
export async function kotaPencereleri(
  sorgu: ClaudeSorgu, sinyal: AbortSignal,
): Promise<{ pencereler: KullanimPenceresi[]; kredi?: KrediDurumu }> {
  if (sorgu.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET === undefined) return { pencereler: [] };
  try {
    const ham = await sinyalleBekle(
      sorgu.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), sinyal,
    );
    const kredi = kullanimKredisi(ham);
    return { pencereler: kullanimPencereleri(ham), ...(kredi === undefined ? {} : { kredi }) };
  } catch {
    return { pencereler: [] };
  }
}

/** Sorguyu kapatır; hata olsa da abort ile süreç grubu temizliği çalışır. */
export function sorguyuKapat(sorgu: ClaudeSorgu | undefined, ac: AbortController): void {
  try {
    sorgu?.close();
  } catch {
    // Süreç grubu temizliği yine çalışır.
  } finally {
    ac.abort();
  }
}

/** Yoklama girdisi: kullanıcı mesajı göndermeden stdin'i abort'a dek açık tutar. */
export async function* bosGirdi(sinyal: AbortSignal): AsyncGenerator<never> {
  if (sinyal.aborted) return;
  // Initialize sırasında stdin açık kalır, kullanıcı mesajı gönderilmez.
  await new Promise<void>(coz => sinyal.addEventListener('abort', () => coz(), { once: true }));
  yield* [];
}
