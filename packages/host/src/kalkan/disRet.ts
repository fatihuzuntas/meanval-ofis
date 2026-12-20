// Taşıyıcının reddettiği dış eylem (plan §7.5 "reddedildi → kart → host yürütür"): agy'de koşu içi onay
// yoktur ve global deny `git push`'u reddeder; Codex sandbox'ı ağ eylemini reddeder. Bu retler koşuyu
// `hata` yapmaz, `proposal` kartına dönüşür; onaylanan push host git kapısıyla yürür.
import type { EylemOnerisi } from '@ofis/contracts';
import { taramaGit } from '../git/profil.js';
import type { DisEylemTuru } from './desenler.js';
import { kabukParcalari } from './kabuk.js';
import { degerlendir } from './karar.js';
import { pushHedefi, reddenOneri } from './oneri.js';

/** Kart açan dış eylem türleri (push, deploy, yayın). */
export const KARTLI_DIS_EYLEMLER: ReadonlySet<DisEylemTuru> = new Set<DisEylemTuru>(['git.push', 'deploy', 'yayin']);
/** Reddedilen dış eylemi karta dönüştürülen taşıyıcılar. */
export const KARTLI_TASIYICILAR: ReadonlySet<string> = new Set(['agy', 'codex']);

/** agy `run_command:git push …` önekini atar; Codex özeti zaten komuttur. */
export function retKomutu(ret: string): string {
  const es = /^(?:run_command|command|send_command_input):(.+)$/s.exec(ret.trim());
  return (es?.[1] ?? ret).trim();
}

export interface DisRet {
  tur: DisEylemTuru;
  komut: string;
  ozet: string;
}

/** Ret bir kartlı dış eylem ise türünü döndürür (kalkan ayarından bağımsız varsayılan desenler). */
export function disEylemReddi(ret: string, cwd: string): DisRet | undefined {
  const komut = retKomutu(ret);
  if (komut === '' || komut.length > 4000) return undefined;
  try {
    const karar = degerlendir({ ad: 'Bash', girdi: { command: komut } }, { kalkan: true, erisim: 'tam', cwd, ekDizinler: [] });
    if (karar === undefined || karar.izinVerilemez || !KARTLI_DIS_EYLEMLER.has(karar.tur)) return undefined;
    return { tur: karar.tur, komut, ozet: karar.ozet };
  } catch {
    return undefined;
  }
}

/** Retlerin tamamı kartlı dış eylem mi (boş liste: hayır). */
export function yalnizDisEylemReddi(reddedilenler: readonly string[], cwd: string): boolean {
  return reddedilenler.length > 0 && reddedilenler.every(r => disEylemReddi(r, cwd) !== undefined);
}

/** Tekilleştirilmiş kartlı dış eylem retleri. */
export function disRetler(reddedilenler: readonly string[], cwd: string): DisRet[] {
  const goruldu = new Set<string>();
  const sonuc: DisRet[] = [];
  for (const r of reddedilenler) {
    const d = disEylemReddi(r, cwd);
    if (d === undefined || goruldu.has(d.komut)) continue;
    goruldu.add(d.komut);
    sonuc.push(d);
  }
  return sonuc;
}

async function gitDegeri(cwd: string, args: readonly string[]): Promise<string | undefined> {
  try {
    const c = await taramaGit(cwd, args);
    const deger = c.stdout.trim();
    return c.kod === 0 && deger !== '' && deger !== 'HEAD' ? deger : undefined;
  } catch {
    return undefined;
  }
}

/** `git push [uzak] [dal]`: eksik uzak/dal yerel dal ve izlenen uzaktan çözülür; bileşik komut çözülmez. */
export async function pushHedefiCoz(komut: string, cwd: string): Promise<string | undefined> {
  if (/[;|&`\n$()<>]/.test(komut)) return undefined;
  const [sozler] = kabukParcalari(komut);
  const [git, push, ...args] = sozler ?? [];
  if (git !== 'git' || push !== 'push') return undefined;
  const konumlu = args.filter(a => !a.startsWith('-'));
  if (konumlu.length !== args.filter(a => a !== '-u' && a !== '--set-upstream').length || konumlu.length > 2) return undefined;
  if (konumlu.length === 2) return pushHedefi(konumlu.join(' ')) ? konumlu.join(' ') : undefined;
  const dal = await gitDegeri(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']);
  if (dal === undefined) return undefined;
  const uzak = konumlu[0] ?? await gitDegeri(cwd, ['config', '--get', `branch.${dal}.remote`]) ?? 'origin';
  const hedef = `${uzak} ${dal}`;
  return pushHedefi(hedef) ? hedef : undefined;
}

/** Reddedilen dış eylemin kartı: push → host git kapısı; diğerleri güvenliyse komut, değilse bilgi. */
export async function disRetOnerisi(d: DisRet, cwd: string): Promise<EylemOnerisi> {
  if (d.tur === 'git.push') {
    const hedef = await pushHedefiCoz(d.komut, cwd);
    if (hedef !== undefined) return { tur: 'git.push', hedef, neden: 'Sağlayıcı push\'u reddetti; host git kapısıyla yürütülür.' };
    return { tur: 'bilgi', neden: 'Sağlayıcı bir git push\'u reddetti; hedef çözülemedi.' };
  }
  return reddenOneri({ tur: d.tur, ozet: `Sağlayıcı reddetti: ${d.ozet}` }, d.komut);
}
