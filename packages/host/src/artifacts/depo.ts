// artifact tablosu deposu (plan §25.1).
import { ArtifactSemasi, type ArtifactKaydi, type ArtifactTuru } from '@ofis/contracts';
import type { Db } from '../db.js';

interface ArtifactSatiri {
  id: string;
  run_id: string;
  project_id: string | null;
  kind: string;
  source_path: string | null;
  local_path: string;
  mime: string;
  size: number;
  hash: string;
  width: number | null;
  height: number | null;
  provider: string;
  requested_model: string | null;
  effective_model: string | null;
  parent_artifact_id: string | null;
  created_at: number;
}

function kayda(s: ArtifactSatiri): ArtifactKaydi {
  return ArtifactSemasi.parse({
    id: s.id, runId: s.run_id, projectId: s.project_id, kind: s.kind as ArtifactTuru, sourcePath: s.source_path,
    localPath: s.local_path, mime: s.mime, size: s.size, hash: s.hash, width: s.width, height: s.height,
    producerProvider: s.provider, requestedModel: s.requested_model, effectiveModel: s.effective_model,
    parentArtifactId: s.parent_artifact_id, createdAt: s.created_at,
  });
}

export class ArtifactDeposu {
  readonly #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }

  kosuVarMi(runId: string): boolean {
    return this.#db.get('SELECT 1 AS x FROM run WHERE id = ?', runId) !== undefined;
  }

  hashVarMi(runId: string, hash: string): boolean {
    return this.#db.get('SELECT 1 AS x FROM artifact WHERE run_id = ? AND hash = ?', runId, hash) !== undefined;
  }

  ekle(a: ArtifactKaydi): void {
    this.#db.run(
      `INSERT INTO artifact(id, run_id, project_id, kind, source_path, local_path, mime, size, hash, width, height,
         provider, requested_model, effective_model, parent_artifact_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      a.id, a.runId, a.projectId, a.kind, a.sourcePath, a.localPath, a.mime, a.size, a.hash, a.width, a.height,
      a.producerProvider, a.requestedModel, a.effectiveModel, a.parentArtifactId, a.createdAt,
    );
  }

  getir(id: string): ArtifactKaydi | undefined {
    const s = this.#db.get<ArtifactSatiri>('SELECT * FROM artifact WHERE id = ?', id);
    return s === undefined ? undefined : kayda(s);
  }

  liste(runId?: string): ArtifactKaydi[] {
    const satirlar =
      runId === undefined
        ? this.#db.all<ArtifactSatiri>('SELECT * FROM artifact ORDER BY created_at, rowid')
        : this.#db.all<ArtifactSatiri>('SELECT * FROM artifact WHERE run_id = ? ORDER BY created_at, rowid', runId);
    return satirlar.map(kayda);
  }
}
