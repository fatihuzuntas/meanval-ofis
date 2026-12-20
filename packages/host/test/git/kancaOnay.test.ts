import { describe, expect, it } from 'vitest';
import type { KancaOnayIstegi } from '@ofis/contracts';
import { dbAc } from '../../src/db.js';
import { KancaOnayKapisi, type KancaOnayKarti } from '../../src/git/kancaOnay.js';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { kalkanServisiKur } from '../../src/kalkan/servis.js';
import { cekirdek001 } from '../../src/migrations/001_cekirdek.js';
import { OlayYazici } from '../../src/olayYazici.js';
import { kosu } from '../adapters/claude/yardimci.js';

const SHA = 'a'.repeat(40);
const istek = (runId = 'k1', dal = 'main', uzak = 'origin'): KancaOnayIstegi => ({
  runId, kanca: 'pre-push', uzak, url: '/x.git', commitSayisi: 1, silme: false,
  refler: [{ yerelRef: 'refs/heads/' + dal, yerelSha: SHA, uzakRef: 'refs/heads/' + dal, uzakSha: '0'.repeat(40) }],
});

// Üretim kalkanı: bellek içi DB, enjekte saat; her senaryo kendi etkin koşusunu açar.
function uretimKur() {
  const saat = { t: 1_000 };
  const db = dbAc(':memory:');
  cekirdek001.uygula(db);
  const yazici = new OlayYazici(db);
  const servis = kalkanServisiKur({ db, yazici, saat: () => saat.t });
  db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('g1', 1, 'kullanici', '', '', 'suruyor')");
  db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('a1', 'g1', 0, 'c1', '', 'calisiyor')");
  const kosuAc = (runId: string) => db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status)
    VALUES (?, 'a1', 1, 'claude', 'h1', '/kukla', 'test', 'calisiyor')`, runId);
  // `bekleme`: kart açılışı ile kullanıcı kararı arasındaki süre (pencere karardan başlar).
  const claudeOnay = (runId: string, komut: string, izin = true, bekleme = 0) => {
    const id = 'claude-' + runId;
    const kararlar: boolean[] = [];
    servis.claudeOnayAc(kosu({ runId }), id, { tur: 'git.push', ozet: komut }, komut, k => kararlar.push(k));
    saat.t += bekleme;
    servis.onayCoz(id, izin);
    expect(kararlar).toEqual([izin]);
  };
  const baglam = (runId: string) => ({ runId, kapaninca: () => undefined });
  // Açık git kartını çözer ve kanca isteğinin dönen kararını doğrular.
  const kartiCoz = async (p: Promise<{ izin: boolean }>, izin: boolean) => {
    const [kart] = servis.gitKapisi.bekleyenler;
    expect(kart).toBeDefined();
    expect(servis.onayCoz(kart?.onayId ?? '', izin)).toEqual({ onayId: kart?.onayId, durum: izin ? 'izin' : 'ret' });
    await expect(p).resolves.toEqual({ izin });
    expect(servis.gitKapisi.bekleyenler).toHaveLength(0);
  };
  const kapat = async () => {
    await servis.kapat();
    yazici.kapat();
    db.kapat();
  };
  return { saat, db, servis, kosuAc, claudeOnay, baglam, kartiCoz, kapat };
}

function kur(saat = { t: 0 }) {
  const acilan: KancaOnayKarti[] = [];
  const kapanan: string[] = [];
  const kapanis: (() => void)[] = [];
  const kapi = new KancaOnayKapisi({
    kartAc: (k) => acilan.push(k), kartKapandi: (_k, n) => kapanan.push(n), saat: () => saat.t,
  });
  const baglam = (runId: string | null = 'k1') => ({ runId, kapaninca: (fn: () => void) => kapanis.push(fn) });
  return { kapi, acilan, kapanan, kapanis, baglam, saat };
}

describe('KancaOnayKapisi', () => {
  it('üretim kalkanında Claude onayı aynı hedefin yalnız ilk kanca isteğine yeter', async () => {
    const db = dbAc(':memory:');
    cekirdek001.uygula(db);
    const yazici = new OlayYazici(db);
    const servis = kalkanServisiKur({ db, yazici });
    try {
      db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('g1', 1, 'kullanici', '', '', 'suruyor')");
      db.run("INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('a1', 'g1', 0, 'c1', '', 'calisiyor')");
      db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status)
        VALUES ('k1', 'a1', 1, 'claude', 'h1', '/kukla', 'test', 'calisiyor')`);
      const komut = 'git push origin main';
      servis.claudeOnayAc(kosu({ runId: 'k1' }), 'claude-onay', { tur: 'git.push', ozet: komut }, komut, () => undefined);
      servis.onayCoz('claude-onay', true);
      const baglam = { runId: 'k1', kapaninca: () => undefined };
      const ilk = servis.gitKapisi.isle(istek(), baglam);
      expect(servis.gitKapisi.bekleyenler).toHaveLength(0);
      await expect(ilk).resolves.toEqual({ izin: true });
      expect(db.all('SELECT id FROM approval')).toEqual([{ id: 'claude-onay' }]);

      const ikinci = servis.gitKapisi.isle(istek(), baglam);
      const [kart] = servis.gitKapisi.bekleyenler;
      expect(kart).toBeDefined();
      servis.onayCoz(kart?.onayId ?? '', false);
      await expect(ikinci).resolves.toEqual({ izin: false });
    } finally {
      await servis.kapat();
      yazici.kapat();
      db.kapat();
    }
  });

  it('otomatik onay penceresi karar anından 60.000 ms dahil; 60.001 ms kart açar', async () => {
    const u = uretimKur();
    try {
      for (const [runId, gecen, kartsiz] of [['p1', 59_999, true], ['p2', 60_000, true], ['p3', 60_001, false]] as const) {
        u.kosuAc(runId);
        u.saat.t = 1_000;
        // Kart 70 sn açık kalır: pencere açılıştan sayılsaydı üç örnek de kart açardı.
        u.claudeOnay(runId, 'git push origin main', true, 70_000);
        u.saat.t = 71_000 + gecen;
        const p = u.servis.gitKapisi.isle(istek(runId), u.baglam(runId));
        if (kartsiz) {
          expect(u.servis.gitKapisi.bekleyenler).toHaveLength(0);
          await expect(p).resolves.toEqual({ izin: true });
        } else {
          await u.kartiCoz(p, true);
        }
      }
    } finally {
      await u.kapat();
    }
  });

  it('süre içinde farklı dal kart açar', async () => {
    const u = uretimKur();
    try {
      u.kosuAc('d1');
      u.claudeOnay('d1', 'git push origin main');
      u.saat.t += 10;
      await u.kartiCoz(u.servis.gitKapisi.isle(istek('d1', 'dev'), u.baglam('d1')), false);
    } finally {
      await u.kapat();
    }
  });

  it('süre içinde aynı dal farklı uzak kart açar', async () => {
    const u = uretimKur();
    try {
      u.kosuAc('u1');
      u.claudeOnay('u1', 'git push origin main');
      u.saat.t += 10;
      await u.kartiCoz(u.servis.gitKapisi.isle(istek('u1', 'main', 'yedek'), u.baglam('u1')), false);
    } finally {
      await u.kapat();
    }
  });

  it('çıplak git push onayı aynı koşunun ilk tek dal isteğini karşılar', async () => {
    const u = uretimKur();
    try {
      u.kosuAc('c1');
      u.claudeOnay('c1', 'git push');
      u.saat.t += 10;
      const ilk = u.servis.gitKapisi.isle(istek('c1', 'ozellik'), u.baglam('c1'));
      expect(u.servis.gitKapisi.bekleyenler).toHaveLength(0);
      await expect(ilk).resolves.toEqual({ izin: true });
      await u.kartiCoz(u.servis.gitKapisi.isle(istek('c1', 'ozellik'), u.baglam('c1')), true);
    } finally {
      await u.kapat();
    }
  });

  it('reddedilen onay ve noktalı virgüllü birleşik komut sonraki isteğe izin bırakmaz', async () => {
    const u = uretimKur();
    try {
      u.kosuAc('r1');
      u.claudeOnay('r1', 'git push origin main', false);
      await u.kartiCoz(u.servis.gitKapisi.isle(istek('r1'), u.baglam('r1')), false);

      u.kosuAc('b1');
      u.claudeOnay('b1', 'git push origin main; echo bitti');
      await u.kartiCoz(u.servis.gitKapisi.isle(istek('b1'), u.baglam('b1')), false);
    } finally {
      await u.kapat();
    }
  });

  it('kart açılır, karar bekleyeni çözer', async () => {
    const { kapi, acilan, baglam } = kur();
    const p = kapi.isle(istek(), baglam());
    expect(acilan).toHaveLength(1);
    expect(kapi.bekleyenler).toHaveLength(1);
    expect(kapi.karar(acilan[0]?.onayId ?? '', true)).toBe(true);
    await expect(p).resolves.toEqual({ izin: true });
    expect(kapi.karar(acilan[0]?.onayId ?? '', true)).toBe(false);
  });

  it('geçersiz parametre gecersiz_istek; başka koşunun runId\'si ret', async () => {
    const { kapi, acilan, baglam } = kur();
    expect(() => kapi.isle({ runId: 'k1' }, baglam())).toThrow(IpcHatasi);
    await expect(kapi.isle(istek('baska'), baglam())).resolves.toEqual({ izin: false });
    await expect(kapi.isle(istek(), baglam(null))).resolves.toEqual({ izin: false });
    expect(acilan).toEqual([]);
  });

  it('bağlantı koparsa, koşu biterse ya da host kapanırsa bekleyen ret ve kart kapanır', async () => {
    const { kapi, kapanan, kapanis, baglam } = kur();
    const a = kapi.isle(istek(), baglam());
    for (const fn of kapanis) fn();
    await expect(a).resolves.toEqual({ izin: false });
    const b = kapi.isle(istek(), baglam());
    kapi.kosuBitti('k1');
    await expect(b).resolves.toEqual({ izin: false });
    const c = kapi.isle(istek('k2'), baglam('k2'));
    kapi.kapat();
    await expect(c).resolves.toEqual({ izin: false });
    expect(kapanan).toEqual(['baglanti_koptu', 'kosu_bitti', 'host_kapandi']);
    await expect(kapi.isle(istek(), baglam())).resolves.toEqual({ izin: false });
  });

  it('kart açılamazsa kapalı başarısızlık', async () => {
    const kapi = new KancaOnayKapisi({ kartAc: () => { throw new Error('ui yok'); } });
    await expect(kapi.isle(istek(), { runId: 'k1', kapaninca: () => undefined })).resolves.toEqual({ izin: false });
    expect(kapi.bekleyenler).toEqual([]);
  });
});
