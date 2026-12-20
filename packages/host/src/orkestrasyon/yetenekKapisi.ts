// Açık yetenek kapısı (plan §23.1, §23.4): yetenekli koşu ancak bu profile uyan "hazır" bir probe
// kaydıyla başlar. İki kanıt türü: koşuya özgü (`kosu:` özeti, denenmiş) ve `yetenek.yokla`nın
// sıfır token kaydı (`mcp:`/`oz:`). Genel kayıt yalnız güncel profil tazeliği (Kim Ne Yapabilir
// hücresi "hazır") doğrulanınca kabul edilir; Codex kalkanı (`--ignore-user-config`) MCP'yi yüklemez.
import { createHash } from 'node:crypto';
import type { OfisYaml, YetenekSaglayici } from '@ofis/contracts';
import type { McpProfilDurumu } from '../adapters/codex/mcpProfili.js';
import type { Db } from '../db.js';
import { claudeCoolifyKosuEngeli } from '../yetenek/coolifyKanit.js';
import { YetenekDeposu, type ProbeKaydi } from '../yetenek/depo.js';
import { gozlemMi, kanitBirlestir, probeDegerlendir, type DurumBaglami } from '../yetenek/durum.js';
import { MCP_KATALOGU, YETENEK_KATALOGU } from '../yetenek/katalog.js';
import { VARSAYILAN_HESAP_REFI } from '../yetenek/probe.js';
import type { GorevOnKosulu, YetenekServisi } from '../yetenek/servis.js';
import { kanonik, type SabitProfil } from './profil.js';

export type YetenekKosulu = GorevOnKosulu & { probeId?: string };

export function kosuYetenekProfili(p: SabitProfil): string {
  const { saglayici, hesapId, hesapDizini, model, projeId, cwd, erisim, kalkan, configOzeti } = p;
  return 'kosu:' + createHash('sha256').update(
    kanonik({ saglayici, hesapId, hesapDizini, model, projeId, cwd, erisim, kalkan, configOzeti }),
  ).digest('hex');
}

/** Yeteneğin bu sağlayıcıda aranacak probe kimlikleri ve gereksinim türü. */
function arananlar(id: string, saglayici: YetenekSaglayici): { kimlikler: readonly string[]; mcp: boolean } {
  const katalog = YETENEK_KATALOGU.find(y => y.id === id);
  const gereksinim = katalog?.gereksinim[saglayici];
  if (gereksinim?.tur === 'mcp') return { kimlikler: gereksinim.anyOf, mcp: true };
  if (gereksinim?.tur === 'ozellik') return { kimlikler: [id], mcp: false };
  const mcp = MCP_KATALOGU.find(y => y.id === id);
  return mcp?.saglayicilar.includes(saglayici) ? { kimlikler: [id], mcp: true } : { kimlikler: [], mcp: false };
}

function hazirMi(k: ProbeKaydi, simdi: number): boolean {
  return probeDegerlendir(k, { simdi, guncelProfil: {}, kapali: new Set() }).durum === 'hazir';
}

function yetenekSaglayicisi(p: SabitProfil): YetenekSaglayici | null {
  return p.saglayici === 'demo' || p.erisim === 'aracsiz' ? null : p.saglayici;
}

/** Koşuya özgü kanıt: aynı sağlayıcı, hesap, model, taşıyıcı ve `kosu:` profil özeti. */
export function kosuYeteneginiDogrula(db: Db, id: string, p: SabitProfil, simdi: number): string | undefined {
  const saglayici = yetenekSaglayicisi(p);
  if (saglayici === null) return;
  const depo = new YetenekDeposu(db);
  const hash = kosuYetenekProfili(p);
  for (const kimlik of arananlar(id, saglayici).kimlikler) {
    const kayit = depo.sonKayit(kimlik, saglayici, p.hesapId);
    if (kayit?.profileHash === hash && kayit.model === p.model &&
        kayit.transport === (saglayici === 'claude' ? 'sdk' : 'cli') && hazirMi(kayit, simdi)) return kayit.id;
  }
}

/** `yetenek.yokla` kaydı ya da koşu gözlemi bu koşu profiline uyar mı (model/hesap/kalkan kapsamı). */
function genelKayitUyar(k: ProbeKaydi, p: SabitProfil, mcp: boolean, hesapBagimsiz = false): boolean {
  if (k.model !== null && k.model !== p.model) return false;
  const gozlem = gozlemMi(k);
  if (!mcp) return gozlem || k.profileHash.startsWith('oz:'); // ikili özelliği: hesap bağımsız
  if (!gozlem && !k.profileHash.startsWith('mcp:')) return false;
  // Kalkanlı Codex kullanıcı MCP yapılandırmasını yüklemez; varsayılan dizin kaydı ek hesaba geçmez.
  if (p.saglayici === 'codex' && p.kalkan) return false;
  // Claude Coolify MCP'yi host gömülü olarak her hesaba enjekte eder; kanıt hesaba bağlı değil.
  if (hesapBagimsiz) return true;
  return k.accountRef === p.hesapId || (k.accountRef === VARSAYILAN_HESAP_REFI && p.hesapDizini === null);
}

/**
 * Sıfır token yoklama kaydı (ya da koşu gözlemi) kimliği. Çağıran, güncel MCP profil tazeliğini (hücre
 * "hazır") ayrıca doğrulamış olmalıdır; burada zaman/durum/sürüm ve profil kapsamı denetlenir.
 */
export function genelYoklamaKaydi(
  db: Db, id: string, p: SabitProfil, simdi: number, surumler: Partial<Record<YetenekSaglayici, string | null>> = {},
): string | undefined {
  const saglayici = yetenekSaglayicisi(p);
  if (saglayici === null) return;
  const depo = new YetenekDeposu(db);
  const { kimlikler, mcp } = arananlar(id, saglayici);
  const baglam: DurumBaglami = {
    simdi, kapali: new Set(), guncelProfil: { [saglayici]: { profileHash: null, surum: surumler[saglayici] ?? null } },
  };
  const uyan = (k: ProbeKaydi | undefined): ProbeKaydi | undefined => (k !== undefined && genelKayitUyar(k, p, mcp, saglayici === 'claude' && id === 'coolify_deploy') ? k : undefined);
  for (const kimlik of kimlikler) {
    for (const ref of new Set([p.hesapId, VARSAYILAN_HESAP_REFI])) {
      const { yoklama, gozlem } = depo.sonKanit(kimlik, saglayici, ref);
      const d = kanitBirlestir(uyan(yoklama), uyan(gozlem), baglam);
      if (d.durum === 'hazir' && typeof d.probeId === 'string') return d.probeId;
    }
  }
}

const PROFIL_KAYDI_YOK = 'Bu koşu profili (hesap, model, kalkan) için yoklama kaydı yok; yetenekleri yokla';

/**
 * Üretim kapısı (D7 servis.ts:95): Kim Ne Yapabilir hücresi bu sağlayıcıda "hazır" (güncel MCP
 * profili, sürüm, sağlayıcı açık) VE kayıt bu koşu profiline uyuyorsa probe kimliğiyle izin verir.
 */
export function yetenekKapisiKur(
  servis: Pick<YetenekServisi, 'liste'> & Partial<Pick<YetenekServisi, 'surumler'>>, db: Db, saat: () => number = Date.now,
  coolifyAnahtari?: (panelId: string) => Promise<boolean>,
): (id: string, p: SabitProfil) => Promise<YetenekKosulu> {
  return async (id, p) => {
    const { satirlar, mcp } = await servis.liste({}, { projeId: p.projeId });
    const satir = [...satirlar, ...mcp].find(s => s.id === id);
    if (satir === undefined) return { izin: false, durum: 'bilinmiyor', gerekce: 'Bu yetenek katalogda yok.', elleDevam: null };
    const hucre = satir.hucreler.find(h => h.saglayici === p.saglayici);
    if (hucre?.durum !== 'hazir') {
      return { izin: false, durum: hucre?.durum ?? 'desteklenmiyor', gerekce: hucre?.gerekce ?? satir.gerekce, elleDevam: satir.elleDevam };
    }
    // Hücre hazır olsa da bu koşu coolify-ofis almayacaksa (erişim, kapaliMcp, panel, anahtar) başlamaz.
    const engel = p.saglayici === 'claude' && id === 'coolify_deploy' ? await claudeCoolifyKosuEngeli(p, coolifyAnahtari) : undefined;
    if (engel !== undefined) return { izin: false, durum: 'baglanti_gerekli', gerekce: engel, elleDevam: satir.elleDevam };
    const probeId = genelYoklamaKaydi(db, id, p, saat(), servis.surumler?.() ?? {});
    return probeId === undefined
      ? { izin: false, durum: 'bilinmiyor', gerekce: PROFIL_KAYDI_YOK, elleDevam: satir.elleDevam }
      : { izin: true, durum: 'hazir', gerekce: hucre.gerekce, elleDevam: null, probeId };
  };
}

/** Blender profilli koşunun gerektirdiği yetenek (katalog kimliği). */
export const BLENDER_YETENEGI = 'blender_3d';
const BLENDER_ELLE = 'Blender MCP profilini "Yokla" ile bağla; olmazsa Blender işini masaüstünde elle yap.';

/** Çalışan `mcpProfili: blender` taşıyor ve koşu araçlı Codex mi (profil yalnız orada yüklenir)? */
export function blenderGerekli(veri: OfisYaml | null, p: SabitProfil): boolean {
  if (p.saglayici !== 'codex' || p.erisim === 'aracsiz') return false;
  return veri?.calisanlar?.find(c => c.id === p.calisanId)?.mcpProfili === 'blender';
}

/**
 * Blender profil kapısı: Kalkanlı Codex MCP yüklemez, profil `-c` ile tek sunucu ekler; bu yüzden kanıt
 * genel yoklama kaydı değil, profil probe'udur (MCP el sıkışması, araç listesi dolu, taze, aynı profil).
 * "hazır" değilse koşu başlamaz (`yetenek_hazir_degil`); sessizce MCP'siz sürmez.
 */
export function blenderKapisiKur(durum: () => McpProfilDurumu): () => YetenekKosulu {
  return () => {
    const d = durum();
    if (d === 'hazir') return { izin: true, durum: 'hazir', gerekce: 'Blender MCP profili yoklandı', elleDevam: null, probeId: 'blender-profil' };
    const gerekce = d === 'yapilandirilmamis' ? 'Blender MCP sunucusu yapılandırılmamış' : 'Blender MCP profili için güncel yoklama kaydı yok';
    return { izin: false, durum: d === 'yapilandirilmamis' ? 'desteklenmiyor' : 'bilinmiyor', gerekce, elleDevam: BLENDER_ELLE };
  };
}
