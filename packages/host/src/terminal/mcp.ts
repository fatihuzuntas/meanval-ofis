// Gömülü terminalin MCP planı: sorusuz izinli sunucu adları (hesabın .claude.json'u, projenin .mcp.json'u, ofisin
// Coolify sunucuları), yüklenmeyecek eski global Coolify kayıtları ve kosular/<termId>/mcp.json. Her terminal (proje
// ve kişisel) anahtarı olan her paneli alır: projenin paneli `coolify-ofis`, diğerleri `coolify-ofis-<panelId>`
// (projenin paneli ikinci kez eklenmez). mcp.json sırsızdır: token'ı panel başına sarıcı (coolifySarici.ts, hedefi
// gömülü) Keychain'den okur. Eksik panel yalnız kendisi atlanır + log; hiç panel yoksa MCP'siz açılır. Chrome'lu
// kişisel terminal (ilan dahil) hiç Coolify almaz: web sayfasından gelen talimat panel yetkisine ulaşmasın.
// Eski global kayıtla aynı adı taşıyan panel atlanır; eski kayıt engelli kalır (hangi tanımın yükleneceği belirsiz).
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { OfisYaml, TerminalHedef } from '@ofis/contracts';
import { keychainServisAdi } from '../baslat/keychain.js';
import { atomikYaz } from '../ipc/token.js';
import { claudeJsonYolu, eskiCoolifyMcpAdlari } from '../ortamlar/coolify/eskiMcp.js';
import {
  COOLIFY_MCP_ADI, coolifyAnahtarVarKur, coolifyPanelBaglantisi, coolifyPanelMcpAdi, ofisCoolifyMcpMi, projeCoolifyPaneli,
} from '../ortamlar/coolify/mcpSunucu.js';
import { coolifyMcpKomutu, type CoolifyMcpKomutu } from '../ortamlar/coolify/mcpPaketi.js';
import { ozelDizinHazirla } from '../yollar.js';
import { COOLIFY_SIR_ADI, coolifySariciYaz } from './coolifySarici.js';

type StdioSunucu = { type: 'stdio'; command: string; args: string[] };

export interface TerminalMcpPlani { configYolu?: string; izinliAdlar: string[]; engelliAdlar: string[] }
export type TerminalMcpCozucu = (g: {
  termId: string; dizin: string; hedef: TerminalHedef; hesapDizini: string | undefined; kok: string;
  /** Terminal `--chrome` ile açılıyor mu. */
  chrome: boolean;
}) => Promise<TerminalMcpPlani>;

export interface TerminalMcpKurulumu {
  etkin: () => OfisYaml | null;
  gelistirme: boolean;
  log: (s: string) => void;
  /** Panel anahtarı var mı (değer okunmaz); varsayılan coolifyAnahtarVarKur. */
  anahtarVar?: (panelId: string) => Promise<boolean>;
  /** Test dikişleri. */
  komut?: () => CoolifyMcpKomutu | null;
  securityYolu?: string;
  home?: string;
}

export const MCP_JSON_ADI = 'mcp.json';
const AD = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * Chrome terminalde `--chrome` ile ve kalkanın Chrome kuralıyla gelir; sorusuz listeye girmez. Ofisin Coolify
 * adları da taramadan gelmez: yalnız bu terminale gerçekten yazılanlar izinli olur.
 */
const HARIC = new Set(['claude-in-chrome']);
const haricMi = (ad: string): boolean => HARIC.has(ad) || ofisCoolifyMcpMi(ad);

const nesneMi = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function sunucuAdlari(sunucular: unknown): string[] {
  return nesneMi(sunucular) ? Object.keys(sunucular).filter(ad => AD.test(ad) && !haricMi(ad)) : [];
}

/** Dosya yalnız okunur; değerlere bakılmaz, okuma hatası boş liste verir. */
async function jsonOku(yol: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(yol, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Hesabın kullanıcı ve yerel (projects[kok]) kapsamı ile projenin `.mcp.json` sunucu adları. */
async function bilinenAdlar(hesapDizini: string | undefined, kok: string, home: string): Promise<string[]> {
  const hesap = await jsonOku(claudeJsonYolu(hesapDizini, home));
  const projeler = nesneMi(hesap) ? hesap['projects'] : undefined;
  const yerel = nesneMi(projeler) && Object.hasOwn(projeler, kok) ? projeler[kok] : undefined;
  const proje = await jsonOku(join(kok, '.mcp.json'));
  return [
    ...sunucuAdlari(nesneMi(hesap) ? hesap['mcpServers'] : undefined),
    ...sunucuAdlari(nesneMi(yerel) ? yerel['mcpServers'] : undefined),
    ...sunucuAdlari(nesneMi(proje) ? proje['mcpServers'] : undefined),
  ];
}

export function terminalMcpKur(k: TerminalMcpKurulumu): TerminalMcpCozucu {
  const anahtarVar = k.anahtarVar ?? coolifyAnahtarVarKur({ etkin: k.etkin, gelistirme: k.gelistirme });
  const komutAl = k.komut ?? coolifyMcpKomutu;
  const atla = (neden: string): undefined => {
    k.log(`terminal mcp: ${neden}; Coolify MCP'siz açılır`);
    return undefined;
  };
  const panelAtla = (neden: string, panelId: string): void => k.log(`terminal mcp: ${neden} (${panelId}); bu panel MCP'siz`);

  /** Anahtarı olan her panel için sarıcı, en az biri varsa 0600 mcp.json; yolu ve yazılan adlar döner. */
  const coolifyYaz = async (
    dizin: string, hedef: TerminalHedef, eskiAdlar: readonly string[],
  ): Promise<{ yol: string; adlar: string[] } | undefined> => {
    const veri = k.etkin();
    const projePaneli = hedef.tur === 'proje' ? projeCoolifyPaneli(veri, hedef.projeId) : undefined;
    const paneller = [...new Set((veri?.ortamlar?.coolify ?? []).map(p => p.id))];
    let giris: string | null | undefined;
    let hazir = false;
    const sunucular: Record<string, StdioSunucu> = {};
    for (const panelId of paneller) {
      const kendi = panelId === projePaneli;
      const ad = kendi ? COOLIFY_MCP_ADI : coolifyPanelMcpAdi(panelId);
      if (ad === null) { panelAtla('panel kimliği MCP adına uymuyor', panelId); continue; }
      if (eskiAdlar.includes(ad)) { panelAtla(`eski global kayıt aynı adı taşıyor (${ad})`, panelId); continue; }
      const baglanti = coolifyPanelBaglantisi(veri, panelId);
      if (baglanti === null) { panelAtla('panel adresi kullanılamıyor', panelId); continue; }
      if (!await anahtarVar(panelId).catch(() => false)) { panelAtla('panel anahtarı yok', panelId); continue; }
      giris ??= komutAl()?.args[0] ?? null;
      if (giris === null) return atla('coolify-mcp paketi bulunamadı');
      const sirlar = baglanti.sirAdlari
        .map(sir => keychainServisAdi(sir, k.gelistirme))
        .filter((sir): sir is string => sir !== null && COOLIFY_SIR_ADI.test(sir));
      if (sirlar.length === 0) { panelAtla('panel anahtar adı geçersiz', panelId); continue; }
      if (!hazir) {
        await ozelDizinHazirla(dirname(dizin));
        await ozelDizinHazirla(dizin);
        hazir = true;
      }
      let sarici: string;
      try {
        // Projenin paneli tarihsel `coolify-sarici.mjs`, diğerleri `coolify-sarici-<panelId>.mjs`.
        sarici = await coolifySariciYaz(dizin, { giris, url: baglanti.url, sirlar, ...kendi ? {} : { panelId } }, k.securityYolu);
      } catch {
        panelAtla('sarıcı yazılamadı', panelId);
        continue;
      }
      // Giriş, adres ve anahtar adları sarıcıya gömülü; burada yalnız betik yolu.
      sunucular[ad] = { type: 'stdio', command: process.execPath, args: [sarici] };
    }
    const adlar = Object.keys(sunucular);
    if (adlar.length === 0) return undefined;
    const yol = join(dizin, MCP_JSON_ADI);
    await atomikYaz(yol, JSON.stringify({ mcpServers: sunucular }, null, 2) + '\n');
    return { yol, adlar };
  };

  return async (g) => {
    const home = k.home ?? homedir();
    // Eski global kayıtlar her zaman engelli; aynı adlı ofis paneli yazılmaz.
    const engelliAdlar = await eskiCoolifyMcpAdlari(g.hesapDizini, home);
    let coolify: { yol: string; adlar: string[] } | undefined;
    if (g.chrome && g.hedef.tur === 'kisisel') {
      coolify = atla('Chrome\'lu kişisel terminal');
    } else {
      try {
        coolify = await coolifyYaz(g.dizin, g.hedef, engelliAdlar);
      } catch {
        coolify = atla('mcp.json yazılamadı');
      }
    }
    const yazilan = coolify?.adlar ?? [];
    const adlar = [...await bilinenAdlar(g.hesapDizini, g.kok, home), ...yazilan];
    const izinliAdlar = [...new Set(adlar)].filter(ad => !engelliAdlar.includes(ad));
    return { ...coolify === undefined ? {} : { configYolu: coolify.yol }, izinliAdlar, engelliAdlar };
  };
}
