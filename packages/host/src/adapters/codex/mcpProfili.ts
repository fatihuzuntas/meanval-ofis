// M13 Codex Blender profili (plan §6.4, §15 3B Üretici; S2 spike): kalkanlı koşu `--ignore-user-config`
// ile kullanıcı MCP'lerini YÜKLEMEZ; bu profil yalnız tek Blender sunucusunu `-c mcp_servers.blender.*`
// ile ekler. Bayrak kaldırılmaz; yazma kapsamlı Coolify (ya da başka sunucu) profile sızamaz.
// Probe kaydı (MCP el sıkışması, sıfır token) olmadan ve profil değişince profil "hazır" değildir.
import { createHash } from 'node:crypto';
import { isAbsolute } from 'node:path';

export interface BlenderMcpTanimi {
  komut: string;
  argumanlar: readonly string[];
}

export interface McpProfilProbeKaydi {
  profilOzeti: string;
  zaman: number;
  durum: 'basladi' | 'rpc-reddi' | 'cikti' | 'zaman-asimi' | 'atlandi';
  toolSayisi: number;
}

export type McpProfilDurumu = 'hazir' | 'baglanti_gerekli' | 'yapilandirilmamis';

/** Probe tazeliği: bir haftadan eski kayıt bayattır. */
export const PROBE_OMRU_MS = 7 * 24 * 60 * 60_000;
/** Profilin MCP'si dışında başka sunucu adı, Coolify ya da kabuk sarmalayıcısı kabul edilmez. */
const YASAK = /coolify|[\r\n\0]/i;
const KABUK = /^(?:sh|bash|zsh|fish|dash|ksh|csh|tcsh|env|sudo|osascript)$/;

/** Tanımı doğrular; geçersizse hata fırlatır (koşu başlamaz, sessiz düşüş yok). */
export function blenderTanimiDogrula(t: BlenderMcpTanimi): BlenderMcpTanimi {
  if (!isAbsolute(t.komut) || YASAK.test(t.komut)) throw new Error('Blender MCP: komut mutlak ve temiz olmalı');
  const ad = t.komut.split('/').pop() ?? '';
  if (KABUK.test(ad)) throw new Error('Blender MCP: kabuk sarmalayıcısı kabul edilmez');
  if (t.argumanlar.length > 32 || t.argumanlar.some(a => a.length > 500 || YASAK.test(a))) {
    throw new Error('Blender MCP: argümanlar geçersiz');
  }
  return { komut: t.komut, argumanlar: [...t.argumanlar] };
}

/** Profil kimliği (sırsız): komut + argümanlar. Değişince eski probe geçersizleşir. */
export function blenderProfilOzeti(t: BlenderMcpTanimi): string {
  return 'blender:' + createHash('sha256').update(JSON.stringify([t.komut, ...t.argumanlar])).digest('hex');
}

/** Hazır yalnız: tanım var, probe aynı profile ait, el sıkışma başladı + araç listesi dolu, kayıt taze. */
export function blenderProfilDurumu(t: BlenderMcpTanimi | undefined, probe: McpProfilProbeKaydi | null, simdi: number): McpProfilDurumu {
  if (t === undefined) return 'yapilandirilmamis';
  try {
    blenderTanimiDogrula(t);
  } catch {
    return 'baglanti_gerekli';
  }
  if (probe === null || probe.profilOzeti !== blenderProfilOzeti(t)) return 'baglanti_gerekli';
  if (probe.durum !== 'basladi' || probe.toolSayisi <= 0 || simdi - probe.zaman > PROBE_OMRU_MS || probe.zaman > simdi) {
    return 'baglanti_gerekli';
  }
  return 'hazir';
}

/** `codex exec` ortak argümanlarına eklenecek tek-sunucu yüklemesi (TOML değerleri JSON ile kaçışlanır). */
export function blenderMcpArgumanlari(t: BlenderMcpTanimi): string[] {
  const d = blenderTanimiDogrula(t);
  return [
    '-c', `mcp_servers.blender.command=${JSON.stringify(d.komut)}`,
    '-c', `mcp_servers.blender.args=${JSON.stringify(d.argumanlar)}`,
  ];
}
