// Netleştirme kanıt özeti (saf): yalnız kalıcı olguları kanonik JSON'a çevirip SHA-256 alır.
// `pushed_at`, gözlem zamanı (`bitisDogrulamaAt`, `observed_at`), `kalanGun` ve geçici `canli` durumu özete girmez;
// yoksa her taramada elenmiş adaylar gereksiz yeniden açılır.
import { createHash } from 'node:crypto';
import type { NetlestirmeAdayTuru, NetlestirmeUyeKaniti } from '@ofis/contracts';

/** Deterministik anahtar sıralı JSON dizgesi (nesne anahtarları ASCII sıralı). */
export function kararliJson(deger: unknown): string {
  if (deger === null || typeof deger !== 'object') return JSON.stringify(deger);
  if (Array.isArray(deger)) return `[${deger.map((x) => kararliJson(x)).join(',')}]`;
  const kayit = deger as Record<string, unknown>;
  const anahtarlar = Object.keys(kayit).sort();
  const parcalar: string[] = [];
  for (const k of anahtarlar) {
    const v = kayit[k];
    if (v === undefined) continue;
    parcalar.push(`${JSON.stringify(k)}:${kararliJson(v)}`);
  }
  return `{${parcalar.join(',')}}`;
}

export interface KanitOzetGirdisi {
  anahtar: string;
  tur: NetlestirmeAdayTuru;
  kanit: NetlestirmeUyeKaniti;
  /** Üyenin kanıtlı doğrudan eşleşmeleri (Coolify, repo, klasör, proje, müşteri). */
  eslesmeler?: readonly string[];
}

const siraliTekil = (liste: readonly string[]): string[] => [...new Set(liste)].sort();

/** Yalnız kalıcı olgular: kimlik, remote/repo, kayıtlı alanlar, Coolify, kayıt şirketi, üyelik eşleşmeleri. */
export function kanonikKanit(g: KanitOzetGirdisi): Record<string, unknown> {
  return {
    anahtar: g.anahtar,
    tur: g.tur,
    repo: g.kanit.repo,
    fqdnler: siraliTekil(g.kanit.fqdnler),
    yerelYol: g.kanit.yerelYol,
    panelId: g.kanit.panelId,
    uygulamaUuid: g.kanit.uygulamaUuid,
    kayitSirketi: g.kanit.kayitSirketi,
    musteriId: g.kanit.musteriId,
    projeId: g.kanit.projeId,
    kurumId: g.kanit.kurumId,
    ortakRepo: g.kanit.ortakRepo,
    worktreeMi: g.kanit.worktreeMi,
    eslesmeler: siraliTekil(g.eslesmeler ?? []),
  };
}

/** SHA-256 hex (64 karakter). Zaman alanları (pushed_at, gözlem zamanı, kalan gün) değişince aynı kalır. */
export function kanitOzetiHesapla(g: KanitOzetGirdisi): string {
  return createHash('sha256').update(kararliJson(kanonikKanit(g))).digest('hex');
}

/** Kısa geri dönülmez özet (approval/mutation_key için; ham küme/alan adı sızmaz). */
export function kisaOzet(metin: string, uzunluk = 16): string {
  return createHash('sha256').update(metin).digest('hex').slice(0, uzunluk);
}
