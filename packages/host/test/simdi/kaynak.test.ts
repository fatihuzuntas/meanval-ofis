// M13 alt kapsam: Şu An CPU/bellek (plan §24). Yalnız ofis süreçleri ve tanınan CLI ölçülür; PID
// yeniden kullanımı ölçüm taşımaz; argv/sır kalıcı çıktıya girmez; sinyal gönderilmez.
import { SimdiDurumSonucuSemasi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { simdiServisiKur } from '../../src/simdi/servis.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import { AN, m5Ayar, m5Db } from './kurulum.js';

const START = 'Sun Nov 22 06:00:00 2026';
const BASKA = 'Sun Nov 22 05:00:00 2026';
const SIR = 'KASITLI-SIR-9931';

const SURECLER: Array<[number, number, number, string]> = [
  [40, 1, 40, '/bin/zsh'],
  [41, 40, 40, '/opt/homebrew/bin/node'],
  [13, 1, 13, '/opt/homebrew/bin/codex'],
  [99, 1, 99, '/usr/local/bin/yabanci-sunucu'],
];

function sahne() {
  const kaynakIstekleri: number[][] = [];
  const calistir: KomutCalistirici = async (dosya, args) => {
    const pidler = args.includes('-p') ? args[args.indexOf('-p') + 1]?.split(',').map(Number) ?? [] : null;
    if (dosya === '/bin/ps' && args.includes('pid=,pcpu=,rss=,lstart=')) {
      kaynakIstekleri.push(pidler ?? []);
      const satirlar: Record<number, string> = {
        40: `40  0.0  2048 ${START}`, 41: `41 12.5 204800 ${START}`, 13: `13 3.0 51200 ${START}`,
        99: `99 90.0 999999 ${START}`,
      };
      return { kod: 0, cikti: (pidler ?? []).map(p => satirlar[p] ?? '').join('\n') };
    }
    if (dosya === '/bin/ps') {
      const liste = SURECLER.filter(([p]) => pidler === null || pidler.includes(p));
      return { kod: 0, cikti: liste.map(([pid, ppid, pgid, comm]) => args.includes('pid=,lstart=,command=')
        ? `${pid} ${START} ${comm} --token=${SIR}` : `${pid} ${ppid} ${pgid} 501 ${START} ${comm}`).join('\n') };
    }
    return { kod: 0, cikti: '' };
  };
  return { calistir, kaynakIstekleri };
}

describe('M13 Şu An CPU/bellek', () => {
  it('ofis ÇALIŞTIR grubunu toplar, dış CLI ölçülür, yabancı süreç ölçülmez', async () => {
    const db = m5Db();
    try {
      db.run(`INSERT INTO proc(id, project_id, profile_id, pid, pgid, pid_started_at, port, log_path, status, started_at)
        VALUES ('proc', 'p', 'vite', 40, 40, ?, 4000, 'yol', 'saglikli', ?)`, Date.parse(START), AN);
      const s = sahne();
      const veri = m5Ayar({ projeler: { p: { kurum: 'meanval', yol: '/sahte/p' } } });
      const servis = simdiServisiKur({ db, etkin: () => veri, kosularDizini: '/sahte', saat: () => AN, uid: 501, calistir: s.calistir });
      await servis.tik(true);
      const d = SimdiDurumSonucuSemasi.parse(servis.durum());
      expect(d.applications.find(a => a.procId === 'proc')?.kaynak).toEqual({ cpuYuzde: 12.5, bellekMb: 202, observedAt: AN });
      expect(d.sessions.find(o => o.saglayici === 'codex')?.kaynak).toEqual({ cpuYuzde: 3, bellekMb: 50, observedAt: AN });
      expect(s.kaynakIstekleri.flat().sort((a, b) => a - b)).toEqual([13, 40, 41]);
      expect(JSON.stringify(d)).not.toContain(SIR);
    } finally {
      db.kapat();
    }
  });

  it('başlangıç zamanı uyuşmayan (yeniden kullanılmış) pid ölçüm taşımaz', async () => {
    const db = m5Db();
    try {
      db.run(`INSERT INTO proc(id, project_id, profile_id, pid, pgid, pid_started_at, port, log_path, status, started_at)
        VALUES ('proc', 'p', 'vite', 40, 40, ?, 4000, 'yol', 'saglikli', ?)`, Date.parse(START), AN);
      const s = sahne();
      const calistir: KomutCalistirici = async (dosya, args) => {
        const r = await s.calistir(dosya, args);
        return args.includes('pid=,pcpu=,rss=,lstart=') ? { ...r, cikti: r.cikti.replaceAll(START, BASKA) } : r;
      };
      const veri = m5Ayar({ projeler: { p: { kurum: 'meanval', yol: '/sahte/p' } } });
      const servis = simdiServisiKur({ db, etkin: () => veri, kosularDizini: '/sahte', saat: () => AN, uid: 501, calistir });
      await servis.tik(true);
      const d = servis.durum();
      expect(d.applications.find(a => a.procId === 'proc')?.kaynak).toBeUndefined();
      expect(d.sessions.every(o => o.kaynak === undefined)).toBe(true);
    } finally {
      db.kapat();
    }
  });
});
