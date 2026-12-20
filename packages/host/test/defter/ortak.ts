// Defter testleri için ortak kurulum: bellek içi DB + geçerli ofis.yaml nesnesi + satır ekleyiciler.
import { OfisYamlSemasi, type OfisYaml } from '@ofis/contracts';
import { dbAc, type Db } from '../../src/db.js';
import { migrationUygula } from '../../src/migrations/index.js';

export const AYAR: OfisYaml = OfisYamlSemasi.parse({
  surum: 4,
  ofis: { ad: 'Ofis' },
  kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
  hesaplar: [
    { id: 'c1', saglayici: 'claude', etiket: 'İş hesabı', home: '/tmp/c1' },
    { id: 'x1', saglayici: 'codex', home: '/tmp/x1' },
  ],
  ortamlar: { coolify: [{ id: 'pano1', kurum: 'meanval', url: 'https://coolify.example.com', sir: 'ofis.coolify.pano1' }] },
  projeler: {
    lig: { kurum: 'meanval', ad: 'Lig', yol: '/tmp/lig', canli: { coolify: { panel: 'pano1', uygulama: 'lig-web' } } },
    ekin: { kurum: 'meanval' },
  },
});

export function dbKur(): Db {
  const db = dbAc(':memory:');
  migrationUygula(db);
  return db;
}

export interface GorevGirdisi {
  id: string;
  zaman: number;
  proje?: string;
  kaynak?: 'kullanici' | 'rutin' | 'demo';
  hassasiyet?: 'is' | 'ozel' | 'finans';
  prompt?: string;
  durum?: string;
}

export function gorevEkle(db: Db, g: GorevGirdisi): void {
  db.run(`INSERT INTO task(id, created_at, source, prompt, target, status, sensitivity) VALUES (?, ?, ?, ?, 'c', ?, ?)`,
    g.id, g.zaman, g.kaynak ?? 'kullanici', g.prompt ?? 'Giriş sayfasını düzelt\nayrıntı', g.durum ?? 'bitti', g.hassasiyet ?? 'is');
  db.run(`INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status) VALUES (?, ?, 0, 'e', ?, '', 'bitti')`,
    `${g.id}-s0`, g.id, g.proje ?? 'lig');
}

export interface KosuGirdisi {
  gorev: string;
  id: string;
  saglayici?: string;
  hesap?: string;
  model?: string | null;
  oturum?: string | null;
  bas?: number | null;
  bit?: number | null;
  maliyet?: number | null;
  tokIn?: number | null;
  tokOut?: number | null;
}

export function kosuEkle(db: Db, k: KosuGirdisi, deneme = 1): void {
  db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, model, cwd, session_id, config_hash, status,
      started_at, ended_at, tok_in, tok_out, cost_usd) VALUES (?, ?, ?, ?, ?, ?, '/yok', ?, 'h', 'bitti', ?, ?, ?, ?, ?)`,
  k.id, `${k.gorev}-s0`, deneme, k.saglayici ?? 'claude', k.hesap ?? 'c1', k.model ?? null, k.oturum ?? null,
  k.bas ?? null, k.bit ?? null, k.tokIn ?? null, k.tokOut ?? null, k.maliyet ?? null);
}
