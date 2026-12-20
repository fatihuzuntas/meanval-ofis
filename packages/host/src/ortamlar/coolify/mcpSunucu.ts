// Proje bazlı Coolify MCP (karar 1, 4, 6): projeye bağlı panel için tek `coolify-ofis` stdio sunucusu.
// Token yalnız MCP çocuğunun env'ine gider; log, profil ve Claude env/argv'si sırsız kalır. Her eksikte null:
// koşu MCP'siz sürer. Komut (paketli Node + giriş dosyası) dışarıdan enjekte edilir.
import { sirKaydet, type OfisYaml } from '@ofis/contracts';
import type { ClaudeStdioMcp } from '../../adapters/claude/sdk.js';
import { keychainOgeVarAsenkron, keychainSirOkuyucuAsenkron } from '../../baslat/keychain.js';
import { eskiCoolifyMcpAdlari } from './eskiMcp.js';
import { coolifyMcpKomutu } from './mcpPaketi.js';

export const COOLIFY_MCP_ADI = 'coolify-ofis';
/**
 * Gömülü terminalde projenin kendi paneli dışındaki paneller `coolify-ofis-<panelId>` adıyla gelir. `coolify`
 * önekiyle başladığı için kalkanın /^coolify/ kuralları (dış MCP, kalıcı silme, deploy yolu) aynen uygulanır.
 */
export const COOLIFY_PANEL_MCP_ONEKI = `${COOLIFY_MCP_ADI}-`;
const MCP_AD = /^[A-Za-z0-9_-]{1,64}$/;

// YAML `Kimlik` ile uyumlu (contracts/ofisYaml.ts).
const KIMLIK = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface CoolifyMcpKurulumu {
  etkin: () => OfisYaml | null;
  /** Yok → null; okuma hatası → throw (yok ≠ hata). */
  sirOku: (ad: string) => string | null | Promise<string | null>;
  log: (s: string) => void;
  komut: () => { command: string; args: string[] } | null;
}

export type CoolifyMcpCozucu = (panelId: string, projeId: string) => Promise<{ [COOLIFY_MCP_ADI]: ClaudeStdioMcp } | null>;

/** Projenin Claude koşusuna verilecek panel (canli.ts kuralı: panel var ve panel.kurum === proje.kurum). */
export function projeCoolifyPaneli(veri: OfisYaml | null, projeId: string | null): string | undefined {
  if (veri === null || projeId === null || projeId === 'constructor' || projeId === '__proto__') return undefined;
  const projeler = veri.projeler ?? {};
  const proje = Object.hasOwn(projeler, projeId) ? projeler[projeId] : undefined;
  const panelId = proje?.canli?.coolify?.panel;
  if (proje === undefined || panelId === undefined) return undefined;
  return veri.ortamlar?.coolify?.some(p => p.id === panelId && p.kurum === proje.kurum) === true ? panelId : undefined;
}

/** MCP'ye origin verilir: sondaki `/api/v1` ve eğik çizgiler ayıklanır; kimlik bilgili adres reddedilir. */
export function coolifyTemelUrl(ham: string): string | null {
  try {
    const u = new URL(ham);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username !== '' || u.password !== '') return null;
    const yol = u.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/i, '').replace(/\/+$/, '');
    return `${u.origin}${yol}`;
  } catch {
    return null;
  }
}

/** Panelin terminal MCP adı; ad güvenli değilse (nokta, uzunluk) null. */
export function coolifyPanelMcpAdi(panelId: string): string | null {
  const ad = `${COOLIFY_PANEL_MCP_ONEKI}${panelId}`;
  return KIMLIK.test(panelId) && MCP_AD.test(ad) ? ad : null;
}

/** Ad ofisin gömdüğü Coolify sunucularından biri mi (`coolify-ofis` ya da `coolify-ofis-<panelId>`)? */
export function ofisCoolifyMcpMi(ad: string): boolean {
  return ad === COOLIFY_MCP_ADI || (ad.startsWith(COOLIFY_PANEL_MCP_ONEKI) && MCP_AD.test(ad));
}

/**
 * Panel düzeyinde sırsız bağlantı (proje bağı aranmaz): panel adresi ve Keychain'de denenecek ad sırası
 * (yazma, izinliyse okuma). Token okunmaz; sarıcı süreç okur. Eksikte null.
 */
export function coolifyPanelBaglantisi(veri: OfisYaml | null, panelId: string): { url: string; sirAdlari: string[] } | null {
  if (!KIMLIK.test(panelId)) return null;
  const panel = veri?.ortamlar?.coolify?.find(p => p.id === panelId);
  const url = panel === undefined ? null : coolifyTemelUrl(panel.url);
  if (panel === undefined || url === null) return null;
  const okumaAdi = `ofis.coolify.${panel.id}`;
  const okumaIzinli = panel.sir === okumaAdi || panel.sir === `${okumaAdi}.ro`;
  return { url, sirAdlari: okumaIzinli ? [`${okumaAdi}.yazma`, okumaAdi] : [`${okumaAdi}.yazma`] };
}

/**
 * Sırsız bağlantı (gömülü terminal): panel adresi ve Keychain'de denenecek ad sırası (yazma, izinliyse okuma).
 * Token okunmaz; sarıcı süreç okur. Çözücüyle aynı bağ ve adres kuralı; eksikte null.
 */
export function coolifyMcpBaglantisi(
  veri: OfisYaml | null, panelId: string, projeId: string,
): { url: string; sirAdlari: string[] } | null {
  if (!KIMLIK.test(panelId) || projeCoolifyPaneli(veri, projeId) !== panelId) return null;
  return coolifyPanelBaglantisi(veri, panelId);
}

const gecerliToken =(t: string | undefined): t is string => t !== undefined && t.length > 0 && t.length <= 4096 && /^[!-~]+$/.test(t);

type SirSonucu = { durum: 'var'; deger: string } | { durum: 'yok' } | { durum: 'hata' };

export function coolifyMcpCozucuKur(k: CoolifyMcpKurulumu): CoolifyMcpCozucu {
  const sirAl = async (ad: string): Promise<SirSonucu> => {
    try {
      const deger = (await k.sirOku(ad))?.trim();
      return gecerliToken(deger) ? { durum: 'var', deger } : { durum: 'yok' };
    } catch {
      return { durum: 'hata' };
    }
  };
  return async (panelId, projeId) => {
    const atla = (neden: string) => {
      k.log(`coolify mcp: ${neden}; koşu MCP'siz sürer`);
      return null;
    };
    if (!KIMLIK.test(panelId)) return atla('panel kimliği geçersiz');
    const veri = k.etkin();
    // Sabit panel güncel bağla aynı olmalı: bağ kaldırıldı ya da proje başka kuruma taşındıysa enjeksiyon yok.
    if (projeCoolifyPaneli(veri, projeId) !== panelId) return atla(`proje bağı değişti (${panelId})`);
    const panel = veri?.ortamlar?.coolify?.find(p => p.id === panelId);
    if (panel === undefined) return atla(`panel yok (${panelId})`);
    const url = coolifyTemelUrl(panel.url);
    if (url === null) return atla(`panel adresi kullanılamıyor (${panelId})`);
    const komut = k.komut();
    if (komut === null) return atla('coolify-mcp paketi bulunamadı');
    // Yazma sırrı öncelikli (yazma.ts adı); yoksa okuma sırrı (paneller.ts kanonik adı, eski .ro referansı dahil).
    // Yazma okuması hata verirse loglanır ve daha dar yetkili okuma sırrına düşülür.
    const okumaAdi = `ofis.coolify.${panel.id}`;
    const okumaIzinli = panel.sir === okumaAdi || panel.sir === `${okumaAdi}.ro`;
    const yazma = await sirAl(`${okumaAdi}.yazma`);
    if (yazma.durum === 'hata') k.log(`coolify mcp: yazma anahtarı okunamadı (${panelId}); okuma anahtarı denenir`);
    const okuma = yazma.durum === 'var' || !okumaIzinli ? undefined : await sirAl(okumaAdi);
    const token = yazma.durum === 'var' ? yazma.deger : okuma?.durum === 'var' ? okuma.deger : undefined;
    if (token === undefined) {
      return atla(`panel anahtarı ${okuma?.durum === 'hata' ? 'okunamadı' : 'yok'} (${panelId})`);
    }
    sirKaydet(token);
    return {
      [COOLIFY_MCP_ADI]: {
        command: komut.command, args: [...komut.args],
        env: { COOLIFY_BASE_URL: url, COOLIFY_ACCESS_TOKEN: token },
      },
    };
  };
}

/** Üretim bağlantısı (baslat/index.ts): dikiş verilmediyse ana iş parçacığını bloklamayan Keychain okuyucu. */
export function claudeCoolifyMcpKur(k: Omit<CoolifyMcpKurulumu, 'komut' | 'sirOku'> & {
  sirOku?: CoolifyMcpKurulumu['sirOku'] | undefined; gelistirme: boolean;
}) {
  return {
    sunucular: coolifyMcpCozucuKur({
      etkin: k.etkin, log: k.log, komut: coolifyMcpKomutu, sirOku: k.sirOku ?? keychainSirOkuyucuAsenkron(k.gelistirme),
    }),
    eskiAdlar: (configDizini: string | undefined) => eskiCoolifyMcpAdlari(configDizini),
  };
}

/**
 * Yetenek kapısı için panel anahtarı var mı (çözücüyle aynı ad sırası: yazma, izinliyse okuma). Üretimde değer
 * okunmaz (`security` çıkış kodu); test dikişi `sirOku` verilirse onun sonucu kullanılır.
 */
export function coolifyAnahtarVarKur(k: {
  etkin: () => OfisYaml | null; gelistirme: boolean; sirOku?: CoolifyMcpKurulumu['sirOku'] | undefined;
}): (panelId: string) => Promise<boolean> {
  const sirOku = k.sirOku;
  const varMi = sirOku === undefined ? keychainOgeVarAsenkron(k.gelistirme) : async (ad: string) => (await sirOku(ad)) !== null;
  return async (panelId) => {
    const panel = k.etkin()?.ortamlar?.coolify?.find(p => p.id === panelId);
    if (panel === undefined) return false;
    const okumaAdi = `ofis.coolify.${panel.id}`;
    if (await varMi(`${okumaAdi}.yazma`).catch(() => false)) return true;
    return (panel.sir === okumaAdi || panel.sir === `${okumaAdi}.ro`) && await varMi(okumaAdi).catch(() => false);
  };
}
