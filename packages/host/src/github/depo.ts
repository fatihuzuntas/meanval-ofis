// SQLite GitHub envanter deposu: repo_inventory, contribution, inventory_sync (plan §25.1).
import { randomUUID } from 'node:crypto';
import type {
  EnvanterDurumu,
  KapsamDurumu,
  KatkiKaydi,
  KatkiTamlik,
  KatkiTuru,
  RepoKlonDurumu,
  RepoRolu,
  RepoYetki,
  SenkronDurumu,
  SenkronOzeti,
} from '@ofis/contracts';
import type { Db } from '../db.js';
import { katkiSatirEtiketi } from './eslestir.js';
import type { HamKatkiKaydi } from './katki.js';
import type { MevcutRepoKaydi, RepoMetadata } from './tekillestir.js';

interface RepoSatiri {
  id: string;
  node_id: string | null;
  full_name: string;
  normalized_full_name: string;
  owner: string;
  roles_json: string;
  viewer_permission: string | null;
  local_path: string | null;
  clone_state: string;
  suggested_state: string;
  pushed_at: string | null;
  observed_at: number;
  coverage: string;
  metadata_json: string;
}

interface KatkiSatiri {
  id: string;
  repo_id: string;
  actor: string;
  kind: string;
  count: number;
  merged_count: number | null;
  window_start: string;
  window_end: string;
  source: string;
  completeness: string;
  observed_at: number;
}

interface SenkronSatiri {
  id: string;
  scope: string;
  started_at: number;
  ended_at: number | null;
  status: string;
  cursor_json: string | null;
  counts_json: string;
  coverage_json: string;
  last_error: string | null;
}

export interface TohumRepoSatiri {
  fullName: string;
  nodeId?: string | null;
  roles: RepoRolu[];
  suggestedState: EnvanterDurumu;
  localPath?: string | null;
  ownerType?: RepoMetadata['ownerType'];
  isFork?: boolean;
  isArchived?: boolean;
  isPrivate?: boolean;
  pushedAt?: string | null;
}

const REPO_EKLE_SQL = `INSERT INTO repo_inventory (
  id, node_id, full_name, normalized_full_name, owner, roles_json, viewer_permission,
  local_path, clone_state, suggested_state, pushed_at, observed_at, coverage, metadata_json
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const REPO_GUNCELLE_SQL = `UPDATE repo_inventory
  SET node_id = COALESCE(?, node_id), full_name = ?, normalized_full_name = ?, owner = ?,
      roles_json = ?, viewer_permission = ?, local_path = COALESCE(?, local_path),
      clone_state = ?, suggested_state = ?, pushed_at = ?, observed_at = ?,
      coverage = ?, metadata_json = ?
  WHERE id = ?`;

const KATKI_UPSERT_SQL = `INSERT INTO contribution (
  id, repo_id, actor, kind, count, merged_count,
  window_start, window_end, source, completeness, observed_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(repo_id, actor, kind, window_start, window_end, source)
DO UPDATE SET count = excluded.count, merged_count = excluded.merged_count,
  completeness = excluded.completeness, observed_at = excluded.observed_at`;

export class EnvanterDeposu {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  tumRepolar(): MevcutRepoKaydi[] {
    return this.#db.all<RepoSatiri>('SELECT * FROM repo_inventory ORDER BY normalized_full_name ASC').map(satirdanRepo);
  }

  repoBul(idVeyaNormAd: string): MevcutRepoKaydi | null {
    const satir = this.#db.get<RepoSatiri>(
      'SELECT * FROM repo_inventory WHERE id = ? OR node_id = ? OR normalized_full_name = ? LIMIT 1',
      idVeyaNormAd,
      idVeyaNormAd,
      idVeyaNormAd.toLowerCase(),
    );
    return satir ? satirdanRepo(satir) : null;
  }

  /** Birleştirilmiş repo listesini tek transaction içinde kaydeder; hiçbir eski satırı silmez. */
  repolariKaydet(kayitlar: readonly MevcutRepoKaydi[]): void {
    this.#db.tx(() => {
      for (const k of kayitlar) {
        const mevcut = this.#db.get<{ id: string }>(
          'SELECT id FROM repo_inventory WHERE id = ? OR (node_id IS NOT NULL AND node_id = ?) OR normalized_full_name = ? LIMIT 1',
          k.id,
          k.nodeId,
          k.normalizedFullName,
        );
        const rolesJson = JSON.stringify(k.roles);
        const metaJson = JSON.stringify(k.metadata);
        if (mevcut) {
          this.#db.run(
            REPO_GUNCELLE_SQL,
            k.nodeId, k.fullName, k.normalizedFullName, k.owner, rolesJson, k.viewerPermission,
            k.localPath, k.cloneState, k.suggestedState, k.pushedAt, k.observedAt, k.coverage, metaJson, mevcut.id,
          );
        } else {
          this.#db.run(
            REPO_EKLE_SQL,
            k.id, k.nodeId, k.fullName, k.normalizedFullName, k.owner, rolesJson, k.viewerPermission,
            k.localPath, k.cloneState, k.suggestedState, k.pushedAt, k.observedAt, k.coverage, metaJson,
          );
        }
      }
    });
  }

  /** Tohum envanter satırlarını (ör. §22.5 120 kayıt) mevcut kayıtları ezmeden içe aktarır. */
  tohumIceAktar(satirlar: readonly TohumRepoSatiri[], gozlemMs = Date.now()): number {
    let eklenen = 0;
    this.#db.tx(() => {
      for (const s of satirlar) {
        const fullName = s.fullName.trim();
        if (!fullName.includes('/')) continue;
        const norm = fullName.toLowerCase();
        if (this.#db.get('SELECT 1 FROM repo_inventory WHERE normalized_full_name = ? LIMIT 1', norm)) continue;
        const localPath = s.localPath ?? null;
        const metadata: RepoMetadata = {
          ownerType: s.ownerType ?? 'Unknown',
          isFork: s.isFork ?? false,
          parentRepo: null,
          isArchived: s.isArchived ?? false,
          isPrivate: s.isPrivate ?? true,
          language: null,
          aliases: [],
          sourceScopes: ['seed'],
          accessUnverified: false,
        };
        this.#db.run(
          REPO_EKLE_SQL,
          s.nodeId ? `gh:${s.nodeId}` : `gh-name:${norm}`,
          s.nodeId ?? null,
          fullName,
          norm,
          fullName.split('/')[0] ?? '',
          JSON.stringify([...new Set(s.roles)].sort()),
          null,
          localPath,
          localPath ? 'local' : 'remote',
          s.suggestedState,
          s.pushedAt ?? null,
          gozlemMs,
          'reconcile_needed',
          JSON.stringify(metadata),
        );
        eklenen++;
      }
    });
    return eklenen;
  }

  /** Uzak repo için kullanıcı durum veya kurum override'ını metadata_json içinde saklar (v4 §26.3, §25.1). */
  overrideAyarla(
    repoId: string,
    degisiklik: { durumOverride?: EnvanterDurumu | null; kurumOverride?: string | null },
  ): boolean {
    const kayit = this.repoBul(repoId);
    if (!kayit) return false;
    const yeniMeta: RepoMetadata = {
      ...kayit.metadata,
      ...(degisiklik.durumOverride !== undefined ? { durumOverride: degisiklik.durumOverride } : {}),
      ...(degisiklik.kurumOverride !== undefined ? { kurumOverride: degisiklik.kurumOverride } : {}),
    };
    return this.#db.run('UPDATE repo_inventory SET metadata_json = ? WHERE id = ?', JSON.stringify(yeniMeta), kayit.id).changes > 0;
  }

  katkilariKaydet(katkilar: readonly HamKatkiKaydi[], gozlemMs: number): number {
    let yazilan = 0;
    this.#db.tx(() => {
      for (const k of katkilar) {
        const repo = this.#db.get<{ id: string }>(
          'SELECT id FROM repo_inventory WHERE (node_id IS NOT NULL AND node_id = ?) OR normalized_full_name = ? LIMIT 1',
          k.repoNodeId,
          k.repoFullName.toLowerCase(),
        );
        if (!repo) continue;
        this.#db.run(
          KATKI_UPSERT_SQL,
          randomUUID(), repo.id, k.actor, k.kind, k.count, k.mergedCount,
          k.windowStart, k.windowEnd, k.source, k.completeness, gozlemMs,
        );
        yazilan++;
      }
    });
    return yazilan;
  }

  katkilarHaritasi(): Map<string, KatkiKaydi[]> {
    const harita = new Map<string, KatkiKaydi[]>();
    for (const s of this.#db.all<KatkiSatiri>('SELECT * FROM contribution ORDER BY window_end DESC, kind ASC')) {
      const kind = s.kind as KatkiTuru;
      const oge: KatkiKaydi = {
        id: s.id,
        repoId: s.repo_id,
        actor: s.actor,
        kind,
        count: s.count,
        mergedCount: s.merged_count,
        windowStart: s.window_start,
        windowEnd: s.window_end,
        source: s.source,
        completeness: s.completeness as KatkiTamlik,
        observedAt: s.observed_at,
        etiket: katkiSatirEtiketi({
          kind, count: s.count, mergedCount: s.merged_count,
          windowStart: s.window_start, windowEnd: s.window_end, completeness: s.completeness,
        }),
      };
      const liste = harita.get(s.repo_id);
      if (liste) liste.push(oge);
      else harita.set(s.repo_id, [oge]);
    }
    return harita;
  }

  senkronBaslat(id: string, kapsam: string, baslangicMs: number): void {
    this.#db.run(
      `INSERT INTO inventory_sync (id, scope, started_at, ended_at, status, cursor_json, counts_json, coverage_json, last_error)
       VALUES (?, ?, ?, NULL, 'running', NULL, '{}', '{}', NULL)`,
      id, kapsam, baslangicMs,
    );
  }

  senkronTamamla(ozet: SenkronOzeti, cursor?: unknown): void {
    const sonHata = ozet.hatalar.at(-1)?.mesaj ?? null;
    this.#db.run(
      `UPDATE inventory_sync
       SET ended_at = ?, status = ?, cursor_json = ?, counts_json = ?, coverage_json = ?, last_error = ?
       WHERE id = ?`,
      ozet.bitisMs,
      ozet.durum,
      cursor !== undefined ? JSON.stringify(cursor) : null,
      JSON.stringify({ sayilar: ozet.sayilar, kapsamFarki: ozet.kapsamFarki }),
      JSON.stringify({
        eksikSenkron: ozet.eksikSenkron,
        eksikSenkronEtiketi: ozet.eksikSenkronEtiketi,
        kisitliOrgler: ozet.kisitliOrgler,
        bosOrgler: ozet.bosOrgler,
        hizSiniri: ozet.hizSiniri,
        hatalar: ozet.hatalar,
        sonBasariliMs: ozet.sonBasariliMs,
      }),
      sonHata,
      ozet.id,
    );
  }

  sonBasariliSenkronMs(): number | null {
    return (
      this.#db.get<{ ended_at: number | null }>(
        "SELECT ended_at FROM inventory_sync WHERE status = 'complete' AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1",
      )?.ended_at ?? null
    );
  }

  sonSenkron(): SenkronOzeti | null {
    const s = this.#db.get<SenkronSatiri>(
      "SELECT * FROM inventory_sync WHERE status != 'running' ORDER BY started_at DESC, rowid DESC LIMIT 1",
    );
    if (!s) return null;
    const counts = jsonNesne(s.counts_json) as { sayilar?: SenkronOzeti['sayilar']; kapsamFarki?: SenkronOzeti['kapsamFarki'] };
    const cov = jsonNesne(s.coverage_json) as Partial<SenkronOzeti>;
    if (!counts.sayilar || !counts.kapsamFarki) return null;
    return {
      id: s.id,
      kapsam: s.scope,
      durum: s.status as SenkronDurumu,
      baslangicMs: s.started_at,
      bitisMs: s.ended_at,
      eksikSenkron: Boolean(cov.eksikSenkron),
      eksikSenkronEtiketi: cov.eksikSenkronEtiketi ?? null,
      sayilar: counts.sayilar,
      kapsamFarki: counts.kapsamFarki,
      kisitliOrgler: cov.kisitliOrgler ?? [],
      bosOrgler: cov.bosOrgler ?? [],
      hizSiniri: cov.hizSiniri ?? null,
      hatalar: cov.hatalar ?? [],
      sonBasariliMs: cov.sonBasariliMs ?? null,
    };
  }
}

function satirdanRepo(s: RepoSatiri): MevcutRepoKaydi {
  const m = jsonNesne(s.metadata_json);
  const metadata: RepoMetadata = {
    ownerType: m['ownerType'] === 'User' || m['ownerType'] === 'Organization' ? m['ownerType'] : 'Unknown',
    isFork: Boolean(m['isFork']),
    parentRepo: typeof m['parentRepo'] === 'string' ? m['parentRepo'] : null,
    isArchived: Boolean(m['isArchived']),
    isPrivate: Boolean(m['isPrivate']),
    language: typeof m['language'] === 'string' ? m['language'] : null,
    aliases: Array.isArray(m['aliases']) ? m['aliases'].map(String) : [],
    sourceScopes: Array.isArray(m['sourceScopes']) ? m['sourceScopes'].map(String) : [],
    accessUnverified: Boolean(m['accessUnverified']),
    ...(typeof m['durumOverride'] === 'string' ? { durumOverride: m['durumOverride'] as EnvanterDurumu } : {}),
    ...(typeof m['kurumOverride'] === 'string' ? { kurumOverride: m['kurumOverride'] } : {}),
  };
  // M2'nin GitHub arşiv bayrağından ürettiği varsayılanı düzelt; tohum önerisini koru.
  const eskiGithubVarsayilani = s.suggested_state === 'arsiv' && !metadata.sourceScopes.includes('seed') &&
    metadata.sourceScopes.some((k) => /^(user\/repos:|orgs\/|graphql:contributions$)/.test(k));
  return {
    id: s.id,
    nodeId: s.node_id,
    fullName: s.full_name,
    normalizedFullName: s.normalized_full_name,
    owner: s.owner,
    roles: jsonDizi(s.roles_json) as RepoRolu[],
    viewerPermission: (s.viewer_permission as RepoYetki | null) ?? null,
    localPath: s.local_path,
    cloneState: s.clone_state as RepoKlonDurumu,
    suggestedState: eskiGithubVarsayilani ? 'beklemede' : s.suggested_state as EnvanterDurumu,
    pushedAt: s.pushed_at,
    observedAt: s.observed_at,
    coverage: s.coverage as KapsamDurumu,
    metadata,
  };
}

function jsonDizi(metin: string): unknown[] {
  try {
    const p: unknown = JSON.parse(metin);
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}

function jsonNesne(metin: string): Record<string, unknown> {
  try {
    const p: unknown = JSON.parse(metin);
    return typeof p === 'object' && p !== null && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
