// W9a madde 4 (plan §16 M7, §20.5): dış CLI süreci görülünce `ziyaretci.geldi`, kapanınca `ziyaretci.gitti`.
// Yük yalnız sağlayıcı ve eşleşen proje; PID, argv ve klasör taşımaz.
import { expect, it } from 'vitest';
import type { Olay } from '@ofis/contracts';
import { simdiServisiKur } from '../../src/simdi/servis.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import { AN, m5Ayar, m5Db } from './kurulum.js';

const START = 'Sun Nov 22 06:00:00 2026';
const KOK = '/sahte/proje';
const SIR = 'KANARYA-ARGV-7731';

it('dış claude/agy oturumu gelince ve gidince kimliksiz ziyaretçi olayı yazılır', async () => {
  const db = m5Db();
  let acik = [10, 11];
  const calistir: KomutCalistirici = async (dosya, args) => {
    const pidler = args.includes('-p') ? (args[args.indexOf('-p') + 1] ?? '').split(',').map(Number) : null;
    if (dosya === '/bin/ps') {
      const satirlar = [
        [10, 1, 10, 501, START, '/Users/sahte/.local/bin/claude'],
        [11, 1, 11, 501, START, '/opt/homebrew/bin/agy'],
      ].filter(k => acik.includes(Number(k[0])) && (pidler === null || pidler.includes(Number(k[0]))));
      return { kod: 0, cikti: satirlar.map(([pid, ppid, pgid, uid, tarih, comm]) => args.includes('pid=,lstart=,command=')
        ? `${pid} ${tarih} ${comm} --token=${SIR}` : `${pid} ${ppid} ${pgid} ${uid} ${tarih} ${comm}`).join('\n') };
    }
    if (args.includes('cwd')) return { kod: 0, cikti: (pidler ?? []).map(id => `p${id}\0\nfcwd\0n${id === 10 ? KOK : '/yabanci'}\0\n`).join('') };
    return { kod: 0, cikti: '' };
  };
  const olaylar: Olay[] = [];
  let simdi = AN;
  const servis = simdiServisiKur({
    db, etkin: () => m5Ayar({ projeler: { p: { kurum: 'meanval', yol: KOK } } }), kosularDizini: '/sahte', saat: () => simdi,
    uid: 501, calistir, yazici: { yaz: (o) => { olaylar.push(o); } },
  });
  try {
    await servis.gozle(true);
    const geldi = olaylar.filter(o => o.type === 'ziyaretci.geldi');
    expect(geldi.map(o => (o as Record<string, unknown>)['saglayici']).sort()).toEqual(['agy', 'claude']);
    expect(geldi.find(o => (o as Record<string, unknown>)['saglayici'] === 'claude')).toMatchObject({ projeId: 'p' });
    // Aynı süreçler: yeni olay yok.
    simdi += 60_000;
    await servis.gozle(true);
    expect(olaylar.filter(o => o.type === 'ziyaretci.geldi')).toHaveLength(2);
    acik = [11];
    simdi += 60_000;
    await servis.gozle(true);
    expect(olaylar.filter(o => o.type === 'ziyaretci.gitti')).toEqual([
      expect.objectContaining({ type: 'ziyaretci.gitti', saglayici: 'claude', projeId: 'p' }),
    ]);
    const metin = JSON.stringify(olaylar);
    expect(metin).not.toMatch(/KANARYA|pid|yabanci|sahte\/proje/);
  } finally {
    db.kapat();
  }
});

it('gömülü terminalin PTY süreci ve alt süreçleri ziyaretçi sayılmaz', async () => {
  const db = m5Db();
  const calistir: KomutCalistirici = async (dosya, args) => {
    const pidler = args.includes('-p') ? (args[args.indexOf('-p') + 1] ?? '').split(',').map(Number) : null;
    if (dosya === '/bin/ps') {
      const satirlar = [
        [10, 1, 10, 501, START, '/Users/sahte/.local/bin/claude'],
        [12, 10, 10, 501, START, '/Users/sahte/.local/bin/claude'],
        [11, 1, 11, 501, START, '/opt/homebrew/bin/agy'],
      ].filter(k => pidler === null || pidler.includes(Number(k[0])));
      return { kod: 0, cikti: satirlar.map(([pid, ppid, pgid, uid, tarih, comm]) => args.includes('pid=,lstart=,command=')
        ? `${pid} ${tarih} ${comm}` : `${pid} ${ppid} ${pgid} ${uid} ${tarih} ${comm}`).join('\n') };
    }
    if (args.includes('cwd')) return { kod: 0, cikti: (pidler ?? []).map(id => `p${id}\0\nfcwd\0n${KOK}\0\n`).join('') };
    return { kod: 0, cikti: '' };
  };
  const olaylar: Olay[] = [];
  const servis = simdiServisiKur({
    db, etkin: () => m5Ayar({ projeler: { p: { kurum: 'meanval', yol: KOK } } }), kosularDizini: '/sahte', saat: () => AN,
    uid: 501, calistir, yazici: { yaz: (o) => { olaylar.push(o); } },
  });
  servis.terminalPidleriBagla(() => new Set([10]));
  try {
    await servis.gozle(true);
    const geldi = olaylar.filter(o => o.type === 'ziyaretci.geldi');
    expect(geldi.map(o => (o as Record<string, unknown>)['saglayici'])).toEqual(['agy']);
  } finally {
    db.kapat();
  }
});
