// task/step/run satırlarının tek erişim noktası (plan §10.3). SQL yalnız burada.
// `run.capability_profile_json` sütunu göç 007 (goc.ts) uygulanınca yazılır; yoksa profil dosyada kalır.
// `run.auto_resume` (göç 011): 007 sonrası şemada her yeni koşuya 0 yazılır.
import type { GorevDurumu, GorevHassasiyeti, KosuKayitDurumu } from '@ofis/contracts';
import type { Db } from '../db.js';

export interface GorevSatiri {
  id: string;
  prompt: string;
  target: string;
  status: GorevDurumu;
  created_at: number;
  sensitivity: GorevHassasiyeti;
}

export interface AdimSatiri {
  id: string;
  task_id: string;
  idx: number;
  employee_id: string;
  project_id: string | null;
  instruction: string;
  /** Zincirde önceki adımın kırpılmış raporu (§11.2); tek adımlı görevde null. */
  input_report: string | null;
  status: string;
}

export interface KosuSatiri {
  id: string;
  step_id: string;
  attempt: number;
  provider: string;
  account_id: string;
  model: string | null;
  cwd: string;
  session_id: string | null;
  pid: number | null;
  config_hash: string;
  status: KosuKayitDurumu;
  started_at: number | null;
  ended_at: number | null;
  report_path: string | null;
}

export interface YeniKosu {
  id: string;
  adimId: string;
  deneme: number;
  saglayici: string;
  hesapId: string;
  model: string;
  cwd: string;
  configHash: string;
  yetenekProfili: string;
  kurumId: string | null;
  oturumId: string | null;
}

export interface KosuBitisi {
  durum: KosuKayitDurumu;
  bitis: number;
  oturumId?: string | null;
  tokIn?: number | null;
  tokOut?: number | null;
  tokCache?: number | null;
  maliyet?: number | null;
  raporYolu?: string | null;
}

/** Yuva tutan (aktif) ve yarım kalmış sayılan durumlar. */
export const AKTIF_DURUMLAR: readonly KosuKayitDurumu[] = ['basliyor', 'calisiyor'];
export const YARIM_DURUMLAR: readonly KosuKayitDurumu[] = ['basliyor', 'calisiyor', 'onay_bekliyor'];

const yer = (n: number) => Array.from({ length: n }, () => '?').join(',');

export class GorevDeposu {
  #profilSutunu: boolean | null = null;

  constructor(private readonly db: Db) {}

  /** Göç 007 uygulanmış mı (bir kez bakılır). */
  get profilSutunuVar(): boolean {
    this.#profilSutunu ??= this.db
      .all<{ name: string }>('PRAGMA table_info(run)')
      .some((s) => s.name === 'capability_profile_json');
    return this.#profilSutunu;
  }

  gorevEkle(id: string, prompt: string, hedef: string, ts: number, sensitivity: GorevHassasiyeti = 'is'): void {
    this.db.run(
      "INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity) VALUES (?, ?, 'kullanici', ?, ?, 'suruyor', ?)",
      id, ts, prompt, hedef, sensitivity,
    );
  }

  adimEkle(id: string, gorevId: string, calisanId: string, projeId: string | null, talimat: string, idx = 0, durum = 'kuyrukta'): void {
    this.db.run(
      'INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, gorevId, idx, calisanId, projeId, talimat, durum,
    );
  }

  /** Zincir: görevin plan JSON'u (`task.plan_json`); tek adımlı görevde null. */
  planYaz(gorevId: string, planJson: string): void {
    this.db.run('UPDATE task SET plan_json = ? WHERE id = ?', planJson, gorevId);
  }

  plan(gorevId: string): string | null {
    return this.db.get<{ plan_json: string | null }>('SELECT plan_json FROM task WHERE id = ?', gorevId)?.plan_json ?? null;
  }

  adimlar(gorevId: string): AdimSatiri[] {
    return this.db.all<AdimSatiri>('SELECT * FROM step WHERE task_id = ? ORDER BY idx', gorevId);
  }

  /** "Kaldığı yerden": bitmemiş ilk adım; hepsi bittiyse son adım. */
  gorevinDevamAdimi(gorevId: string): AdimSatiri | undefined {
    return this.db.get<AdimSatiri>(
      "SELECT * FROM step WHERE task_id = ? AND status <> 'bitti' ORDER BY idx LIMIT 1", gorevId,
    ) ?? this.gorevinAdimi(gorevId);
  }

  /** Zincir adımının talimatı + önceki rapor girdisi (koşu başlamadan önce yazılır). */
  adimGirdisi(adimId: string, talimat: string, girdi: string | null): void {
    this.db.run('UPDATE step SET instruction = ?, input_report = ? WHERE id = ?', talimat, girdi, adimId);
  }

  kosuEkle(k: YeniKosu): void {
    const ortak = [k.id, k.adimId, k.deneme, k.saglayici, k.hesapId, k.model, k.cwd, k.oturumId, k.configHash, k.kurumId];
    if (this.profilSutunuVar) {
      this.db.run(
        `INSERT INTO run(id, step_id, attempt, provider, account_id, model, cwd, session_id, config_hash, org_id,
          capability_profile_json, auto_resume, status) VALUES (${yer(11)}, 0, 'kuyrukta')`,
        ...ortak, k.yetenekProfili,
      );
    } else {
      this.db.run(
        `INSERT INTO run(id, step_id, attempt, provider, account_id, model, cwd, session_id, config_hash, org_id,
          status) VALUES (${yer(10)}, 'kuyrukta')`,
        ...ortak,
      );
    }
  }

  gorev(id: string): GorevSatiri | undefined {
    return this.db.get<GorevSatiri>('SELECT id, prompt, target, status, created_at, sensitivity FROM task WHERE id = ?', id);
  }

  adim(id: string): AdimSatiri | undefined {
    return this.db.get<AdimSatiri>('SELECT * FROM step WHERE id = ?', id);
  }

  /** Görevin (bütün adımlarda) en son eklenen koşusu: bitmiş göreve yanıtın hedefi. */
  gorevSonKosusu(gorevId: string): KosuSatiri | undefined {
    return this.db.get<KosuSatiri>(`SELECT r.* FROM run r JOIN step s ON s.id = r.step_id WHERE s.task_id = ?
      ORDER BY r.rowid DESC LIMIT 1`, gorevId);
  }

  gorevinAdimi(gorevId: string): AdimSatiri | undefined {
    return this.db.get<AdimSatiri>('SELECT * FROM step WHERE task_id = ? ORDER BY idx DESC LIMIT 1', gorevId);
  }

  kosu(id: string): KosuSatiri | undefined {
    return this.db.get<KosuSatiri>('SELECT * FROM run WHERE id = ?', id);
  }

  kosuHassasiyeti(id: string): GorevHassasiyeti | undefined {
    return this.db.get<{ sensitivity: GorevHassasiyeti }>(`SELECT t.sensitivity FROM run r
      JOIN step s ON s.id = r.step_id JOIN task t ON t.id = s.task_id WHERE r.id = ?`, id)?.sensitivity;
  }

  sonKosu(adimId: string): KosuSatiri | undefined {
    return this.db.get<KosuSatiri>('SELECT * FROM run WHERE step_id = ? ORDER BY attempt DESC LIMIT 1', adimId);
  }

  /** Adımda aynı oturumu sürdürüp sağlayıcıyı başlatmış koşular (limit sonrası otomatik deneme hakkı). */
  oturumunBaslayanKosulari(adimId: string, oturumId: string): string[] {
    return this.db.all<{ id: string }>(
      'SELECT id FROM run WHERE step_id = ? AND session_id = ? AND started_at IS NOT NULL', adimId, oturumId,
    ).map((r) => r.id);
  }

  /** Limit sonrası tıklamasız açılan devam koşusu (göç 011); kuyruğa almadan önce aynı transaction'da. */
  otomatikDevamIsaretle(id: string): void {
    this.db.run('UPDATE run SET auto_resume = 1 WHERE id = ?', id);
  }

  /** Kalıcı otomatik devam işareti; göç 011 öncesi koşuda bilinmiyor (null). */
  otomatikDevam(id: string): boolean | null {
    const v = this.db.get<{ auto_resume: number | null }>('SELECT auto_resume FROM run WHERE id = ?', id)?.auto_resume;
    return v === undefined || v === null ? null : v === 1;
  }

  /** Eski koşunun işaretini dosyadan bir kez taşır; yalnız bilinmiyorken yazar. */
  otomatikDevamTasi(id: string, otomatik: boolean): void {
    this.db.run('UPDATE run SET auto_resume = ? WHERE id = ? AND auto_resume IS NULL', otomatik ? 1 : 0, id);
  }

  kosuGorevi(kosuId: string): { gorevId: string; adim: AdimSatiri } | undefined {
    const k = this.kosu(kosuId);
    const adim = k === undefined ? undefined : this.adim(k.step_id);
    return adim === undefined ? undefined : { gorevId: adim.task_id, adim };
  }

  durumdakiKosular(durumlar: readonly KosuKayitDurumu[]): KosuSatiri[] {
    return this.db.all<KosuSatiri>(
      `SELECT * FROM run WHERE status IN (${yer(durumlar.length)}) ORDER BY rowid`, ...durumlar,
    );
  }

  gorevDurumu(gorevId: string, durum: GorevDurumu): void {
    this.db.run('UPDATE task SET status = ? WHERE id = ?', durum, gorevId);
  }

  adimDurumu(adimId: string, durum: string): void {
    this.db.run('UPDATE step SET status = ? WHERE id = ?', durum, adimId);
  }

  kosuDurumu(id: string, durum: KosuKayitDurumu): void {
    this.db.run('UPDATE run SET status = ? WHERE id = ?', durum, id);
  }

  /** Başlamamış kuyruk koşusunu limit beklemesine geri alır (otomatik devamın kota kapısı kapandıysa). */
  kuyruktanBeklemeye(id: string): boolean {
    return this.db.run("UPDATE run SET status = 'limit_bekliyor' WHERE id = ? AND status = 'kuyrukta'", id).changes === 1;
  }

  kosuBaslatmayiAl(id: string): boolean {
    return this.db.run("UPDATE run SET status = 'basliyor' WHERE id = ? AND status = 'kuyrukta'", id).changes === 1;
  }

  kosuBasladi(id: string, ts: number, onceki: { preHead?: string | null; preStash?: string | null } = {}): void {
    this.db.run(
      "UPDATE run SET status = 'basliyor', started_at = ?, pre_head = ?, pre_stash = ? WHERE id = ?",
      ts, onceki.preHead ?? null, onceki.preStash ?? null, id,
    );
  }

  pidYaz(id: string, pid: number): void {
    this.db.run('UPDATE run SET pid = ?, pgid = ? WHERE id = ?', pid, pid, id);
  }

  oturumYaz(id: string, oturumId: string): void {
    this.db.run('UPDATE run SET session_id = ? WHERE id = ? AND (session_id IS NULL OR session_id <> ?)', oturumId, id, oturumId);
  }

  kosuBitti(id: string, b: KosuBitisi): void {
    this.db.run(
      `UPDATE run SET status = ?, ended_at = ?, session_id = COALESCE(?, session_id), tok_in = ?, tok_out = ?,
        tok_cache = ?, cost_usd = ?, report_path = COALESCE(?, report_path) WHERE id = ?`,
      b.durum, b.bitis, b.oturumId ?? null, b.tokIn ?? null, b.tokOut ?? null, b.tokCache ?? null,
      b.maliyet ?? null, b.raporYolu ?? null, id,
    );
  }

  /** Bekleyen onaylar `expired` olur (host çöküşü, §3.2 madde 6). */
  gitOnayiBekliyor(kosuId: string): boolean {
    return this.db.get(`SELECT 1 FROM approval WHERE run_id = ? AND status = 'bekliyor'
      AND json_extract(input_json, '$.kaynak') = 'git' LIMIT 1`, kosuId) !== undefined;
  }

  onaylariSonlandir(kosuId: string, ts: number): string[] {
    return this.db.all<{ id: string }>(
      "UPDATE approval SET status = 'expired', resolved_at = ? WHERE run_id = ? AND status = 'bekliyor' RETURNING id", ts, kosuId,
    ).map(o => o.id);
  }

  /** `baslangic`tan beri sağlayıcının tahmini harcaması (API eşdeğeri, bilinmeyen 0 sayılmaz → atlanır). */
  harcama(saglayici: string, baslangic: number): number {
    return this.db.get<{ t: number | null }>(
      'SELECT SUM(cost_usd) AS t FROM run WHERE provider = ? AND started_at >= ? AND cost_usd IS NOT NULL',
      saglayici, baslangic,
    )?.t ?? 0;
  }
}
