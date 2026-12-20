// Gömülü Coolify MCP (@masonator/coolify-mcp) çalıştırma komutu. Koşu başına bir süreç,
// host'un kendi Node'uyla doğrudan çalışır; npx yok, ağ yalnız panele (search_docs coolify.io'ya gider: Claude
// koşusunda kapalı, profil.ts).
// Sözleşme (3.10.1): COOLIFY_BASE_URL çıplak origin (sonunda /api/v1 olursa süreç başlamaz),
// COOLIFY_ACCESS_TOKEN zorunlu.
import { constants, accessSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CoolifyMcpKomutu {
  command: string;
  args: string[];
}

const PAKET_YOLU = ['@masonator', 'coolify-mcp'];
/** Paketli düzende host.mjs'in yanındaki alt dizin; esbuild.config.mjs ve electron-builder.yml aynı yolu kullanır. */
export const COOLIFY_MCP_PAKET_ALT_DIZINI = join('coolify-mcp', 'node_modules');
const GIRIS = join('dist', 'index.js');

function okunurMu(yol: string): boolean {
  try {
    accessSync(yol, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/** Aday giriş dosyaları: önce paketli düzen, sonra geliştirmedeki node_modules zinciri (test dikişi: `buDizin`). */
export function coolifyMcpAdaylari(buDizin: string = dirname(fileURLToPath(import.meta.url))): string[] {
  // Paketli .app: host.mjs ile yan yana coolify-mcp/node_modules (esbuild.config.mjs kopyalar).
  const liste = [join(buDizin, COOLIFY_MCP_PAKET_ALT_DIZINI, ...PAKET_YOLU, GIRIS)];
  // Paketli düzende (host.mjs yanında) yukarı arama yapılmaz; kopya eksikse null.
  if (okunurMu(join(buDizin, 'host.mjs'))) return liste;
  // Geliştirme: yukarı doğru node_modules/@masonator/coolify-mcp; ilk package.json (host paketi) sınırdır,
  // repo dışına (ör. /Applications/node_modules) çıkılmaz.
  for (let dizin = buDizin; ; dizin = dirname(dizin)) {
    liste.push(join(dizin, 'node_modules', ...PAKET_YOLU, GIRIS));
    if (okunurMu(join(dizin, 'package.json')) || dirname(dizin) === dizin) break;
  }
  return liste;
}

let onbellek: CoolifyMcpKomutu | null | undefined;

/** Bulunamazsa null; çağıran koşuyu Coolify MCP'siz sürdürür. */
export function coolifyMcpKomutu(): CoolifyMcpKomutu | null {
  if (onbellek !== undefined) return onbellek === null ? null : { ...onbellek, args: [...onbellek.args] };
  const giris = coolifyMcpAdaylari().find(okunurMu);
  onbellek = giris === undefined ? null : { command: process.execPath, args: [giris] };
  return coolifyMcpKomutu();
}
