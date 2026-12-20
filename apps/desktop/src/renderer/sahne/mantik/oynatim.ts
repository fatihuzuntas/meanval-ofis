// Biten koşunun yeniden oynatımı (plan §12.6, M12): renderer'ın olay tamponundan, salt okunur. Betik yalnız
// sahne yönetmenine verilir; host'a hiçbir şey yazılmaz, yeni olay üretilmez. Three'siz, saf.
import type { KayitliOlay, Olay } from '@ofis/contracts';
import type { DemoSatiri } from '@ofis/sahne-model';

/** Yeniden oynatım hızı (plan §12.6: x1/x8 yalnız yönetmen saatine). */
export const OYNATIM_HIZI = 8;
const BITIS: ReadonlySet<string> = new Set(['done', 'error']);

function alan(o: Olay, ad: string): unknown {
  return (o as Record<string, unknown>)[ad];
}

function metinAlan(o: Olay, ad: string): string | undefined {
  const d = alan(o, ad);
  return typeof d === 'string' && d.length > 0 ? d : undefined;
}

/** Tamponda bitmiş koşular: en son biten önce. */
export function bitenKosular(olaylar: readonly KayitliOlay[]): string[] {
  const sonuc: string[] = [];
  for (let i = olaylar.length - 1; i >= 0; i--) {
    const o = olaylar[i];
    if (!o || !BITIS.has(o.type)) continue;
    const r = metinAlan(o, 'runId');
    if (r !== undefined && !sonuc.includes(r)) sonuc.push(r);
  }
  return sonuc;
}

/**
 * Koşunun betiği: koşu olayları + aynı `runId`'li adım olayları + aynı görevin plan/devir olayları.
 * `t` ilk olaydan saniye; `usage` (token) olayları oynatıma girmez. Olay nesneleri kopyalanır.
 */
export function oynatimBetigi(olaylar: readonly KayitliOlay[], runId: string): DemoSatiri[] {
  const gorevler = new Set<string>();
  for (const o of olaylar) {
    if (metinAlan(o, 'runId') !== runId) continue;
    const g = metinAlan(o, 'gorevId');
    if (g !== undefined) gorevler.add(g);
  }
  const secilen = olaylar.filter((o) => {
    if (o.type === 'usage') return false;
    if (metinAlan(o, 'runId') === runId) return true;
    const g = metinAlan(o, 'gorevId');
    return g !== undefined && gorevler.has(g) && (o.type === 'plan.hazir' || o.type === 'adim.devir');
  });
  const ilk = secilen[0]?.ts ?? 0;
  let onceki = 0;
  return secilen.map((o) => {
    const { id: _id, ...olay } = o;
    void _id;
    // Saat geri gitmez: aynı ya da daha eski damga önceki anla oynar.
    onceki = Math.max(onceki, (o.ts - ilk) / 1000);
    return { t: onceki, olay: structuredClone(olay) as Olay };
  });
}
