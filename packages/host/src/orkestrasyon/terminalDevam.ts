// kosu.hariciYap sonrası gömülü terminalde sürdürme kaynağı: yalnız proje kökünde koşmuş, oturumu diske
// yazılmış, iş hassasiyetli Claude koşusu. Kesin doğrulama `terminal.surdur`dadır (hesap dizini + oturum cwd'si).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { KosuHariciYapSonucuSemasi, type KosuHariciYapSonucu, type OfisYaml } from '@ofis/contracts';
import { hesapDiziniCoz, kosuHesapDizini } from '../baslat/adaptorler.js';
import type { Db } from '../db.js';
import { projeYoluCoz } from '../yasam/yol.js';
import type { GorevDeposu, KosuSatiri } from './depo.js';
import type { SabitProfil } from './profil.js';

type TerminalAlanlari = Pick<KosuHariciYapSonucu, 'terminal'>;
type DevamDeposu = Pick<GorevDeposu, 'kosuHassasiyeti' | 'kosuGorevi'>;
const KaynakSemasi = KosuHariciYapSonucuSemasi.shape.terminal.unwrap();

export interface TerminalDevamAyari {
  etkin: () => OfisYaml | null;
  ofisYamlYolu: string;
  veriDizini: string;
  db?: Db;
}

/** Hesabın bugünkü CLAUDE_CONFIG_DIR'i koşudakiyle aynı mı (terminal hesabı YAML'dan çözer). */
function ayniHesapDizini(veri: OfisYaml | null, k: KosuSatiri, profil: SabitProfil): boolean {
  let simdi: string | undefined;
  try {
    simdi = kosuHesapDizini(veri, k.account_id);
  } catch {
    return false;
  }
  const sabit = profil.hesapDizini === undefined ? hesapDiziniCoz(veri, k.account_id) : profil.hesapDizini ?? undefined;
  return simdi === sabit;
}

/** `--resume` kaynağı; koşullar sağlanmazsa undefined. */
function resumeKaynagi(k: KosuSatiri, profil: SabitProfil | null, depo: DevamDeposu, ayar: TerminalDevamAyari): TerminalAlanlari['terminal'] {
  if (k.provider !== 'claude' || k.session_id === null || profil?.saglayici !== 'claude') return undefined;
  // Araçsız profil oturumu diske yazmaz (persistSession: false); finans profili tek çağrıdır.
  if (profil.erisim === 'aracsiz' || profil.claude?.mcpProfili === 'finans') return undefined;
  // M13 worktree koşusunun oturumu worktree klasörüne aittir; proje kökünde --resume bulamaz.
  if (existsSync(join(ayar.veriDizini, 'worktree', k.id))) return undefined;
  const projeId = depo.kosuGorevi(k.id)?.adim.project_id ?? null;
  const veri = ayar.etkin();
  const projeler = veri?.projeler;
  const proje = projeId !== null && projeler !== undefined && Object.hasOwn(projeler, projeId) ? projeler[projeId] : undefined;
  // Projesiz koşu çalışan klasöründe koşar; terminal hedefi yalnız proje kökü ya da kişisel konudur.
  if (projeId === null || proje === undefined || projeYoluCoz(proje, ayar.ofisYamlYolu, ayar.db).gercekYol !== k.cwd) return undefined;
  if (!ayniHesapDizini(veri, k, profil)) return undefined;
  const aday = KaynakSemasi.safeParse({
    sessionId: k.session_id, hedef: { tur: 'proje', projeId, ad: proje.ad ?? projeId }, hesapId: k.account_id,
  });
  return aday.success ? aday.data : undefined;
}

/**
 * Sonuca yayılacak `terminal` alanı; koşul sağlanmazsa boş nesne (renderer komut dosyasına düşer).
 * Kayıt modunda ve iş dışı (özel) görevde hiç üretilmez: terminal o modda açılmaz, proje adı çıkışa konmaz.
 */
export function terminalDevamKaynagi(
  k: KosuSatiri, profil: SabitProfil | null, depo: DevamDeposu, ayar: TerminalDevamAyari, kayitModuAcik: boolean,
): TerminalAlanlari {
  if (kayitModuAcik || depo.kosuHassasiyeti(k.id) !== 'is') return {};
  const terminal = resumeKaynagi(k, profil, depo, ayar);
  return terminal === undefined ? {} : { terminal };
}
