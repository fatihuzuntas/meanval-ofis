import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SimdiDurumSonucuSemasi, SONUC_SOZLESMELERI } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db.js';
import { ortamlarServisiKur } from '../../src/ortamlar/coolify/servis.js';
import { simdiServisiKur } from '../../src/simdi/servis.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import { AN, m5Ayar, m5Db, m5Outbox } from './kurulum.js';

const START = 'Sun Nov 22 06:00:00 2026';
const YENI = 'Sun Nov 22 06:01:00 2026';
const SIR = 'KASITLI-SIR-6718';
const KOK = '/sahte/proje';

function kosuEkle(db: Db): void {
  db.run("INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('gorev', ?, 'kullanici', ?, 'p', 'suruyor')", AN, SIR);
  db.run("INSERT INTO step(id, task_id, idx, employee_id, project_id, instruction, status) VALUES ('adim', 'gorev', 0, 'calisan', 'p', ?, 'calisiyor')", SIR);
  db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, model, cwd, pid, pgid, config_hash, status, started_at, org_id)
    VALUES ('ofis', 'adim', 1, 'codex', 'paylasilan', 'gpt-6.2-sol', ?, 30, 30, 'hash', 'calisiyor', ?, 'meanval')`, KOK, AN);
  db.run(`INSERT INTO proc(id, project_id, profile_id, pid, pgid, pid_started_at, port, log_path, status, started_at)
    VALUES ('proc', 'p', 'vite', 40, 40, ?, 4000, 'yol', 'hazir', ?)`, Date.parse(START), AN);
}

function ayar() {
  return m5Ayar({
    hesaplar: [{ id: 'paylasilan', saglayici: 'codex', home: '/sahte/codex', etiket: 'Çalışma hesabı' }],
    projeler: { p: { kurum: 'meanval', yol: KOK, sorumlu: { saglayici: 'codex', hesap: 'paylasilan' } },
      p2: { kurum: 'ikincil', sorumlu: { saglayici: 'codex', hesap: 'paylasilan' } } },
  });
}

function surecSahnesi() {
  let yeniden = false;
  const komutlar: string[] = [];
  const calistir: KomutCalistirici = async (dosya, args) => {
    komutlar.push(dosya);
    const pidListesi = args[args.indexOf('-p') + 1]?.split(',').map(Number) ?? [];
    if (dosya === '/bin/ps') {
      const adaylar = [
        [10, 1, 10, 501, START, '/Users/sahte/Library/Application Support/Claude/claude-code/claude'],
        [11, 1, 11, 501, START, '/opt/homebrew/bin/agy'],
        [12, 1, 12, 501, START, '/opt/homebrew/bin/node'],
        [13, 12, 12, 501, START, '/opt/homebrew/bin/codex'],
        [14, 1, 14, 501, START, '/opt/homebrew/bin/node'],
        [15, 1, 15, 501, START, '/Applications/Claude.app/Contents/MacOS/Claude'],
        [16, 1, 16, 0, START, '/usr/bin/claude'],
        [30, 1, 30, 501, yeniden ? YENI : START, '/opt/homebrew/bin/codex'],
        [31, 30, 30, 501, START, '/opt/homebrew/bin/codex'],
        [40, 1, 40, 501, START, '/bin/zsh'],
        [41, 40, 40, 501, START, '/opt/homebrew/bin/node'],
        [42, 30, 30, 501, START, '/opt/homebrew/bin/node'],
      ].filter(k => (!yeniden || ![31, 42].includes(Number(k[0]))) && (!args.includes('-p') || pidListesi.includes(Number(k[0]))));
      const komut = (pid: number, comm: string) => {
        if (pid === 10) return `${comm} --model sonnet --token=${SIR}`;
        if (pid === 11) return `${comm} sohbet --model gemini-4-neon-high ${SIR}`;
        if (pid === 12) return `${comm} /opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js exec --model=gpt-6.2-sol ${SIR}`;
        if (pid === 14) return `${comm} /sahte/codex.js ${SIR}`;
        return comm;
      };
      return { kod: 0, cikti: adaylar.map(([pid, ppid, pgid, uid, tarih, comm]) => args.includes('pid=,lstart=,command=')
        ? `${pid} ${tarih} ${komut(Number(pid), String(comm))}`
        : `${pid} ${ppid} ${pgid} ${uid} ${tarih} ${comm}`).join('\n') };
    }
    if (dosya !== '/usr/sbin/lsof') throw new Error('İzinli gözlem komutu değil');
    if (args.includes('cwd')) return { kod: 0, cikti: pidListesi.map(id => `p${id}\0\nfcwd\0n${id === 10 || id === 42 ? KOK : '/yabanci/' + SIR}\0\n`).join('') };
    return { kod: 0, cikti: 'p41\nn127.0.0.1:4119\nn[::1]:4118\np42\nn*:4120\np14\nn*:4000\n' };
  };
  return { calistir, komutlar, pidYenidenKullan: () => { yeniden = true; } };
}

describe('M5 Şu An', () => {
  it('üç dış sağlayıcıyı tanır, ofis sarmalayıcısını tek sayar ve gerçek portları bağlar', async () => {
    const db = m5Db();
    try {
      kosuEkle(db);
      const sahne = surecSahnesi();
      let simdi = AN;
      const servis = simdiServisiKur({
        db, etkin: ayar, kosularDizini: '/sahte', saat: () => simdi, uid: 501, calistir: sahne.calistir,
        pidOku: async () => ({ pid: 30, pgid: 30, baslangicMs: Date.parse(START), hostPid: 1 }),
      });
      db.run("INSERT INTO event(ts, type, payload) VALUES (?, 'now.updated', '{}')", AN);
      await servis.tik(true);
      const ilk = SimdiDurumSonucuSemasi.parse(servis.durum());
      expect(SONUC_SOZLESMELERI['simdi.durum']?.sema.parse(ilk)).toEqual(ilk);
      expect(ilk.eventCursor).toBe(1);
      expect(ilk.sessions.filter(o => o.kapsam === 'dis').map(o => o.saglayici)).toEqual(['claude', 'agy', 'codex']);
      expect(ilk.sessions.filter(o => o.kapsam === 'ofis')).toEqual([expect.objectContaining({ runId: 'ofis', model: null })]);
      expect(ilk.sessions.find(o => o.saglayici === 'claude')).toMatchObject({
        model: 'sonnet', source: 'argv-safe', cwd: KOK, hesapId: null, eszamanliYazmaOlasiligi: true,
      });
      expect(ilk.sessions.find(o => o.saglayici === 'agy')).toMatchObject({ model: null, hesapId: null, cwd: null });
      expect(ilk.employees[0]).toMatchObject({ istenenModel: 'gpt-6.2-sol', gercekModel: null, hesapId: 'paylasilan' });
      expect(ilk.applications).toEqual([
        expect.objectContaining({ procId: 'proc', actualPorts: [4118, 4119], portIliskisi: 'verified' }),
        expect.objectContaining({ procId: null, actualPorts: [4120], runId: 'ofis', baslatan: 'kosu' }),
      ]);
      expect(JSON.stringify(ilk)).not.toContain(SIR);
      expect(servis.durum({ kurumId: 'ikincil' }).quotas).toEqual([expect.objectContaining({ hesapId: 'paylasilan' })]);
      expect(servis.durum().quotas).toHaveLength(1);

      const eskiKill = vi.spyOn(process, 'kill');
      try {
        sahne.pidYenidenKullan();
        simdi += 60_000;
        await servis.tik(true);
        expect(servis.durum().sessions.find(o => o.surec.pid === 30)).toMatchObject({
          kapsam: 'dis', runId: null, hesapId: null, surec: { baslangic: Date.parse(YENI) },
        });
        expect(eskiKill).not.toHaveBeenCalled();
        expect(new Set(sahne.komutlar)).toEqual(new Set(['/bin/ps', '/usr/sbin/lsof']));
      } finally {
        eskiKill.mockRestore();
      }
    } finally {
      db.kapat();
    }
  });

  it('24 saatlik sahte zamanda bütün tazeleme tikleri sağlayıcı çalıştırmadan ilerler', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ofis-m5-simdi-'));
    const o = m5Outbox();
    const sahne = surecSahnesi();
    const saat = { an: AN };
    const etkin = () => veri;
    const veri = m5Ayar({
      hesaplar: ayar().hesaplar,
      projeler: { p: { kurum: 'meanval', yol: home } },
      ortamlar: { coolify: [{ id: 'main', kurum: 'meanval', url: 'https://panel.test', sir: 'ofis.coolify.main' }] },
    });
    const komutlar: string[] = [];
    const calistir: KomutCalistirici = async (dosya, argumanlar) => {
      komutlar.push(dosya);
      return dosya === '/usr/bin/git' ? { kod: 0, cikti: '' } : sahne.calistir(dosya, argumanlar);
    };
    const coolifyCagir = vi.fn(async (url: string) => {
      if (url.endsWith('/version')) return new Response('4.0.0-beta.440');
      if (url.endsWith('/applications')) return Response.json([{ uuid: 'app', status: 'running:healthy' }]);
      return Response.json({ deployments: [{ deployment_uuid: 'd1', status: 'in_progress', created_at: '2026-11-22 06:00:00' }] });
    });
    const ortamlar = ortamlarServisiKur({ db: o.db, etkin, saat: () => saat.an, sirOku: () => 'sahte-panel-sirri',
      fetchSarmalKur: () => ({ hedefTemelUrl: () => 'https://panel.test', cagir: coolifyCagir }),
      hijyen: { home, calistir }, bildirim: o });
    const servis = simdiServisiKur({
      db: o.db, etkin, kosularDizini: home, saat: () => saat.an, uid: 501, calistir, ortamlar, bildirim: o,
    });
    try {
      o.db.run(`INSERT INTO account_state(account_id, health, windows_json, observed_at, source)
        VALUES ('paylasilan', 'hazir', ?, ?, 'yokla')`,
      JSON.stringify({ haftalik: { kullanim: 0.42, ts: AN, sifirlanma: AN + 600_000, durum: null } }), AN);
      await servis.tik(true);
      expect(servis.durum().quotas[0]).toMatchObject({ source: 'yokla', observedAt: AN, stale: false });
      const birGun = 24 * 60 * 60_000;
      for (saat.an = AN + 5000; saat.an <= AN + birGun; saat.an += 5000) await servis.tik(false);
      const sonuc = SimdiDurumSonucuSemasi.parse(servis.durum());
      expect(sonuc.quotas[0]).toMatchObject({
        stale: true, pencereler: [{ kullanim: 0.42, stale: true, observedAt: AN }],
      });
      expect(sonuc.deployments[0]).toMatchObject({ stale: false, uygulamalar: [{ sonDeploy: { deploymentStatus: 'in_progress' } }] });
      expect(coolifyCagir).toHaveBeenCalledTimes((birGun / 15_000 + 1) * 3);
      expect(komutlar.filter(d => d === '/usr/bin/git')).toHaveLength(birGun / 600_000 + 1);
      expect(komutlar.filter(d => !['/bin/ps', '/usr/sbin/lsof', '/usr/bin/git'].includes(d))).toHaveLength(0);
      expect(komutlar.filter(d => d === '/bin/ps').length).toBeGreaterThan(100);
      expect(komutlar.filter(d => d === '/usr/sbin/lsof').length).toBeGreaterThan(100);
      expect(o.db.get("SELECT 1 FROM notification_outbox WHERE topic = 'coolify_unhealthy'")).toBeUndefined();
    } finally {
      o.kapat();
      await rm(home, { recursive: true, force: true });
    }
  }, 30_000);
});
