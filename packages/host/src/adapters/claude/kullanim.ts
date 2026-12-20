import type { KosuOlayiGovdesi, KrediDurumu } from '@ofis/contracts';
import { dizi, metin, nesne, sayi } from './alanlar.js';

type KullanimOlayi = Extract<KosuOlayiGovdesi, { type: 'usage' }>;

function token(deger: unknown): number | undefined {
  const n = sayi(deger);
  return n !== undefined && Number.isSafeInteger(n) ? n : undefined;
}

export function kullanimAyristir(m: Record<string, unknown>): KullanimOlayi | undefined {
  const fark = nesne(m.model_usage_since_last_result);
  const modeller = Object.values(fark ?? nesne(m.modelUsage) ?? {}).flatMap(deger => {
    const model = nesne(deger);
    return model && token(model.inputTokens) !== undefined && token(model.outputTokens) !== undefined ? [model] : [];
  });
  const toplam = (alan: string) => modeller.reduce((biriken, x) => biriken + (token(x[alan]) ?? 0), 0);
  const ana = nesne(m.usage);
  const modelVerisiVar = modeller.length > 0;
  const giris = token(modelVerisiVar ? toplam('inputTokens') : ana?.input_tokens);
  const cikis = token(modelVerisiVar ? toplam('outputTokens') : ana?.output_tokens);
  const yazilan = token(modelVerisiVar ? toplam('cacheCreationInputTokens') : ana?.cache_creation_input_tokens);
  const okunan = token(modelVerisiVar ? toplam('cacheReadInputTokens') : ana?.cache_read_input_tokens);
  const cache = yazilan === undefined && okunan === undefined ? undefined : token((yazilan ?? 0) + (okunan ?? 0));

  // Resume'da SDK toplamı önceki oturum maliyetini de içerir. Fark alanı varsa (boş olsa bile: /context, /usage gibi
  // yerel komut) maliyet farktır; toplama yalnız alan hiç yokken düşülür.
  const modelMaliyetleri = modeller.map(x => sayi(x.costUSD));
  const farkMaliyeti = fark === undefined ? undefined
    : !modelVerisiVar ? 0
    : modelMaliyetleri.every(x => x !== undefined)
      ? sayi(modelMaliyetleri.reduce<number>((biriken, x) => biriken + (x ?? 0), 0))
      : undefined;
  const costUsd = farkMaliyeti ?? sayi(m.total_cost_usd);
  if (giris === undefined && cikis === undefined && cache === undefined && costUsd === undefined) return undefined;
  return {
    type: 'usage', in: giris ?? 0, out: cikis ?? 0,
    ...(cache === undefined ? {} : { cache }),
    ...(costUsd === undefined ? {} : { costUsd }),
  };
}

/** Result token kullanımı tur farkı mı (`model_usage_since_last_result`)? Değilse SDK toplamı koşu boyunca kümülatiftir. */
export function farkTabanliMi(m: Record<string, unknown>): boolean {
  return nesne(m.model_usage_since_last_result) !== undefined;
}

/** Maliyet tur farkından mı geldi? Fark alanında `costUSD` eksikse `kullanimAyristir` kümülatif `total_cost_usd`'ye düşer. */
export function maliyetFarkMi(m: Record<string, unknown>): boolean {
  const fark = nesne(m.model_usage_since_last_result);
  if (fark === undefined) return false;
  const modeller = Object.values(fark).map(nesne)
    .filter(x => x !== undefined && token(x.inputTokens) !== undefined && token(x.outputTokens) !== undefined);
  return modeller.every(x => sayi(x?.costUSD) !== undefined);
}

/** Çok turlu koşunun kümülatif kullanımı: fark tabanlı alan eklenir, kümülatif alanda son değer alınır. */
export function kullanimBirlestir(
  onceki: KullanimOlayi | undefined, tur: KullanimOlayi, tokenFark: boolean, maliyetFark = tokenFark,
): KullanimOlayi {
  if (onceki === undefined) return tur;
  const topla = (a: number | undefined, b: number | undefined) => a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
  const cache = tokenFark ? topla(onceki.cache, tur.cache) : tur.cache;
  const costUsd = maliyetFark ? topla(onceki.costUsd, tur.costUsd) : tur.costUsd;
  return {
    type: 'usage', in: tokenFark ? onceki.in + tur.in : tur.in, out: tokenFark ? onceki.out + tur.out : tur.out,
    ...(cache === undefined ? {} : { cache }),
    ...(costUsd === undefined ? {} : { costUsd }),
  };
}

// Control `get_usage` yanıtından kota pencereleri ve ek kullanım. Yalnız sayılar ve model etiketi alınır; hesap adı,
// e-posta, abonelik türü ya da oturum maliyeti okunmaz. Biçim bozuksa boş liste döner (kota bilinmiyor kalır).
export interface KullanimPenceresi {
  ad: string;
  /** 0..1; bilinmiyorsa null. */
  kullanim: number | null;
  /** ms; bilinmiyorsa null. */
  sifirlanma: number | null;
  /** Model etiketi (model bazlı 7g penceresi). */
  grup?: string;
}

const SABIT_PENCERELER = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet'] as const;
const EN_FAZLA_PENCERE = 16;
const AD_SINIRI = 64;

function pencere(ad: string, ham: unknown): KullanimPenceresi | undefined {
  const p = nesne(ham);
  if (p === undefined) return undefined;
  const yuzde = sayi(p['utilization']);
  const zaman = metin(p['resets_at']);
  const ms = zaman === undefined ? Number.NaN : Date.parse(zaman);
  if (yuzde === undefined && Number.isNaN(ms)) return undefined;
  return {
    ad,
    kullanim: yuzde === undefined ? null : Math.min(1, yuzde / 100),
    sifirlanma: Number.isNaN(ms) ? null : ms,
  };
}

/** `rate_limits_available !== true` ise boş; aksi halde 5s/7g ve model bazlı 7g pencereleri. */
export function kullanimPencereleri(ham: unknown): KullanimPenceresi[] {
  const yanit = nesne(ham);
  if (yanit?.['rate_limits_available'] !== true) return [];
  const limitler = nesne(yanit['rate_limits']);
  if (limitler === undefined) return [];
  const sonuc: KullanimPenceresi[] = [];
  for (const ad of SABIT_PENCERELER) {
    const p = pencere(ad, limitler[ad]);
    if (p !== undefined) sonuc.push(p);
  }
  for (const m of dizi(limitler['model_scoped'])) {
    // Ad, saklanan kotayı okuyan simdi.durum süzgecinin karakter kümesine indirgenir.
    const model = metin(nesne(m)?.['display_name'])?.replace(/[^A-Za-z0-9_. -]/g, '').trim();
    if (model === undefined || model === '') continue;
    const p = pencere(`seven_day_model:${model}`.slice(0, AD_SINIRI), m);
    if (p !== undefined && !sonuc.some((x) => x.ad === p.ad)) sonuc.push({ ...p, grup: model.slice(0, AD_SINIRI) });
  }
  return sonuc.slice(0, EN_FAZLA_PENCERE);
}

/** `rate_limits.extra_usage` → kredi durumu; yoksa undefined. Harcanan tutar birimi belirsiz olduğu için alınmaz. */
export function kullanimKredisi(ham: unknown): KrediDurumu | undefined {
  const yanit = nesne(ham);
  if (yanit?.['rate_limits_available'] !== true) return undefined;
  const ek = nesne(nesne(yanit['rate_limits'])?.['extra_usage']);
  if (ek === undefined) return undefined;
  const yuzde = sayi(ek['utilization']);
  const etkin = ek['is_enabled'];
  const neden = metin(ek['disabled_reason']);
  return {
    etkin: typeof etkin === 'boolean' ? etkin : null,
    bakiye: null,
    kullanim: yuzde === undefined ? null : Math.max(0, Math.min(1, yuzde / 100)),
    sinirsiz: false,
    // Yalnız kısa neden kodu; biçim dışı değer alınmaz.
    kapaliNedeni: neden !== undefined && /^[a-z0-9_]{1,40}$/.test(neden) ? neden : null,
  };
}
