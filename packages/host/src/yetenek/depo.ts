// capability_probe deposu (plan §23.4, §25.1). Geçmiş tutulur; "geçerli" kayıt anahtar başına sonuncudur.
import { randomUUID } from 'node:crypto';
import type { KanitDuzeyi, ProbeDurumu, YetenekSaglayici, YetenekTasiyici } from '@ofis/contracts';
import type { Db } from '../db.js';

export interface ProbeGirdisi {
  capabilityId: string;
  provider: YetenekSaglayici;
  accountRef: string;
  model: string | null;
  transport: YetenekTasiyici;
  providerVersion: string | null;
  profileHash: string;
  status: ProbeDurumu;
  evidenceLevel: KanitDuzeyi;
  evidenceRef: string | null;
  observedAt: number;
  /** Sırsız sonuç (sayılar, bayraklar); sunucu adı, yol, değer yok. */
  result: Record<string, unknown>;
}

export interface ProbeKaydi extends ProbeGirdisi {
  id: string;
}

interface ProbeSatiri {
  id: string;
  capability_id: string;
  provider: string;
  account_ref: string;
  model: string | null;
  transport: string;
  provider_version: string | null;
  profile_hash: string;
  status: string;
  evidence_level: string;
  evidence_ref: string | null;
  observed_at: number;
  result_json: string;
}

function kayda(s: ProbeSatiri): ProbeKaydi {
  let result: Record<string, unknown> = {};
  try {
    const j: unknown = JSON.parse(s.result_json);
    if (typeof j === 'object' && j !== null && !Array.isArray(j)) result = j as Record<string, unknown>;
  } catch {
    // CHECK(json_valid) bunu engeller; yine de çökme
  }
  return {
    id: s.id,
    capabilityId: s.capability_id,
    provider: s.provider as YetenekSaglayici,
    accountRef: s.account_ref,
    model: s.model,
    transport: s.transport as YetenekTasiyici,
    providerVersion: s.provider_version,
    profileHash: s.profile_hash,
    status: s.status as ProbeDurumu,
    evidenceLevel: s.evidence_level as KanitDuzeyi,
    evidenceRef: s.evidence_ref,
    observedAt: s.observed_at,
    result,
  };
}

const YOKLAMA_KOSULU = "profile_hash NOT LIKE 'kosu:%'";
const GOZLEM_KOSULU = "profile_hash = 'kosu:' || provider";
/** Bütçe aşımı kaydı (`zaman:`) yalnız anahtarın başka yoklaması yoksa okunur: önceki sonucu gölgelemez. */
const ZAMAN_KAYDI = "profile_hash LIKE 'zaman:%'";

export class YetenekDeposu {
  readonly #db: Db;
  readonly #id: () => string;

  constructor(db: Db, id: () => string = randomUUID) {
    this.#db = db;
    this.#id = id;
  }

  ekle(g: ProbeGirdisi): ProbeKaydi {
    const id = this.#id();
    this.#db.run(
      `INSERT INTO capability_probe(id, capability_id, provider, account_ref, model, transport, provider_version,
         profile_hash, status, evidence_level, evidence_ref, observed_at, result_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, g.capabilityId, g.provider, g.accountRef, g.model, g.transport, g.providerVersion,
      g.profileHash, g.status, g.evidenceLevel, g.evidenceRef, g.observedAt, JSON.stringify(g.result),
    );
    return { id, ...g };
  }

  /**
   * Anahtar başına son yoklama (CLI/yapılandırma) ve son koşu gözlemi (`kosu:<sağlayıcı>`) ayrı ayrı:
   * gözlem yoklamayı gölgelemez (durum.ts kanitBirlestir). Koşuya özgü `kosu:<özet>` kayıtları dışarıda;
   * `zaman:` kaydı yalnız anahtarın başka yoklaması yoksa seçilir.
   */
  kanitlar(): { yoklama: ProbeKaydi[]; gozlem: ProbeKaydi[] } {
    const son = (kosul: string): ProbeKaydi[] => this.#db
      .all<ProbeSatiri>(
        `SELECT * FROM capability_probe WHERE rowid IN
           (SELECT COALESCE(MAX(CASE WHEN NOT (${ZAMAN_KAYDI}) THEN rowid END), MAX(rowid))
            FROM capability_probe WHERE ${kosul} GROUP BY capability_id, provider, account_ref)
         ORDER BY capability_id, provider, account_ref`,
      )
      .map(kayda);
    return { yoklama: son(YOKLAMA_KOSULU), gozlem: son(GOZLEM_KOSULU) };
  }

  /** Tek anahtar için son yoklama ve son gözlem. */
  sonKanit(capabilityId: string, provider: YetenekSaglayici, accountRef: string): { yoklama?: ProbeKaydi; gozlem?: ProbeKaydi } {
    const son = (kosul: string): ProbeKaydi | undefined => {
      const s = this.#db.get<ProbeSatiri>(
        `SELECT * FROM capability_probe WHERE capability_id = ? AND provider = ? AND account_ref = ? AND ${kosul}
         ORDER BY (${ZAMAN_KAYDI}), rowid DESC LIMIT 1`,
        capabilityId, provider, accountRef,
      );
      return s === undefined ? undefined : kayda(s);
    };
    const yoklama = son(YOKLAMA_KOSULU);
    const gozlem = son(GOZLEM_KOSULU);
    return { ...(yoklama === undefined ? {} : { yoklama }), ...(gozlem === undefined ? {} : { gozlem }) };
  }

  /** Sağlayıcı başına son `--version` (özellik yoklaması `oz:` kaydı) ve gözlem zamanı. */
  sonSurumler(): Partial<Record<YetenekSaglayici, { surum: string; zaman: number }>> {
    const satirlar = this.#db.all<{ provider: string; provider_version: string; observed_at: number }>(
      `SELECT provider, provider_version, observed_at FROM capability_probe WHERE rowid IN
         (SELECT MAX(rowid) FROM capability_probe
          WHERE profile_hash LIKE 'oz:%' AND provider_version IS NOT NULL GROUP BY provider)`,
    );
    const sonuc: Partial<Record<YetenekSaglayici, { surum: string; zaman: number }>> = {};
    for (const s of satirlar) sonuc[s.provider as YetenekSaglayici] = { surum: s.provider_version, zaman: s.observed_at };
    return sonuc;
  }

  /** Aynı anahtarın bir önceki geçerli kaydı (değişim algısı için, ekleme ÖNCESİ çağrılır). */
  sonKayit(capabilityId: string, provider: YetenekSaglayici, accountRef: string): ProbeKaydi | undefined {
    const s = this.#db.get<ProbeSatiri>(
      `SELECT * FROM capability_probe WHERE capability_id = ? AND provider = ? AND account_ref = ?
       ORDER BY rowid DESC LIMIT 1`,
      capabilityId, provider, accountRef,
    );
    return s === undefined ? undefined : kayda(s);
  }

  /** Son CLI/yapılandırma yoklaması; koşu gözlemi (`kosu:`) ve bütçe aşımı (`zaman:`) kaydı sayılmaz. */
  sonYoklamaZamani(): number | null {
    const s = this.#db.get<{ t: number | null }>(
      `SELECT MAX(observed_at) AS t FROM capability_probe WHERE ${YOKLAMA_KOSULU} AND NOT (${ZAMAN_KAYDI})`,
    );
    return s?.t ?? null;
  }
}
