// MCP envanteri + sıfır token yoklaması (S9). Yapılandırmaya yazmaz, sağlayıcı CLI çalıştırmaz,
// araç çağrısı yapmaz; yalnız stdio sunucuları initialize/tools/list ile yoklar.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { argvMaskele, urlOrigin, yazmaYetenekliMi } from './maske.js';
import { genisletilmemisMi, komutAdi, yapilandirmalariTopla } from './okuyucu.js';
import { varsayilanPsOku } from './surec.js';
import { sunucuYokla, type YoklayiciBaglami } from './yoklayici.js';
import {
  SAGLAYICI_CLI_ADLARI,
  type EnvanterSecenekleri,
  type HamSunucu,
  type MCPEnvanterIstegi,
  type MCPEnvanterSonucu,
  type MCPKaydi,
  type MCPYoklamaSonucu,
} from './tipler.js';

export * from './tipler.js';
export { argvMaskele, hataKisalt, urlOrigin } from './maske.js';
export { bekleyenGruplariOldur } from './surec.js';

export const VARSAYILAN_ZAMAN_ASIMI_MS = 15_000;
export const EN_COK_ZAMAN_ASIMI_MS = 60_000;
export const VARSAYILAN_ES_ZAMANLI = 3;
const EN_COK_ES_ZAMANLI = 8;

function atlandi(neden: string): MCPYoklamaSonucu {
  return { durum: 'atlandi', neden, artikSurec: 0 };
}

export async function mcpEnvanterYokla(
  istek: MCPEnvanterIstegi,
  secenekler: EnvanterSecenekleri = {},
): Promise<MCPEnvanterSonucu> {
  const home = secenekler.home ?? homedir();
  const zamanAsimiMs = Math.min(Math.max(1, istek.zamanAsimiMs ?? VARSAYILAN_ZAMAN_ASIMI_MS), EN_COK_ZAMAN_ASIMI_MS);
  const esZamanli = Math.min(Math.max(1, Math.trunc(istek.esZamanli ?? VARSAYILAN_ES_ZAMANLI)), EN_COK_ES_ZAMANLI);
  const filtre = istek.sunucuFiltre === undefined ? null : new Set(istek.sunucuFiltre);
  let cliSayaci = 0;
  const baglam: YoklayiciBaglami = {
    zamanAsimiMs,
    kaynakListele: istek.kaynakListele === true,
    deneme: home,
    home,
    artikBeklemeMs: secenekler.artikBeklemeMs ?? 400,
    spawnFn: secenekler.surecBaslat ?? spawn,
    psOku: secenekler.psOku ?? varsayilanPsOku,
    baslatildi: (komut) => {
      if (SAGLAYICI_CLI_ADLARI.has(komut)) cliSayaci += 1;
    },
  };

  const hamlar = (await yapilandirmalariTopla({
    kaynaklar: istek.kaynaklar,
    projeDizinleri: istek.projeDizinleri ?? [],
    home,
  })).filter((h) => filtre === null || filtre.has(h.ad));

  const sonuclar: MCPYoklamaSonucu[] = new Array<MCPYoklamaSonucu>(hamlar.length);
  const yokla = async (h: HamSunucu): Promise<MCPYoklamaSonucu> => {
    if (h.tasiyici !== 'stdio') return atlandi('uzak (http/sse): bağlanılmadı');
    if (h.devreDisi) return atlandi('yapılandırmada devre dışı');
    if (!istek.yokla) return atlandi('yoklama kapalı (yalnız envanter)');
    return sunucuYokla(h, baglam);
  };
  let sira = 0;
  const isci = async (): Promise<void> => {
    for (;;) {
      const i = sira++;
      const h = hamlar[i];
      if (h === undefined) return;
      sonuclar[i] = await yokla(h);
    }
  };
  await Promise.all(Array.from({ length: Math.min(esZamanli, hamlar.length) }, isci));

  const kayitlar = hamlar.map((h, i): MCPKaydi => {
    const y = sonuclar[i] ?? atlandi('yoklanmadı');
    return {
      saglayici: h.saglayici,
      kaynak: h.kaynak,
      ad: h.ad,
      tasiyici: h.tasiyici,
      komut: komutAdi(h),
      argvMaskeli: argvMaskele(h.args, home),
      host: h.url === null ? null : urlOrigin(h.url),
      envAnahtarlari: Object.keys(h.envDegerleri),
      baslikAnahtarlari: h.baslikAnahtarlari,
      genisletilmemisDegisken: genisletilmemisMi(h),
      devreDisi: h.devreDisi,
      yazmaYetenekli: yazmaYetenekliMi(y.toolAdlari ?? []),
      yoklama: y,
    };
  });
  return { zaman: Date.now(), kayitlar, saglayiciCliBaslatildi: cliSayaci };
}
