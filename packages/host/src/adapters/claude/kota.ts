import type { KosuOlayiGovdesi } from '@ofis/contracts';
import { metin, nesne, sayi } from './alanlar.js';

type KotaOlayi = Extract<KosuOlayiGovdesi, { type: 'rate_limit' }>;

function kotaDurumu(deger: unknown): KotaOlayi['status'] | undefined {
  if (deger === 'allowed' || deger === 'allowed_warning' || deger === 'rejected') return deger;
  return undefined;
}

function pencere(window: string, bilgi: Record<string, unknown> | undefined): KotaOlayi | undefined {
  const status = kotaDurumu(bilgi?.status);
  if (status === undefined) return undefined;
  const utilization = sayi(bilgi?.utilization);
  const resetsAt = sayi(bilgi?.resetsAt);
  return {
    type: 'rate_limit', status, window,
    ...(utilization === undefined ? {} : { utilization }),
    ...(resetsAt === undefined ? {} : { resetsAt }),
  };
}

export function claudeKota(deger: unknown): { olaylar: KotaOlayi[]; etkin?: KotaOlayi } {
  const bilgi = nesne(deger);
  const anaPencere = metin(bilgi?.rateLimitType) ?? 'bilinmiyor';
  const pencereler = new Map<string, KotaOlayi>();
  for (const [ad, ham] of Object.entries(nesne(bilgi?.unifiedWindows) ?? {})) {
    const olay = pencere(ad, nesne(ham));
    if (ad && olay) pencereler.set(ad, olay);
  }
  const ana = pencere(anaPencere, bilgi);
  if (ana) pencereler.set(anaPencere, { ...pencereler.get(anaPencere), ...ana });

  const olaylar = [...pencereler.values()];
  const etkin = (ana && pencereler.get(anaPencere))
    ?? olaylar.find(o => o.status === 'rejected')
    ?? olaylar.find(o => o.status === 'allowed_warning')
    ?? olaylar[0];
  return { olaylar, ...(etkin === undefined ? {} : { etkin }) };
}
