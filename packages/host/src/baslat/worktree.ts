// M13 isteğe bağlı worktree (plan §16 M13): `calisanlar[].worktree` / `projeler.<id>.sorumlu.worktree`
// açıksa (varsayılan kapalı) tam erişimli koşu, proje deposunun yeni `git worktree`'sinde çalışır
// (dal `ofis/kosu-<runId>`). Açılamazsa koşu başlamaz (sessizce ana depoya düşmez). Sonunda değişiklik
// özetiyle masaüstü kartı açılır; worktree/dal otomatik silinmez, birleştirmez, push yapmaz.
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { EylemOnerisi, KosuSonucu, KosuTanimi, OfisYaml } from '@ofis/contracts';
import type { OlayYazici } from '../olayYazici.js';
import type { KosuKancalari, KosuSonrasiBilgi } from '../orkestrasyon/kosu.js';
import { surecOrtami } from '../surec/ortam.js';
import { varsayilanCalistirici, type KomutCalistirici } from '../surec/gozlem.js';

const GIT = '/usr/bin/git';
const RUN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export interface WorktreeKurulumu {
  etkin: () => OfisYaml | null;
  veriDizini: string;
  yazici: Pick<OlayYazici, 'yaz'>;
  /** Koşunun eylem kartı (kalkan önerileri); bilgi kartı olarak açılır. */
  kart: (runId: string, oneri: EylemOnerisi) => Promise<void>;
  log: (s: string) => void;
  git?: KomutCalistirici;
  saat?: () => number;
}

interface Acik { kok: string; yol: string; dal: string; taban: string }

/** Koşunun çalışanı için worktree açık mı (rol çalışanı ya da proje sorumlusu; çalışan id = proje id). */
export function worktreeIstendiMi(veri: OfisYaml | null, t: KosuTanimi): boolean {
  if (t.erisim !== 'tam') return false;
  const rol = veri?.calisanlar?.find(c => c.id === t.calisanId);
  if (rol !== undefined) return rol.worktree === true;
  return veri?.projeler?.[t.calisanId]?.sorumlu?.worktree === true;
}

export function worktreeKancalariKur(k: WorktreeKurulumu, temel: KosuKancalari): KosuKancalari {
  const git = k.git ?? varsayilanCalistirici(surecOrtami(process.env, { ek: { GIT_TERMINAL_PROMPT: '0' } }), 60_000);
  const saat = k.saat ?? Date.now;
  const acik = new Map<string, Acik>();
  const calistir = async (args: readonly string[], cwd: string): Promise<string> => {
    const r = await git(GIT, args, cwd);
    if (r.kod !== 0) throw new Error('git başarısız');
    return r.cikti.trim();
  };

  async function ac(t: KosuTanimi): Promise<void> {
    if (!RUN.test(t.runId)) throw new Error('Worktree: geçersiz koşu kimliği');
    const kok = realpathSync(t.cwd);
    const ust = await calistir(['rev-parse', '--show-toplevel'], kok).catch(() => '');
    if (ust === '' || realpathSync(ust) !== kok) throw new Error('Worktree: koşu klasörü git deposu kökü değil');
    const taban = await calistir(['rev-parse', '--verify', 'HEAD^{commit}'], kok);
    const yol = join(k.veriDizini, 'worktree', t.runId);
    const dal = `ofis/kosu-${t.runId}`;
    await calistir(['worktree', 'add', '-b', dal, yol, taban], kok);
    acik.set(t.runId, { kok, yol: realpathSync(yol), dal, taban });
    t.cwd = realpathSync(yol);
  }

  async function kartAc(t: KosuTanimi, a: Acik, s: KosuSonucu): Promise<void> {
    const durum = await calistir(['status', '--porcelain'], a.yol).catch(() => null);
    const commit = await calistir(['rev-list', '--count', `${a.taban}..HEAD`], a.yol).catch(() => null);
    const degisen = durum === null ? null : durum.split('\n').filter(x => x.trim() !== '').length;
    const yeni = commit === null || !/^\d+$/.test(commit) ? null : Number(commit);
    try {
      k.yazici.yaz({ type: 'worktree.hazir', ts: saat(), runId: t.runId, dal: a.dal, degisenDosya: degisen, yeniCommit: yeni, sonuc: s.durum });
    } catch {
      k.log('worktree olayı yazılamadı');
    }
    const neden = `Koşu ayrı worktree'de bitti (dal ${a.dal}): ${degisen ?? '?'} değişen dosya, ${yeni ?? '?'} yeni commit. `
      + 'İnceleyip ana depoya elle birleştir; worktree ve dal otomatik silinmez.';
    await k.kart(t.runId, { tur: 'bilgi', neden: neden.slice(0, 500) }).catch(() => k.log('worktree kartı açılamadı'));
  }

  return {
    ...(temel.ekTalimat === undefined ? {} : { ekTalimat: (t) => temel.ekTalimat?.(t) ?? '' }),
    async once(t) {
      if (worktreeIstendiMi(k.etkin(), t)) await ac(t);
      return temel.once?.(t);
    },
    async sonra(t: KosuTanimi, s: KosuSonucu, ek?: KosuSonrasiBilgi) {
      await temel.sonra?.(t, s, ek);
      const a = acik.get(t.runId);
      if (a === undefined) return;
      acik.delete(t.runId);
      await kartAc(t, a, s);
    },
  };
}
