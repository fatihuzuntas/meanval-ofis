// M13 alt kapsam: ÇALIŞTIR compose port eşleme (plan §5.2) — yalnız `docker compose ps --format json`,
// salt okuma; up/down/stop/port yeniden eşleme komutu çalıştırılmaz. Ayrıca `/çalıştır` hazırlık denetimi.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { composePsAyristir } from '../../src/calistir/composePort.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import { dbKur, geciciVeri, kuklaKopyala, proje, servisKur } from './yardimci.js';

const PROC = '33333333-3333-4333-8333-333333333333';
const temizlik: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (temizlik.length > 0) await temizlik.pop()?.();
});

const PS_NDJSON = [
  JSON.stringify({ Service: 'web', Name: 'docker-web-1', Command: 'SIR=gizli nginx', Publishers: [
    { URL: '127.0.0.1', TargetPort: 80, PublishedPort: 8081, Protocol: 'tcp' },
    { URL: '0.0.0.0', TargetPort: 443, PublishedPort: 18443, Protocol: 'tcp' },
    { URL: '::', TargetPort: 443, PublishedPort: 18443, Protocol: 'tcp' },
  ] }),
  JSON.stringify({ Service: 'db', Publishers: [{ URL: '', TargetPort: 5432, PublishedPort: 0, Protocol: 'tcp' }] }),
  JSON.stringify({ Service: '../kotu', Publishers: [{ TargetPort: 1, PublishedPort: 2, Protocol: 'tcp' }] }),
].join('\n');

describe('M13 compose port eşleme', () => {
  it('ndjson ve dizi biçimini okur; IPv4/IPv6 tekrarını teke indirir, dosyayla karşılaştırır', () => {
    const beklenen = [
      { servis: 'db', hedefPort: 5432, yayinPort: null, protokol: 'tcp', dosyaylaAyni: null },
      { servis: 'web', hedefPort: 80, yayinPort: 8081, protokol: 'tcp', dosyaylaAyni: true },
      { servis: 'web', hedefPort: 443, yayinPort: 18443, protokol: 'tcp', dosyaylaAyni: false },
    ];
    expect(composePsAyristir(PS_NDJSON, [8081, 8443])).toEqual(beklenen);
    const dizi = `[${PS_NDJSON.split('\n').join(',')}]`;
    expect(composePsAyristir(dizi, [8081, 8443])).toEqual(beklenen);
    expect(composePsAyristir('', [])).toEqual([]);
    expect(composePsAyristir('bozuk {', [])).toBeNull();
    expect(JSON.stringify(composePsAyristir(PS_NDJSON, []))).not.toContain('gizli');
  });

  it('servis compose profilinde yalnız salt-okuma ps komutunu çalıştırır', async () => {
    const veri = await geciciVeri();
    temizlik.push(() => rm(veri, { recursive: true, force: true }));
    const kok = await kuklaKopyala('docker', veri);
    const db = dbKur();
    temizlik.push(() => db.kapat());
    const cagrilar: { args: readonly string[]; cwd: string | undefined }[] = [];
    const kabuk: KomutCalistirici = async (_d, args, cwd) => {
      cagrilar.push({ args, cwd });
      return { kod: 0, cikti: PS_NDJSON };
    };
    const { servis } = servisKur(db, veri, { d: proje(kok, 4100) }, { kabukCalistir: kabuk });
    temizlik.push(() => servis.kapat());
    db.run(`INSERT INTO proc(id, project_id, profile_id, pid, pgid, pid_started_at, port, log_path, status, started_at)
      VALUES (?, 'd', 'docker', NULL, NULL, NULL, NULL, ?, 'saglikli', ?)`, PROC, join(veri, 'x.log'), Date.now());
    const sonuc = await servis.composePortlari(PROC);
    expect(sonuc.durum).toBe('okundu');
    expect(sonuc.eslemeler.find(e => e.hedefPort === 443)).toMatchObject({ yayinPort: 18443, dosyaylaAyni: false });
    expect(cagrilar).toEqual([{ args: ['-lc', 'docker compose -f "$1" ps --format json', 'zsh', 'compose.dev.yml'], cwd: kok }]);
    expect(cagrilar.flatMap(c => c.args).join(' ')).not.toMatch(/\b(up|down|stop|restart|port)\b/);

    // Compose olmayan profil: komut çalışmaz.
    db.run(`UPDATE proc SET profile_id = 'imaj' WHERE id = ?`, PROC);
    expect((await servis.composePortlari(PROC)).durum).toBe('compose_degil');
    expect(cagrilar).toHaveLength(1);
  });

  it('/çalıştır hazırlığı: yerelde olmayan proje ve olmayan profil ayrılır', async () => {
    const veri = await geciciVeri();
    temizlik.push(() => rm(veri, { recursive: true, force: true }));
    const kok = await kuklaKopyala('docker', veri);
    const db = dbKur();
    temizlik.push(() => db.kapat());
    const { servis } = servisKur(db, veri, { d: proje(kok, 4100), yok: proje(join(veri, 'yok'), 4200) });
    temizlik.push(() => servis.kapat());
    expect((await servis.uzaktanHazirlik('yok', 'docker')).durum).toBe('yerelde_degil');
    expect((await servis.uzaktanHazirlik('d', 'olmayan')).durum).toBe('profil_yok');
    expect((await servis.uzaktanHazirlik('d', 'docker')).durum).toBe('hazir');
    expect((await servis.uzaktanHazirlik('bilinmez', 'docker')).durum).toBe('yerelde_degil');
  });
});
