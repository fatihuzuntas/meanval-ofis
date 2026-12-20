// Gerçek süreçlerle süreç yöneticisi (M2 kabul 7, 8, 12, 13). Ağ yok: yalnız loopback.
import { spawn } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SaglayiciKomutuHatasi } from '../../src/calistir/komut.js';
import { grupBosMu } from '../../src/calistir/yonetici.js';
import type { Db } from '../../src/db.js';
import { surecBaslangicMs, surecTablosu, varsayilanCalistirici, type KomutCalistirici } from '../../src/surec/gozlem.js';
import { sahipNobetiKodu } from '../yardimci/sahipNobeti.js';
import { bekleDurum, dbKur, hazirMi, kuklaKopyala, proje, geciciVeri, servisKur, DEPOLAR } from './yardimci.js';

const TABAN = 47_000 + (process.pid % 150) * 20;
let veri: string;
let db: Db;
const temizlik: Array<() => Promise<void> | void> = [];

beforeEach(async () => {
  veri = await geciciVeri();
  db = dbKur();
});
afterEach(async () => {
  for (const f of temizlik.splice(0).reverse()) await f();
  db.kapat();
  await rm(veri, { recursive: true, force: true });
});

function httpGet(port: number): Promise<{ durum: number; govde: string }> {
  return new Promise((coz, reddet) => {
    const r = request({ host: 'localhost', port, path: '/', method: 'GET' }, (y) => {
      let govde = '';
      y.on('data', (p: Buffer) => { govde += p.toString(); });
      y.on('end', () => coz({ durum: y.statusCode ?? 0, govde }));
    });
    r.on('error', reddet);
    r.end();
  });
}

function pgidAl(procId: string): { pid: number; pgid: number } {
  const r = db.get<{ pid: number; pgid: number }>('SELECT pid, pgid FROM proc WHERE id = ?', procId);
  if (r === undefined) throw new Error('proc yok');
  return r;
}

describe('ÇALIŞTIR süreç yöneticisi — gerçek süreçler', () => {
  it('kukla vite: tek tık başlar, 90 sn içinde hazır, gerçek port; durdurunca grupta süreç kalmaz (kabul 7)', async () => {
    const kok = await kuklaKopyala('vite', veri);
    const bos = createServer();
    await new Promise<void>(c => bos.listen(0, '127.0.0.1', c));
    const adres = bos.address();
    if (adres === null || typeof adres === 'string') throw new Error('Port alınamadı');
    const port = adres.port;
    await new Promise<void>(c => bos.close(() => c()));
    const { servis, olaylar } = servisKur(db, veri, { kukla: proje(kok, port) });
    temizlik.push(() => servis.kapat());
    const p = await servis.profiller('kukla');
    expect(p.profiller.map(x => x.id)).toEqual(['dev', 'onizleme']);

    const t0 = Date.now();
    const d = await servis.baslat('kukla', 'dev');
    expect(d).toMatchObject({ durum: 'basliyor', atananPort: port });
    const { pgid } = pgidAl(d.procId);
    temizlik.push(() => { try { process.kill(-pgid, 'SIGKILL'); } catch { /* yok */ } });
    const h = await bekleDurum(servis, d.procId, hazirMi);
    expect(Date.now() - t0).toBeLessThan(90_000);
    expect(h.port).toBe(port);
    // Hazırlık HTTP yoklamasından gelebilir; lsof gözlemi yük altında bir sonraki yoklamaya kalabilir.
    const g = await bekleDurum(servis, d.procId, x => x.dinlenenPortlar.includes(port), 15_000);
    expect(g.dinlenenPortlar).toContain(port);
    expect(await httpGet(h.port ?? 0)).toEqual({ durum: 200, govde: 'kukla vite\n' });

    await expect.poll(async () => (await surecTablosu(varsayilanCalistirici()))?.filter(s => s.pgid === pgid).length ?? 0)
      .toBeGreaterThanOrEqual(2);

    const log = await servis.log(d.procId, 50);
    expect(log.satirlar.join('\n')).toContain(`hazir http://localhost:${port}/`);

    const son = await servis.durdur(d.procId);
    expect(son.durum).toBe('durdu');
    expect(son.bitis).not.toBeNull();
    expect(grupBosMu(pgid)).toBe(true);
    expect((await surecTablosu(varsayilanCalistirici()))?.some(s => s.pgid === pgid)).toBe(false);
    expect(servis.yonetici.calisanVarMi()).toBe(false);
    const turler = olaylar.map(o => (o as { durum: string }).durum);
    expect(turler).toEqual(expect.arrayContaining(['basliyor', 'hazir', 'durdu']));
    // Durmuş süreçte yeniden durdurma sinyal göndermez, aynı durumu döner.
    expect((await servis.durdur(d.procId)).durum).toBe('durdu');
  }, 120_000);

  it('port çakışmasında sonraki boş port; UI gerçekten dinlenen portu gösterir; iki proje aynı anda (kabul 8)', async () => {
    const dolu: Server = createServer();
    await new Promise<void>(c => dolu.listen(TABAN + 10, '127.0.0.1', () => c()));
    temizlik.push(() => new Promise<void>(c => dolu.close(() => c())));
    const a = await kuklaKopyala('vite', join(veri, 'a'));
    const b = await kuklaKopyala('vite', join(veri, 'b'));
    const kayan = TABAN + 17;
    const { servis } = servisKur(db, veri, {
      a: proje(a, TABAN + 10),
      b: proje(b, TABAN + 20 > 65000 ? TABAN : TABAN + 30, [
        { id: 'kendi', ad: 'Kendi portu', komut: `node sunucu.mjs --port ${kayan}`, kaynak: 'elle', tur: 'elle', port: { tercih: TABAN + 31 } },
      ]),
    });
    temizlik.push(() => servis.kapat());

    const da = await servis.baslat('a', 'dev');
    expect(da.atananPort).toBe(TABAN + 11);
    expect(da.cakismalar?.[0]).toMatchObject({ port: TABAN + 10, sahip: 'yabanci', pid: process.pid });
    const db2 = await servis.baslat('b', 'kendi');
    for (const id of [da.procId, db2.procId]) {
      const { pgid } = pgidAl(id);
      temizlik.push(() => { try { process.kill(-pgid, 'SIGKILL'); } catch { /* yok */ } });
    }
    const [ha, hb] = await Promise.all([bekleDurum(servis, da.procId, hazirMi), bekleDurum(servis, db2.procId, x => hazirMi(x) && x.port === kayan)]);
    expect(ha.port).toBe(TABAN + 11);
    expect(hb.atananPort).toBe(TABAN + 31);
    expect(hb.port).toBe(kayan);
    expect((await httpGet(kayan)).durum).toBe(200);
    // Ofisin yönettiği portu tutan profil yeniden atamada "ofis" sahibi olarak görünür.
    await expect(servis.baslat('a', 'dev')).rejects.toMatchObject({ kod: 'zaten_calisiyor' });
    expect(servis.yonetici.yonetilenPortlar().get(kayan)).toBe(db2.procId);

    for (const id of [da.procId, db2.procId]) {
      const { pgid } = pgidAl(id);
      expect((await servis.durdur(id)).durum).toBe('durdu');
      expect(grupBosMu(pgid)).toBe(true);
    }
  }, 120_000);

  it('çöken uygulama coktu + çıkış kodu; HTTP siz profil log deseniyle hazır olur', async () => {
    const kok = join(veri, 'bos');
    await mkdir(kok);
    const { servis } = servisKur(db, veri, {
      p: proje(kok, TABAN + 40, [
        { id: 'cok', ad: 'Çök', komut: 'node -e "console.log(1); process.exit(3)"', kaynak: 'elle', tur: 'elle' },
        // Nöbet: koşu kesilirse (işçi ölür) bu ayrık grup yetim kalmaz.
        { id: 'isci', ad: 'İşçi', komut: `node -e "${sahipNobetiKodu()}console.log('HAZIR-OK'); setInterval(() => {}, 1000)"`, kaynak: 'elle', tur: 'elle', hazir: { log: 'HAZIR-OK' } },
      ]),
    });
    temizlik.push(() => servis.kapat());
    const c = await servis.baslat('p', 'cok');
    const cs = await bekleDurum(servis, c.procId, x => x.durum === 'coktu', 30_000);
    expect(cs.cikisKodu).toBe(3);

    const i = await servis.baslat('p', 'isci');
    const { pgid } = pgidAl(i.procId);
    temizlik.push(() => { try { process.kill(-pgid, 'SIGKILL'); } catch { /* yok */ } });
    expect((await bekleDurum(servis, i.procId, hazirMi, 30_000)).port).toBeNull();
    expect((await servis.durdur(i.procId)).durum).toBe('durdu');
    expect(grupBosMu(pgid)).toBe(true);
  }, 60_000);

  it('sağlayıcı CLI komutu başlatılmaz; süreç kaydı oluşmaz (kabul 12)', async () => {
    const { servis } = servisKur(db, veri, {
      p: proje(veri, TABAN + 50, [{ id: 'ai', ad: 'AI', komut: 'claude -p "merhaba"', kaynak: 'elle', tur: 'elle' }]),
    });
    temizlik.push(() => servis.kapat());
    await expect(servis.baslat('p', 'ai')).rejects.toBeInstanceOf(SaglayiciKomutuHatasi);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM proc')?.n).toBe(0);
    expect(await readFile(join(DEPOLAR, 'vite', 'package.json'), 'utf8')).toContain('kukla-vite');
  });

  it('yabancı pid e asla sinyal yok: başlangıç zamanı uyuşmazsa ya da sahiplik bilinmiyorsa (kabul 13)', async () => {
    const yabanci = spawn('/bin/sleep', ['30'], { detached: true, stdio: 'ignore' });
    const pid = yabanci.pid ?? 0;
    temizlik.push(() => { try { process.kill(-pid, 'SIGKILL'); } catch { /* yok */ } });
    const gercek = await surecBaslangicMs(pid, varsayilanCalistirici());
    expect(gercek).not.toBeNull();
    const ekle = (id: string, bas: number): void => {
      db.run(`INSERT INTO proc(id, project_id, profile_id, pid, pgid, pid_started_at, port, log_path, status, started_at)
        VALUES (?, 'p', ?, ?, ?, ?, NULL, ?, 'saglikli', ?)`, id, id.slice(0, 8), pid, pid, bas, join(veri, 'x.log'), Date.now());
    };
    // pid yeniden kullanılmış gibi: kayıtlı başlangıç farklı.
    ekle('11111111-1111-4111-8111-111111111111', (gercek ?? 0) - 60_000);
    const { servis } = servisKur(db, veri, {});
    temizlik.push(() => servis.kapat());
    expect((await servis.durdur('11111111-1111-4111-8111-111111111111')).durum).toBe('durdu');
    expect(() => process.kill(pid, 0)).not.toThrow();

    // ps okunamıyor → sahiplik bilinmiyor → sinyal yok, hata.
    ekle('22222222-2222-4222-8222-222222222222', gercek ?? 0);
    const kor: KomutCalistirici = async () => ({ kod: -1, cikti: '' });
    const k = servisKur(db, veri, {}, { calistir: kor });
    temizlik.push(() => k.servis.kapat());
    await expect(k.servis.durdur('22222222-2222-4222-8222-222222222222')).rejects.toMatchObject({ kod: 'sahiplik_dogrulanamadi' });
    expect(() => process.kill(pid, 0)).not.toThrow();
    expect(await k.servis.sahiplen()).toBe(0);
    expect(k.servis.yonetici.durum('22222222-2222-4222-8222-222222222222')?.durum).toBe('sahipsiz');
  });

  it('Klonla ve çalıştır: önce kurulum gerekli, kurulumdan sonra aynı klonla çalışır (çift klon yok)', async () => {
    const klonKoku = join(veri, 'klonlar');
    let klonSayisi = 0;
    const git: KomutCalistirici = async (dosya, a) => {
      if (dosya === '/bin/zsh') {
        klonSayisi++;
        const hedef = a[4] ?? '';
        await kuklaKopyala('vite', hedef.slice(0, hedef.lastIndexOf('/')));
        const { rename } = await import('node:fs/promises');
        await rename(join(hedef.slice(0, hedef.lastIndexOf('/')), 'vite'), hedef);
        await mkdir(join(hedef, '.git'));
        await writeFile(join(hedef, '.git', 'uzak'), `https://github.com/${a[3] ?? ''}.git`);
        return { kod: 0, cikti: '' };
      }
      const url = await readFile(join(a[1] ?? '', '.git', 'uzak'), 'utf8').catch(() => null);
      return url === null ? { kod: 2, cikti: '' } : { kod: 0, cikti: url };
    };
    const { servis } = servisKur(db, veri, {}, { klonKoku: () => klonKoku, gitCalistir: git });
    temizlik.push(() => servis.kapat());

    const ilk = await servis.klonlaCalistir({ projeId: 'uzak-kukla', repo: 'sahip/uzak-kukla' });
    expect(ilk).toMatchObject({ durum: 'kurulum_gerekli', yeniKlon: true, kurulum: { komut: 'npm install' } });
    await mkdir(join(klonKoku, 'uzak-kukla', 'node_modules'));
    const ikinci = await servis.klonlaCalistir({ projeId: 'uzak-kukla', repo: 'sahip/uzak-kukla' });
    expect(ikinci).toMatchObject({ durum: 'calisiyor', yeniKlon: false, yerelYol: join(klonKoku, 'uzak-kukla') });
    expect(klonSayisi).toBe(1);
    const procId = ikinci.proc?.procId ?? '';
    const { pgid } = pgidAl(procId);
    temizlik.push(() => { try { process.kill(-pgid, 'SIGKILL'); } catch { /* yok */ } });
    const h = await bekleDurum(servis, procId, hazirMi);
    expect(h.port).toBe(h.atananPort);
    // Proje yaml'da olmasa da önbellekteki kökle profiller okunur.
    expect((await servis.profiller('uzak-kukla')).surecler[0]?.procId).toBe(procId);
    expect((await servis.durdur(procId)).durum).toBe('durdu');
    expect(grupBosMu(pgid)).toBe(true);
  }, 120_000);
});
