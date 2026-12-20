// Bulgu 5: compose durdurma hedefi başlatmada `proc` ile saklanır; host yeniden açıldıktan sonra
// profil başka yığına çevrilmiş olsa da Durdur başlatılan yığına gider. Hedefi bilinmeyen eski
// kayıtta (sütun boş) durdurma reddedilir, güncel profilden hedef türetilmez.
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CalistirProfili } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import type { KomutCalistirici } from '../../src/surec/gozlem.js';
import { dbKur, geciciVeri, proje, servisKur } from './yardimci.js';

const temizlik: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const f of temizlik.splice(0).reverse()) await f();
});

function profil(komut: string): CalistirProfili {
  return { id: 'yigin', ad: 'Yığın', komut, kaynak: 'elle', tur: 'elle' };
}

async function kur() {
  const veri = await geciciVeri();
  temizlik.push(() => rm(veri, { recursive: true, force: true }));
  const kok = join(veri, 'proje');
  const bin = join(veri, 'bin');
  await mkdir(kok, { recursive: true });
  await mkdir(bin, { recursive: true });
  // Sahte docker: `up -d` hemen biter, ön planda `up` uzun yaşar.
  await writeFile(join(bin, 'docker'), '#!/bin/sh\ncase "$*" in *" -d"*) exit 0;; esac\nexec sleep 30\n');
  await chmod(join(bin, 'docker'), 0o755);
  const db = dbKur();
  temizlik.push(() => db.kapat());
  const cagrilar: string[][] = [];
  const kabukCalistir: KomutCalistirici = async (_d, a) => {
    cagrilar.push([...a]);
    return { kod: 0, cikti: '' };
  };
  const servis = (komut: string) => {
    const k = servisKur(db, veri, { c: proje(kok, 4300, [profil(komut)]) }, {
      kabuk: { yol: '/bin/sh', argumanlar: ['-c'] }, ortam: { PATH: `${bin}:/usr/bin:/bin`, HOME: veri }, kabukCalistir,
      araliklar: { hazirlik: 60_000, saglik: 60_000, durdurBekle: 2_000 },
    }).servis;
    temizlik.push(() => k.kapat());
    return k;
  };
  return { db, cagrilar, servis };
}

async function bitmesiniBekle(db: Db, procId: string): Promise<void> {
  const son = Date.now() + 10_000;
  while (Date.now() < son) {
    const r = db.get<{ status: string }>('SELECT status FROM proc WHERE id = ?', procId);
    if (r?.status === 'durdu' || r?.status === 'coktu') return;
    await new Promise((c) => setTimeout(c, 50));
  }
  throw new Error('süreç bitmedi');
}

const stoplar = (c: string[][]) => c.filter((a) => a.some((x) => x.includes(' stop'))).map((a) => a.join(' '));

describe('bulgu 5: compose durdurma hedefi proc ile saklanır', () => {
  it('ayrık up -d bitti, host yeniden açıldı, profil B yığınına çevrildi: Durdur A yığınına gider', async () => {
    const k = await kur();
    const ilk = k.servis('docker compose -p yigin-a up -d');
    const d = await ilk.baslat('c', 'yigin');
    await bitmesiniBekle(k.db, d.procId);
    ilk.kapat();

    const yeni = k.servis('docker compose -p yigin-b up -d');
    await yeni.durdur(d.procId);
    expect(stoplar(k.cagrilar)).toHaveLength(1);
    expect(stoplar(k.cagrilar)[0]).toContain('yigin-a');
    expect(stoplar(k.cagrilar).join('\n')).not.toContain('yigin-b');
  });

  it('ön planda süren compose: yeniden sahiplenen host Durdur\'da başlatılan yığını durdurur', async () => {
    const k = await kur();
    const ilk = k.servis('docker compose -p yigin-a up');
    const d = await ilk.baslat('c', 'yigin');
    ilk.kapat();

    const yeni = k.servis('docker compose -p yigin-b up');
    await yeni.sahiplen();
    await yeni.durdur(d.procId);
    expect(stoplar(k.cagrilar)).toHaveLength(1);
    expect(stoplar(k.cagrilar)[0]).toContain('yigin-a');
  });

  it('hedefi bilinmeyen eski kayıt: güncel compose profilinden hedef türetilmez, durdurma reddedilir', async () => {
    const k = await kur();
    k.db.run(`INSERT INTO proc(id, project_id, profile_id, pid, pgid, pid_started_at, port, log_path, status, started_at, ended_at, exit_code)
      VALUES ('00000000-0000-4000-8000-000000000001', 'c', 'yigin', NULL, NULL, NULL, NULL, '/yok.log', 'durdu', 1, 2, 0)`);
    const yeni = k.servis('docker compose -p yigin-b up -d');
    await expect(yeni.durdur('00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ kod: 'hedef_bilinmiyor' });
    expect(stoplar(k.cagrilar)).toEqual([]);
  });

  it('compose olmayan eski kayıt durdurulduğunda hata yok (stop çağrısı da yok)', async () => {
    const k = await kur();
    k.db.run(`INSERT INTO proc(id, project_id, profile_id, pid, pgid, pid_started_at, port, log_path, status, started_at, ended_at, exit_code)
      VALUES ('00000000-0000-4000-8000-000000000002', 'c', 'yigin', NULL, NULL, NULL, NULL, '/yok.log', 'durdu', 1, 2, 0)`);
    const yeni = k.servis('node server.js');
    await expect(yeni.durdur('00000000-0000-4000-8000-000000000002')).resolves.toMatchObject({ durum: 'durdu' });
    expect(stoplar(k.cagrilar)).toEqual([]);
  });
});
