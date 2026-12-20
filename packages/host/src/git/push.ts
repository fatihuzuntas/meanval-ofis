// Onaylı push'u host yürütür (plan §7.4 "22 Kas kararı", §7.5 `git.push`): önce tarama profiliyle
// kart (ön kontrol + atıf taraması), onaydan sonra aynı denetim yeniden ve push profiliyle
// `git push <uzak> <dal>`. Deponun pre-push kancası çalışmaz; kart bunu söyler.
import { createHash } from 'node:crypto';
import { GitPushKartiSemasi, type GitPushKarti, type GitPushSonucu } from '@ofis/contracts';
import { commitleriTara } from './atif.js';
import type { DepoBekcisi } from './bekci.js';
import { gitCalistir } from './calistir.js';
import { configCoz, pushArgumanlari, pushOnKontrol, pushOrtami, taramaGit } from './profil.js';

export interface PushHedefi {
  uzak: string;
  dal: string;
}

const UZAK_DESENI = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
const CIKTI_SINIRI = 8000;
export const PUSH_ONAY_DEGISTI = 'Kaynak commit veya push hedefi değişti. Yeni onay gerekli.';
/** Yerel (dosya) taşıyıcıda uzak taraf da yerel süreçtir: onun kancaları da kapatılır. */
const YEREL_RECEIVE_PACK = 'git -c core.hooksPath=/dev/null -c core.fsmonitor=false receive-pack';

/** git'in kuralı: `://` yoksa ve (':' yoksa ya da ilk ':'dan önce '/' varsa) yerel yoldur. */
export function yerelTasiyiciMi(url: string): boolean {
  if (url.startsWith('file://')) return true;
  if (url.includes('://')) return false;
  const iki = url.indexOf(':');
  const egik = url.indexOf('/');
  return iki === -1 || (egik !== -1 && egik < iki);
}

async function dalDogrula(depo: string, dal: string): Promise<boolean> {
  if (dal.startsWith('-') || dal.length > 200) return false;
  const c = await taramaGit(depo, ['check-ref-format', `refs/heads/${dal}`]);
  return c.kod === 0;
}

export interface PushOnayi {
  sha: string;
  ref: string;
  adresOzeti: string;
}

interface Hazirlik {
  kart: GitPushKarti;
  yerel: boolean;
  adres: string;
  onay: PushOnayi | undefined;
}

async function hazirla(depo: string, hedef: PushHedefi, bekci?: DepoBekcisi, env?: NodeJS.ProcessEnv): Promise<Hazirlik> {
  bekci?.dogrula(depo);
  const nedenler: string[] = [];
  let yerel = false;
  let adres = '';
  const bitir = (uyarilar: string[] = [], commitSayisi = 0, atifli: GitPushKarti['atifli'] = [],
    onay?: PushOnayi): Hazirlik => ({
    kart: GitPushKartiSemasi.parse({
      uzak: hedef.uzak, dal: hedef.dal, commitSayisi,
      izin: nedenler.length === 0, nedenler, uyarilar, atifli,
    }),
    yerel, adres, onay,
  });
  if (!UZAK_DESENI.test(hedef.uzak)) nedenler.push('geçersiz uzak adı');
  if (!(await dalDogrula(depo, hedef.dal))) nedenler.push('geçersiz dal adı');
  if (nedenler.length > 0) return bitir();

  const on = await pushOnKontrol(depo);
  nedenler.push(...on.nedenler);
  if (nedenler.some((n) => n.startsWith('git-config-okunamadi'))) return bitir(on.uyarilar);

  const uzaklar = await taramaGit(depo, ['remote']);
  if (uzaklar.kod !== 0 || !uzaklar.stdout.split('\n').map((s) => s.trim()).includes(hedef.uzak)) {
    nedenler.push(`uzak tanımlı değil: ${hedef.uzak}`);
    return bitir(on.uyarilar);
  }
  const urlArgs = ['remote', 'get-url', '--push', '--all', '--', hedef.uzak];
  const url = env === undefined ? await taramaGit(depo, urlArgs) : await gitCalistir(['-C', depo, ...urlArgs], { env });
  adres = url.stdout.trim();
  if (url.kod !== 0 || adres === '') nedenler.push('uzak adresi okunamadı');
  else if (/[\r\n]/.test(adres)) nedenler.push('birden fazla push adresi tanımlı');
  else if (/^[A-Za-z][A-Za-z0-9+.-]*::/.test(adres)) nedenler.push('uzak yardımcı taşıyıcısı (<taşıyıcı>::) desteklenmez');
  yerel = adres !== '' && yerelTasiyiciMi(adres);

  const dalRef = `refs/heads/${hedef.dal}`;
  const dalVar = await taramaGit(depo, ['rev-parse', '--verify', '--quiet', `${dalRef}^{commit}`]);
  if (dalVar.kod !== 0) {
    nedenler.push(`yerel dal yok: ${hedef.dal}`);
    return bitir(on.uyarilar);
  }
  const sha = dalVar.stdout.trim();
  const onay = { sha, ref: dalRef, adresOzeti: createHash('sha256').update(adres).digest('base64url') };
  const tarama = await commitleriTara(depo, [sha, '--not', `--remotes=${hedef.uzak}`]);
  if (tarama.atifli.length > 0) nedenler.push('AI atıflı commit var; push reddedildi');
  return bitir(on.uyarilar, tarama.sayi, tarama.atifli, onay);
}

/** Kart içeriği: yürütmeden ön kontrol, atıf taraması ve "pre-push çalışmaz" uyarısı. */
export async function pushKartiHazirla(depo: string, hedef: PushHedefi, bekci?: DepoBekcisi): Promise<GitPushKarti> {
  return (await hazirla(depo, hedef, bekci)).kart;
}

export async function pushOnayiHazirla(
  depo: string, hedef: PushHedefi, bekci?: DepoBekcisi, temelOrtam?: NodeJS.ProcessEnv,
) {
  const { kart, onay } = await hazirla(depo, hedef, bekci, pushOrtami(temelOrtam));
  return { kart, onay };
}

export interface PushYurutSecenekleri {
  onay?: PushOnayi;
  bekci?: DepoBekcisi;
  temelOrtam?: NodeJS.ProcessEnv;
  zamanAsimiMs?: number;
}

/** Onaylanmış kartı yürütür; denetimler yürütme anında yeniden yapılır (kapalı başarısızlık). */
export async function onayliPushYurut(depo: string, hedef: PushHedefi, sec: PushYurutSecenekleri = {}): Promise<GitPushSonucu> {
  const env = pushOrtami(sec.temelOrtam);
  const { kart, yerel, adres, onay } = await hazirla(depo, hedef, sec.bekci, env);
  const eski = sec.onay;
  if (eski && (!onay || eski.sha !== onay.sha || eski.ref !== onay.ref || eski.adresOzeti !== onay.adresOzeti)) {
    return { ok: false, neden: PUSH_ONAY_DEGISTI, kart };
  }
  if (!kart.izin || !onay) return { ok: false, neden: kart.nedenler.join('; '), kart };
  const yonlendirmeler = await gitCalistir(
    ['-C', depo, 'config', '--includes', '--null', '--get-regexp', '^url\\..*\\.(insteadof|pushinsteadof)$'], { env },
  );
  if (yonlendirmeler.kod > 1 || configCoz(yonlendirmeler.stdout).some(k => k.deger && adres.startsWith(k.deger))) {
    return { ok: false, neden: 'Sabit push adresi yeniden yönlendiriliyor.', kart };
  }

  const izlemeRef = `refs/remotes/${hedef.uzak}/${hedef.dal}`;
  const izleme = await taramaGit(depo, ['config', '--get-all', `remote.${hedef.uzak}.fetch`]);
  const standartIzleme = izleme.stdout.split('\n').includes(`+refs/heads/*:refs/remotes/${hedef.uzak}/*`);
  const oncekiIz = standartIzleme ? await taramaGit(depo, ['rev-parse', '--verify', '--quiet', izlemeRef]) : undefined;
  const c = await gitCalistir([
    ...pushArgumanlari(), '-C', depo, 'push', '--porcelain', ...(yerel ? [`--receive-pack=${YEREL_RECEIVE_PACK}`] : []),
    '--', adres, `${onay.sha}:${onay.ref}`,
  ], { env, zamanAsimiMs: sec.zamanAsimiMs ?? 5 * 60_000 });
  const cikti = `${c.stdout}${c.stderr}`.trim().slice(0, CIKTI_SINIRI);
  if (c.kod !== 0) return { ok: false, neden: `git push başarısız (${c.kod}): ${cikti.split('\n').slice(-3).join(' | ')}`, kart };
  if (oncekiIz) {
    const onceki = oncekiIz.kod === 0 ? oncekiIz.stdout.trim() : '0'.repeat(onay.sha.length);
    await taramaGit(depo, ['update-ref', izlemeRef, onay.sha, onceki]).catch(() => undefined);
  }
  return { ok: true, cikti };
}
