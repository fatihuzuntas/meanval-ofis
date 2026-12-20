// Sağlayıcı CLI'larının prompt'suz yoklaması (sıfır token): yalnız `--version`, `--help`, liste
// komutları ve yerel yapılandırma/beceri dizinleri. ASLA prompt göndermez (servis.ts yokla kuralı).
// Eşlenmeyen yetenek için probe yazılmaz: yardımda bulunmayan bayrak "eksik" sayılmaz.
// Belge (beceri metni) kanıtı tek başına "Çalışır" yapmaz: en çok `unknown` + kaynak `belge`.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { KanitDuzeyi, ProbeDurumu, YetenekKaynagi } from '@ofis/contracts';
import type { KomutCalistirici } from '../surec/gozlem.js';
import type { OzellikAyrintisi, OzellikSonucu } from './probe.js';

export interface CliYoklamaOrtami {
  calistir: KomutCalistirici;
  home: string;
}

/** Yoklayıcının karar verdiği anahtarları ve ayrıntılarını biriktirir. */
class Toplayici {
  readonly #denetlenen = new Set<string>();
  readonly #var = new Set<string>();
  readonly #ayrinti: Record<string, OzellikAyrintisi> = {};
  readonly #engelli = new Set<string>();
  readonly #hatalar: string[] = [];

  /** Olumlu kanıt: anahtar var. */
  var(anahtar: string, kaynak: YetenekKaynagi = 'cli', kanit?: KanitDuzeyi): void {
    if (this.#engelli.has(anahtar)) return;
    this.#denetlenen.add(anahtar);
    this.#var.add(anahtar);
    const onceki = this.#ayrinti[anahtar];
    // Güçlü kanıt (denendi) zayıfla ezilmez.
    if (onceki?.kanit === 'denendi') return;
    this.#ayrinti[anahtar] = { kaynak, ...(kanit === undefined ? {} : { kanit }) };
  }

  /** Açık olumsuz ya da belirsiz durum (ör. özellik bayrağı false, eklenti görüldü ama kanıtsız). */
  durum(anahtar: string, durum: ProbeDurumu, kaynak: YetenekKaynagi = 'cli'): void {
    if (this.#var.has(anahtar) || this.#engelli.has(anahtar)) return;
    this.#denetlenen.add(anahtar);
    this.#ayrinti[anahtar] = { kaynak, durum };
  }

  /** Yalnız belgede geçiyor: çalıştığı kanıtlanmadı ("test edilmedi"); olumlu kanıtı ezmez. */
  belge(anahtar: string): void {
    this.durum(anahtar, 'unknown', 'belge');
  }

  /** Açık ret (izin kuralı): olumlu kanıtı da ezer, sonradan gelen olumlu kanıt geri açamaz. */
  engel(anahtar: string): void {
    this.#engelli.add(anahtar);
    this.#var.delete(anahtar);
    this.#denetlenen.add(anahtar);
    this.#ayrinti[anahtar] = { kaynak: 'cli', durum: 'blocked' };
  }

  hata(mesaj: string): void {
    this.#hatalar.push(mesaj);
  }

  sonuc(surum: string | null): OzellikSonucu {
    return {
      surum, ozellikler: [...this.#var], denetlenen: [...this.#denetlenen], ayrinti: { ...this.#ayrinti },
      ...(this.#hatalar.length > 0 ? { hatalar: [...this.#hatalar] } : {}),
    };
  }
}

export function surumAyristir(cikti: string): string | null {
  return /\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?/.exec(cikti)?.[0] ?? null;
}

async function cikti(o: CliYoklamaOrtami, bin: string, args: readonly string[]): Promise<string | null> {
  const r = await o.calistir(bin, args).catch(() => null);
  return r === null || r.kod !== 0 ? null : r.cikti;
}

/** Komut sonucu; başarısızlık sabit, sırsız metinle döner (ham çıktı taşınmaz). Çalıştırıcı reddederse null. */
async function komut(
  o: CliYoklamaOrtami, bin: string, args: readonly string[],
): Promise<{ cikti: string } | { hata: string } | null> {
  const r = await o.calistir(bin, args).catch(() => null);
  if (r === null) return null;
  if (r.kod === 0) return { cikti: r.cikti };
  return { hata: r.kod === -1 ? 'başlatılamadı ya da zaman aşımı' : `çıkış kodu ${r.kod}` };
}

async function dizin(yol: string): Promise<string[]> {
  try {
    return await readdir(yol);
  } catch {
    return [];
  }
}

async function metin(yol: string): Promise<string | null> {
  try {
    return await readFile(yol, 'utf8');
  } catch {
    return null;
  }
}

// ---------- Codex ----------

/** Codex özellik bayrağı → katalog anahtarı (yetenek/katalog.ts `oz(...)`). */
const CODEX_OZELLIKLERI: Readonly<Record<string, string>> = {
  image_generation: 'image_gen', browser_use: 'browser', computer_use: 'computer_use',
};

/** `codex features list` satırları (`<ad> <aşama> <true|false>`) → katalog anahtarı başına açık/kapalı. */
export function codexBayraklari(cikti: string): Map<string, boolean> {
  const sonuc = new Map<string, boolean>();
  for (const satir of cikti.split('\n')) {
    const parca = satir.trim().split(/\s+/);
    const ad = parca[0];
    const deger = parca.at(-1);
    if (ad === undefined || parca.length < 2 || (deger !== 'true' && deger !== 'false')) continue;
    const anahtar = CODEX_OZELLIKLERI[ad];
    if (anahtar !== undefined) sonuc.set(anahtar, deger === 'true');
  }
  return sonuc;
}

export async function codexYokla(bin: string, o: CliYoklamaOrtami): Promise<OzellikSonucu | null> {
  const liste = await cikti(o, bin, ['features', 'list']);
  if (liste === null) return null;
  const surum = await cikti(o, bin, ['--version']);
  const t = new Toplayici();
  const uretimDosyasi = (await dizin(join(o.home, '.codex/generated_images'))).length > 0;
  for (const [anahtar, acik] of codexBayraklari(liste)) {
    if (!acik) t.durum(anahtar, 'missing');
    else if (anahtar === 'image_gen' && uretimDosyasi) t.var(anahtar, 'cli', 'denendi');
    else t.var(anahtar);
  }
  const yardim = await cikti(o, bin, ['--help']);
  if (yardim !== null) {
    if (/--search\b/.test(yardim)) t.var('web_search');
    if (/workspace-write/.test(yardim)) t.var('workspace_write');
    if (/--add-dir\b/.test(yardim)) t.var('repo_read');
  }
  return t.sonuc(surum === null ? null : surumAyristir(surum));
}

// ---------- Claude ----------

const DOKUMAN_BECERISI = /docx|pdf|pptx|xlsx|document/i;

export async function claudeYokla(bin: string, o: CliYoklamaOrtami): Promise<OzellikSonucu | null> {
  const yardim = await cikti(o, bin, ['--help']);
  if (yardim === null) return null;
  const surum = await cikti(o, bin, ['--version']);
  const t = new Toplayici();
  if (/--permission-mode\b/.test(yardim) && /acceptEdits/.test(yardim)) t.var('workspace_write');
  if (/--add-dir\b/.test(yardim)) t.var('explore');
  if (/\bWebFetch\b/.test(yardim)) t.var('WebFetch');
  if (/--chrome\b/.test(yardim)) t.var('browser');
  // WebSearch yardımda adıyla geçmez; yerleşik araç seçimi varsa Claude Code belgesine dayanır (test edilmedi).
  if (/--allowed-?[Tt]ools\b|--tools\b/.test(yardim)) t.belge('WebSearch');
  const beceriler = await dizin(join(o.home, '.claude/skills'));
  const eklentiler = await metin(join(o.home, '.claude/plugins/installed_plugins.json'));
  if (beceriler.some((b) => DOKUMAN_BECERISI.test(b)) || eklentiAdlari(eklentiler).some((e) => DOKUMAN_BECERISI.test(e))) {
    t.var('dokuman_skill');
  }
  return t.sonuc(surum === null ? null : surumAyristir(surum));
}

function eklentiAdlari(json: string | null): string[] {
  if (json === null) return [];
  try {
    const j: unknown = JSON.parse(json);
    if (typeof j !== 'object' || j === null) return [];
    const p = (j as Record<string, unknown>)['plugins'];
    return Object.keys(typeof p === 'object' && p !== null ? p : j);
  } catch {
    return [];
  }
}

// ---------- agy ----------

/** Flow/Veo adı (ör. "seo-flow" gibi bileşik beceri adları eşleşmez). */
export const FLOW_DESENI = /^(?:google[-_ ]?)?(?:flow|veo)(?:[-_ ]?\d+)?$|^(?:flow|veo)[-_ ]?video$/i;
/** agy `generate_image` çıktısı: `<ad>_<13 haneli zaman>.(jpg|png|webp)` (brain/<konuşma>/). */
const AGY_URETIM_DOSYASI = /^[a-z0-9_]+_\d{13}\.(?:jpe?g|png|webp)$/i;
const AGY_BELGE_ARACLARI = ['generate_image', 'search_web', 'read_url_content', 'browser_subagent'] as const;
const EN_COK_BRAIN = 1000;

/** `agy plugin list --json`: eklenti ve beceri adları. */
export function agyEklentiAdlari(json: string): string[] {
  try {
    const j: unknown = JSON.parse(json);
    if (!Array.isArray(j)) return [];
    return j.flatMap((e: unknown) => {
      if (typeof e !== 'object' || e === null) return [];
      const r = e as Record<string, unknown>;
      if (r['enabled'] === false) return [];
      const beceriler = Array.isArray(r['skills']) ? r['skills'].filter((s): s is string => typeof s === 'string') : [];
      return [...(typeof r['name'] === 'string' ? [r['name']] : []), ...beceriler];
    });
  } catch {
    return [];
  }
}

/** `agy mcp list` tablosu: etkin sunucu adları (başlık satırı atlanır). */
export function agyMcpAdlari(cikti: string): string[] {
  return cikti.split('\n').flatMap((satir) => {
    const p = satir.trim().split(/\s+/);
    if (p.length < 3 || p[0] === 'NAME' || p[2] !== 'enabled') return [];
    return p[0] === undefined ? [] : [p[0]];
  });
}

async function agyUretimGoruldu(home: string): Promise<boolean> {
  const kok = join(home, '.gemini/antigravity-cli/brain');
  for (const d of (await dizin(kok)).slice(0, EN_COK_BRAIN)) {
    if ((await dizin(join(kok, d))).some((f) => AGY_URETIM_DOSYASI.test(f))) return true;
  }
  return false;
}

/** Belgede araç başvurusu: yalnız kod biçimli ad (`generate_image`) ya da `tools:` listesi; düz metin sayılmaz. */
export function belgeAracGeciyor(icerik: string, arac: string): boolean {
  const kod = new RegExp(`\`${arac}\``);
  const liste = new RegExp(`^[\\s\`*-]*(?:allowed[-_]?)?tools:[^\\n]*(?<![\\w-])${arac}(?![\\w-])`, 'im');
  return kod.test(icerik) || liste.test(icerik);
}

async function agyBelgeAraclari(home: string): Promise<Set<string>> {
  const kok = join(home, '.gemini/antigravity-cli/builtin/skills');
  const bulunan = new Set<string>();
  for (const d of await dizin(kok)) {
    const icerik = await metin(join(kok, d, 'SKILL.md'));
    if (icerik === null) continue;
    for (const a of AGY_BELGE_ARACLARI) if (belgeAracGeciyor(icerik, a)) bulunan.add(a);
  }
  return bulunan;
}

/** agy ret (deny) kuralı → engellenen katalog anahtarları; `ad(...)` ya da yalın `ad`. */
const AGY_RET_KURALLARI: readonly (readonly [RegExp, string])[] = [
  [/^generate_image(?:\(|$)/, 'generate_image'],
  [/^search_web(?:\(|$)/, 'search_web'],
  [/^read_url(?:_content)?(?:\(|$)/, 'read_url_content'],
  [/^browser(?:_subagent)?(?:\(|$)/, 'browser_subagent'],
];

/** agy izin kuralları: `read_url(*)` izinliyse URL okuma aracı bu profilde açık. */
async function agyIzinleri(home: string): Promise<{ izin: string[]; ret: string[] }> {
  const j = await metin(join(home, '.gemini/antigravity-cli/settings.json'));
  try {
    const v: unknown = j === null ? null : JSON.parse(j);
    const p = typeof v === 'object' && v !== null ? (v as Record<string, unknown>)['permissions'] : null;
    const r = typeof p === 'object' && p !== null ? (p as Record<string, unknown>) : {};
    const dizge = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);
    return { izin: dizge(r['allow']), ret: dizge(r['deny']) };
  } catch {
    return { izin: [], ret: [] };
  }
}

export async function agyYokla(bin: string, o: CliYoklamaOrtami): Promise<OzellikSonucu | null> {
  const yardim = await komut(o, bin, ['--help']);
  // Çalıştırıcı yoksa agy yok sayılır; agy hata ya da ret döndüyse hata yüzeye çıkar (probe yazılmaz).
  if (yardim === null) return null;
  const t = new Toplayici();
  if ('hata' in yardim) {
    t.hata(`agy --help başarısız (${yardim.hata}).`);
    return t.sonuc(null);
  }
  const surum = await cikti(o, bin, ['--version']);
  const { izin, ret } = await agyIzinleri(o.home);
  for (const k of ret) for (const [desen, anahtar] of AGY_RET_KURALLARI) if (desen.test(k)) t.engel(anahtar);
  if (/--mode\b/.test(yardim.cikti) && /accept-edits/.test(yardim.cikti)) t.var('workspace_write');
  if (/--add-dir\b/.test(yardim.cikti)) t.var('add_dir');
  if (await agyUretimGoruldu(o.home)) t.var('generate_image', 'cli', 'denendi');
  for (const a of await agyBelgeAraclari(o.home)) t.belge(a);
  if (izin.some((k) => /^read_url\(/.test(k))) t.var('read_url_content');
  // Flow/Veo yalnız eklenti/MCP adıyla görülür; çalıştığı kanıtlanmadan "hazır" yazılmaz.
  const eklenti = await komut(o, bin, ['plugin', 'list', '--json']);
  const mcp = await komut(o, bin, ['mcp', 'list']);
  if (eklenti !== null && 'hata' in eklenti) t.hata(`agy plugin list başarısız (${eklenti.hata}).`);
  else if (eklenti !== null && !jsonDiziMi(eklenti.cikti)) t.hata('agy plugin list çıktısı okunamadı.');
  if (mcp !== null && 'hata' in mcp) t.hata(`agy mcp list başarısız (${mcp.hata}).`);
  const adlar = [
    ...(eklenti !== null && 'cikti' in eklenti ? agyEklentiAdlari(eklenti.cikti) : []),
    ...(mcp !== null && 'cikti' in mcp ? agyMcpAdlari(mcp.cikti) : []),
  ];
  if (adlar.some((a) => FLOW_DESENI.test(a))) t.durum('video_flow', 'unknown');
  return t.sonuc(surum === null ? null : surumAyristir(surum));
}

function jsonDiziMi(metin: string): boolean {
  try {
    return Array.isArray(JSON.parse(metin));
  } catch {
    return false;
  }
}
