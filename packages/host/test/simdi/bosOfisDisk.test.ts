// Canlı tur bulgu 16: boş ofiste her tik `now.updated` olay tablosuna yazılmasın; yalnız görünür durum değişince.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Olay } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { ortamlarServisiKur } from '../../src/ortamlar/coolify/servis.js';
import { simdiServisiKur } from '../../src/simdi/servis.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import { AN, m5Ayar, m5Db } from './kurulum.js';

const START = 'Sun Nov 22 06:00:00 2026';

/** Sahte ps/lsof: `disCli` açıkken bir dış claude CLI süreci görünür; CPU her çağrıda değişir. */
function sahne() {
  let disCli = false;
  let cpu = 0;
  const calistir: KomutCalistirici = async (dosya, args) => {
    if (dosya === '/bin/ps') {
      cpu += 1.5;
      if (args.includes('pid=,pcpu=,rss=,lstart=')) return { kod: 0, cikti: disCli ? `10 ${cpu.toFixed(1)} 2048 ${START}` : '' };
      const satirlar = [[1, 0, 1, 0, START, '/sbin/launchd']];
      if (disCli) satirlar.push([10, 1, 10, 501, START, '/opt/homebrew/bin/claude']);
      return { kod: 0, cikti: satirlar.map(([pid, ppid, pgid, uid, t, c]) => args.includes('pid=,lstart=,command=')
        ? `${pid} ${t} ${c}` : `${pid} ${ppid} ${pgid} ${uid} ${t} ${c}`).join('\n') };
    }
    if (dosya === '/usr/sbin/lsof') return { kod: 0, cikti: '' };
    throw new Error('İzinli gözlem komutu değil');
  };
  return { calistir, disCliAc: () => { disCli = true; } };
}

describe('Şu An: boş ofiste disk yazımı (bulgu 16)', () => {
  it('değişiklik yokken tikler now.updated yazmaz; durum değişince bir kez yazar', async () => {
    const db = m5Db();
    try {
      const s = sahne();
      const yazilan: Olay[] = [];
      let simdi = AN;
      const servis = simdiServisiKur({
        db, etkin: () => m5Ayar(), kosularDizini: '/sahte', saat: () => simdi, uid: 501, calistir: s.calistir,
        yazici: { yaz: (o) => { yazilan.push(o); } },
      });
      const guncellemeler = () => yazilan.filter(o => o.type === 'now.updated').length;
      await servis.tik(false);
      expect(guncellemeler()).toBe(1); // İlk gözlem tabanı yayımlanır.
      for (let i = 0; i < 6; i += 1) {
        simdi += 60_000; // Her tik ps/port gözlemi yapar (arka plan aralığı 30 sn).
        expect(await servis.tik(false)).toBe(true);
      }
      expect(guncellemeler()).toBe(1);
      s.disCliAc();
      simdi += 60_000;
      await servis.tik(false);
      expect(guncellemeler()).toBe(2);
      // Yalnız CPU/bellek ve gözlem zamanı değişen tikler yine yazmaz.
      const cpular = new Set<number | undefined>();
      for (let i = 0; i < 3; i += 1) {
        simdi += 60_000;
        await servis.tik(false);
        cpular.add(servis.durum().sessions.find(o => o.kapsam === 'dis')?.kaynak?.cpuYuzde);
      }
      expect(cpular.size).toBe(3);
      expect(guncellemeler()).toBe(2);
    } finally {
      db.kapat();
    }
  });

  it('Coolify 60 sn yoklaması değişmeyen panelde now.updated yazmaz (canlı tur 16); deploy değişince yazar', async () => {
    const home = await mkdtemp(join(tmpdir(), 'ofis-bos-coolify-'));
    const db = m5Db();
    try {
      const s = sahne();
      const yazilan: Olay[] = [];
      let simdi = AN;
      let deploy = { deployment_uuid: 'dep1', status: 'finished', created_at: '2026-11-22 05:00:00', finished_at: '2026-11-22 05:01:00' };
      let cagri = 0;
      const veri = m5Ayar({ ortamlar: { coolify: [{ id: 'main', kurum: 'meanval', url: 'https://panel.test', sir: 'ofis.coolify.main' }] } });
      const cagir = async (url: string): Promise<Response> => {
        cagri += 1;
        if (url.endsWith('/version')) return new Response('4.2.0');
        if (url.endsWith('/applications')) return Response.json([{ uuid: 'app1', name: 'site', status: 'running:healthy', is_health_check_enabled: true, fqdn: 'https://site.test' }]);
        return Response.json([deploy]);
      };
      const ortamlar = ortamlarServisiKur({
        db, etkin: () => veri, saat: () => simdi, sirOku: () => 'sahte-panel-sirri',
        fetchSarmalKur: () => ({ hedefTemelUrl: () => 'https://panel.test', cagir }), hijyen: { home, calistir: s.calistir },
      });
      const servis = simdiServisiKur({
        db, etkin: () => veri, kosularDizini: home, saat: () => simdi, uid: 501, calistir: s.calistir, ortamlar,
        yazici: { yaz: (o) => { yazilan.push(o); } },
      });
      const guncellemeler = () => yazilan.filter(o => o.type === 'now.updated').length;
      await servis.tik(false);
      expect(guncellemeler()).toBe(1);
      expect(servis.durum().deployments[0]).toMatchObject({ durum: 'incelendi', stale: false });
      for (let i = 0; i < 20; i += 1) {
        simdi += 30_000;
        await servis.tik(false);
      }
      expect(cagri).toBeGreaterThan(10); // Panel gerçekten yoklandı (her 60 sn).
      expect(guncellemeler()).toBe(1);
      deploy = { ...deploy, deployment_uuid: 'dep2', created_at: '2026-11-22 06:20:00', finished_at: '2026-11-22 06:21:00' };
      simdi += 60_000;
      await servis.tik(false);
      expect(guncellemeler()).toBe(2);
    } finally {
      db.kapat();
      await rm(home, { recursive: true, force: true });
    }
  });
});
