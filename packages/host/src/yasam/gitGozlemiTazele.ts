import type { ProjeTanimi } from '@ofis/contracts';
import type { Db } from '../db.js';
import { gitEtkinligi, projeKoku, type GitGozlemi } from './git.js';
import { envanterYerelYolu } from './yol.js';

export interface GitTazelemeSecenekleri {
  db: Db;
  dosyaYolu: string;
  gitOku?: (yol: string) => Promise<GitGozlemi | null>;
}

/** Kabul anında yalnız hedef projenin git gözlemini yeniler; okunamazsa eski commit kanıtı kalmaz. */
export async function gitGozlemiTazele(
  gozlemler: Map<string, { yol: string; git: GitGozlemi | null }>, id: string, proje: ProjeTanimi,
  sec: GitTazelemeSecenekleri,
): Promise<void> {
  const yol = proje.yol ? projeKoku(proje.yol, sec.dosyaYolu) : envanterYerelYolu(sec.db, proje.repoId);
  if (!yol) {
    gozlemler.delete(id);
    return;
  }
  gozlemler.set(id, { yol, git: await (sec.gitOku ?? gitEtkinligi)(yol) });
}
