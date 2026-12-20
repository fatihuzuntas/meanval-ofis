// `ofis-finans` süreç içi MCP sunucusu (spike S15): her koşuya yeni `createSdkMcpServer` örneği (paylaşılan örnek
// ikinci koşuda sessizce kaybolur). SDK burada içe aktarılmaz: kurucu tembel `import()` ile dışarıdan gelir.
// Araç süresi bilinçli uzun: hız sınırında 60 sn × 3 bekleme ve zincir yazımları sığmalı.
import type { createSdkMcpServer, McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import { okumaAraclari, type FinansAraci } from './araclar.js';
import type { YazimKuyrugu } from './hiz.js';
import type { FinansKosu, FinansServisleri } from './tipler.js';
import { yazimAraclari } from './yazimAraclari.js';

export { FINANS_TALIMATI } from './talimat.js';
export { FINANS_DOGRUDAN_YAZIM, KOSU_YAZIM_TAVANI } from './yazim.js';
export { YazimKuyrugu } from './hiz.js';
export { ARAC_ADLARI as FINANS_ARAC_ADLARI } from './semalar.js';
export type { FinansAraci } from './araclar.js';
export type { FinansKosu, FinansServisleri } from './tipler.js';

export const FINANS_MCP_ADI = 'ofis-finans';
export const FINANS_ARAC_ZAMAN_ASIMI_MS = 600_000;

export type SdkMcpKurucu = typeof createSdkMcpServer;

/** Salt okunur koşu (erişim `tam` değil) yazım araçlarını hiç görmez. */
export function finansAraclari(s: FinansServisleri, kosu: FinansKosu, kuyruk: YazimKuyrugu): FinansAraci[] {
  return [...okumaAraclari(s, kosu), ...(kosu.yazabilir ? yazimAraclari(s, kosu, kuyruk) : [])];
}

export function finansMcpKur(kurucu: SdkMcpKurucu, araclar: readonly FinansAraci[]): Record<string, McpSdkServerConfigWithInstance> {
  return {
    [FINANS_MCP_ADI]: kurucu({
      name: FINANS_MCP_ADI, version: '1.0.0', timeout: FINANS_ARAC_ZAMAN_ASIMI_MS, alwaysLoad: true,
      tools: araclar.map((a) => ({
        name: a.ad, description: a.aciklama, inputSchema: a.sekil,
        annotations: { readOnlyHint: !a.yazar, destructiveHint: a.ad === 'odeme_sil' },
        handler: (girdi: unknown) => a.calistir(girdi),
      })),
    }),
  };
}
