// AI atfı tarayıcısı (plan §7.4 S4 madde 3, §7.6): her sağlayıcının atfını yakalar, "claude
// adaptörü eklendi" gibi sıradan metni geçirir. Kurallar kanca istemcisine de aynen gömülür.
import type { AtifBulgusu, AtifKurali, CommitAtifi } from '@ofis/contracts';
import { taramaGit } from './profil.js';

export interface AtifKuralTanimi {
  kural: AtifKurali;
  desen: RegExp;
}

const AI_ADLARI = String.raw`claude|anthropic|codex|openai|chatgpt|gemini|antigravity|copilot|cursor`;

export const ATIF_KURALLARI: readonly AtifKuralTanimi[] = Object.freeze([
  {
    kural: 'trailer-ai',
    desen: new RegExp(
      String.raw`^[ \t]*(?:co-authored-by|authored-by|assisted-by|generated-by|signed-off-by)[ \t]*:.*(?:\b(?:${AI_ADLARI})\b|noreply@(?:anthropic|openai)\.com)`,
      'i',
    ),
  },
  {
    kural: 'ai-session-trailer',
    desen: /^[ \t]*(?:claude-session|claude-code-session|ai-assisted|ai-generated)[ \t]*:/i,
  },
  {
    kural: 'ai-eposta',
    desen: /\b[\w.+-]*noreply@(?:anthropic|openai)\.com\b|\bclaude@anthropic\.com\b|\bcopilot@github\.com\b|\bcursoragent@cursor\.com\b/i,
  },
  {
    kural: 'generated-with-ai',
    desen: new RegExp(
      String.raw`(?:generated|created|written|built|authored|co-authored)\s+(?:with|by)\s+\[?(?:claude(?:\s+code)?|anthropic|codex|openai|chatgpt|gemini|antigravity|copilot|cursor|ai\b)` +
        String.raw`|(?:claude(?:\s+code)?|anthropic|codex|gemini|antigravity|yapay\s+zeka|\bai)\s+ile\s+(?:üretildi|oluşturuldu|yazıldı)`,
      'i',
    ),
  },
  { kural: 'robot-emoji', desen: /\u{1F916}/u },
]);

/** Commit mesajındaki (ve yazar satırlarındaki) AI atıflarını satır satır tarar. */
export function atifTara(mesaj: string): AtifBulgusu[] {
  if (mesaj.length === 0) return [];
  const bulgular: AtifBulgusu[] = [];
  const satirlar = mesaj.replace(/\r\n?/g, '\n').split('\n');
  satirlar.forEach((satir, i) => {
    if (!satir) return;
    for (const { kural, desen } of ATIF_KURALLARI) {
      const m = desen.exec(satir);
      if (m) bulgular.push({ kural, satirNo: i + 1, eslesme: m[0].slice(0, 200) });
    }
  });
  return bulgular;
}

const KAYIT_AYRACI = '\x1e';
const ALAN_AYRACI = '\x1f';
/** Mesajın sonuna yazar ve işleyen eklenir: e-posta atfı da yakalanır. */
const LOG_BICIMI = `--format=%H${ALAN_AYRACI}%B${ALAN_AYRACI}Author: %an <%ae>%nCommitter: %cn <%ce>${KAYIT_AYRACI}`;

/**
 * `git log` aralığındaki commit'leri tarama profiliyle okuyup atıflı olanları döndürür.
 * `aralik` örn. `['abc..HEAD']` ya da `['main', '--not', '--remotes=origin']`.
 */
export async function commitleriTara(
  depo: string,
  aralik: readonly string[],
): Promise<{ sayi: number; atifli: CommitAtifi[] }> {
  const c = await taramaGit(depo, ['log', LOG_BICIMI, ...aralik, '--']);
  if (c.kod !== 0) throw new Error(`Commit'ler okunamadı (${c.kod})`);
  const atifli: CommitAtifi[] = [];
  let sayi = 0;
  for (const kayit of c.stdout.split(KAYIT_AYRACI)) {
    const [shaHam, mesaj, yazar] = kayit.split(ALAN_AYRACI);
    const sha = shaHam?.trim();
    if (!sha || mesaj === undefined) continue;
    sayi += 1;
    const bulgular = atifTara(`${mesaj}\n${yazar ?? ''}`);
    if (bulgular.length > 0) atifli.push({ sha, bulgular });
  }
  return { sayi, atifli };
}

/** §7.6 katman 3: koşu bitince `<önceki HEAD>..HEAD` taraması (önceki HEAD yoksa tüm geçmiş). */
export async function kosuSonrasiTara(
  depo: string,
  preHead: string | null,
): Promise<{ sayi: number; atifli: CommitAtifi[] }> {
  const head = await taramaGit(depo, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  if (head.kod !== 0) return { sayi: 0, atifli: [] };
  return commitleriTara(depo, preHead === null ? ['HEAD'] : [`${preHead}..HEAD`]);
}

/** Kanca istemcisine gömülecek kural kaynağı (tek doğruluk kaynağı bu dosya). */
export function kuralKaynaklari(): { kural: AtifKurali; kaynak: string; bayrak: string }[] {
  return ATIF_KURALLARI.map(({ kural, desen }) => ({ kural, kaynak: desen.source, bayrak: desen.flags }));
}
