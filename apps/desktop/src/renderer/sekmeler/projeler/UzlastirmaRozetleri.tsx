// Proje kartı uzlaştırma rozetleri (plan §22): yerel git, GitHub `pushed_at` ve kişisel katkı üç AYRI kanıttır;
// biri diğerinin yerine geçmez ve toplanmaz. Veri `proje.uzlastirma`'dan gelir; yoksa kart eski satırlarına döner.
import type { ProjeUzlastirmaSatiri } from '@ofis/contracts';
import { zamanMetni } from '../../ortak/bicim.js';
import type { PanoKarti } from './pano.js';

/** Kartı uzlaştırma satırıyla eşler: proje kimliği, depo kimliği, sonra ad. */
export function uzlastirmaSatiriBul(satirlar: readonly ProjeUzlastirmaSatiri[], kart: PanoKarti): ProjeUzlastirmaSatiri | null {
  return satirlar.find(s => s.projeId !== null && s.projeId === kart.id)
    ?? (kart.envanter === null ? undefined : satirlar.find(s => s.repoId !== null && s.repoId === kart.envanter?.id))
    ?? satirlar.find(s => s.ad === kart.ad)
    ?? null;
}

export function yerelGitMetni(git: ProjeUzlastirmaSatiri['git']): string {
  if (git === null) return 'Yerel git · bilinmiyor';
  if (git.gitYok) return 'Yerel git · git yok';
  const parcalar = ['Yerel git'];
  parcalar.push(git.sonCommit === null ? 'commit yok' : `son commit ${zamanMetni(git.sonCommit)}`);
  if (git.degisim !== null) parcalar.push(git.degisim === 0 ? 'temiz' : `${git.degisim} değişiklik`);
  return parcalar.join(' · ');
}

export function githubPushMetni(s: Pick<ProjeUzlastirmaSatiri, 'pushedAt' | 'githubArsivli'>): string {
  const t = s.pushedAt === null ? NaN : Date.parse(s.pushedAt);
  const parca = Number.isFinite(t) ? `GitHub push · ${zamanMetni(t)}` : 'GitHub push · bilinmiyor';
  return s.githubArsivli === true ? `${parca} · arşivli` : parca;
}

export function katkiMetni(katkilar: ProjeUzlastirmaSatiri['katkilar']): string {
  const say = (tur: 'commit' | 'pr') => katkilar.filter(k => k.kind === tur).reduce((t, k) => t + k.count, 0);
  if (katkilar.length === 0) return 'Kişisel katkı · yok';
  const kismi = katkilar.some(k => k.completeness !== 'complete');
  return `Kişisel katkı · ${say('commit')} commit · ${say('pr')} PR${kismi ? ' · kısmi' : ''}`;
}

export function UzlastirmaRozetleri({ satir }: { satir: ProjeUzlastirmaSatiri }) {
  return (
    <ul className="pano-rozetler" aria-label="Uzlaştırma kanıtları">
      <li className="rozet" data-kanit="yerel-git">{yerelGitMetni(satir.git)}</li>
      <li className="rozet" data-kanit="github-push">{githubPushMetni(satir)}</li>
      <li className="rozet" data-kanit="kisisel-katki">{katkiMetni(satir.katkilar)}</li>
    </ul>
  );
}
