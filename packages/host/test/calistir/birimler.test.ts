// Saf birimler: komut hazırlama, sağlayıcı yasağı, port ataması, sağlık geçişi, süreç gözlemi ayrıştırma.
import { readdir, readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CalistirProfili } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { komutHazirla, saglayiciKomutuMu } from '../../src/calistir/komut.js';
import { AYRILMIS_PORTLAR, portAta, portTabani, tercihPortu } from '../../src/calistir/port.js';
import { fetchYoklayici, gosterilenPort, sonrakiDurum } from '../../src/calistir/saglik.js';
import {
  dinlenenPortlar, grupSahipligi, lsofAyristir, lstartCoz, psAyristir, surecBaslangicMs, varsayilanCalistirici,
  type KomutCalistirici,
} from '../../src/surec/gozlem.js';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const profil = (ek: Partial<CalistirProfili>): CalistirProfili => ({ id: 'dev', ad: 'Dev', komut: 'pnpm run dev', kaynak: 'otomatik', tur: 'betik', ...ek });

describe('komut', () => {
  it('port bayrağı ekler; npm run araya -- koyar; {PORT} yer tutucusu doldurulur', () => {
    expect(komutHazirla(profil({ port: { tercih: 5173, arg: '--port' } }), 4100)).toBe('pnpm run dev --port 4100');
    expect(komutHazirla(profil({ komut: 'npm run build && npm run preview', port: { tercih: 1, arg: '--port' } }), 4101))
      .toBe('npm run build && npm run preview -- --port 4101');
    expect(komutHazirla(profil({ komut: 'docker run -p {PORT}:80 x', port: { tercih: 8080 } }), 4102)).toBe('docker run -p 4102:80 x');
    expect(komutHazirla(profil({ port: { tercih: 3000, env: 'PORT' } }), 4103)).toBe('pnpm run dev');
    expect(komutHazirla(profil({ komut: 'docker compose up', port: { tercih: 8080, arg: '--port', sabit: true } }), 8080)).toBe('docker compose up');
    expect(komutHazirla(profil({}), null)).toBe('pnpm run dev');
  });

  it('sağlayıcı CLI komutlarını tanır (M2 kabul 12)', () => {
    for (const k of ['claude -p merhaba', '/usr/local/bin/codex exec x', 'cd a && agy -p x', 'npx gemini', '"claude"']) {
      expect(saglayiciKomutuMu(k)).toBe(true);
    }
    for (const k of ['pnpm run dev', 'node claude-istemci.js', 'docker compose up', 'npm run codexify']) {
      expect(saglayiciKomutuMu(k)).toBe(false);
    }
  });

  it('calistir/** sağlayıcı adaptörü ya da sağlayıcı kaydını içe aktarmaz', async () => {
    const dosyalar = (await readdir(join(SRC, 'calistir'))).filter(d => d.endsWith('.ts'));
    expect(dosyalar.length).toBeGreaterThan(5);
    for (const d of dosyalar) {
      const metin = await readFile(join(SRC, 'calistir', d), 'utf8');
      expect(metin, d).not.toMatch(/from '\.\.\/(adapters|saglayicilar)/);
      expect(metin, d).not.toMatch(/dangerously|bypassPermissions/);
    }
  });
});

describe('port ataması (plan §5.2)', () => {
  const sunucular: Server[] = [];
  afterEach(async () => {
    for (const s of sunucular.splice(0)) await new Promise<void>(c => s.close(() => c()));
  });

  it('taban 4100 + 10 × sıra; yaml portu önceliklidir; k. profil taban + k', () => {
    expect(portTabani(undefined, 0)).toBe(4100);
    expect(portTabani(undefined, 3)).toBe(4130);
    expect(portTabani(4500, 3)).toBe(4500);
    expect(tercihPortu(profil({ port: { tercih: 5173 } }), 2, 4130)).toBe(4132);
    expect(tercihPortu(profil({ kaynak: 'elle', port: { tercih: 5999 } }), 2, 4130)).toBe(5999);
    expect(tercihPortu(profil({ port: { tercih: 8081, sabit: true } }), 0, 4130)).toBe(8081);
    expect(tercihPortu(profil({}), 0, 4130)).toBeNull();
  });

  it('dolu portta bloktaki sonraki boş port; ofis/yabancı sahibi bildirilir; sabit port kaymaz', async () => {
    const lsof: KomutCalistirici = async (_d, a) => (a.includes('-iTCP:4131') ? { kod: 0, cikti: 'p777\ncnode\n' } : { kod: 1, cikti: '' });
    const d = { yonetilen: new Map([[4130, 'a3f1c2de-0000-4000-8000-000000000001']]), calistir: lsof, bosMu: async () => true };
    const a = await portAta(4130, 4130, false, d);
    expect(a.port).toBe(4132);
    expect(a.cakismalar).toEqual([
      { port: 4130, sahip: 'ofis', procId: 'a3f1c2de-0000-4000-8000-000000000001' },
      { port: 4131, sahip: 'yabanci', pid: 777, komut: 'node' },
    ]);
    const sabit = await portAta(4130, 4130, true, d);
    expect(sabit).toEqual({ port: 4130, cakismalar: [{ port: 4130, sahip: 'ofis', procId: 'a3f1c2de-0000-4000-8000-000000000001' }] });
    expect(await portAta(null, 4130, false, d)).toEqual({ port: null, cakismalar: [] });
  });

  it('gerçek: dinlenen portu lsof ile yabancı süreç olarak görür ve sonrakini atar', async () => {
    const s = createServer();
    sunucular.push(s);
    await new Promise<void>(c => s.listen(0, '127.0.0.1', () => c()));
    const dolu = (s.address() as { port: number }).port;
    const a = await portAta(dolu, dolu, false, { yonetilen: new Map(), calistir: varsayilanCalistirici() });
    expect(a.port).not.toBe(dolu);
    expect(a.cakismalar[0]).toMatchObject({ port: dolu, sahip: 'yabanci', pid: process.pid });
    expect(await dinlenenPortlar([process.pid], varsayilanCalistirici())).toContain(dolu);
  });
});

describe('sağlık (plan §5.3)', () => {
  it('basliyor → hazir → saglikli | yanitsiz; zaman aşımında yanitsiz', () => {
    const t = { gecenMs: 1000, zamanAsimiSn: 90 };
    expect(sonrakiDurum({ ...t, durum: 'basliyor', isaret: false })).toBe('basliyor');
    expect(sonrakiDurum({ ...t, durum: 'basliyor', isaret: true })).toBe('hazir');
    expect(sonrakiDurum({ ...t, durum: 'hazir', isaret: true })).toBe('saglikli');
    expect(sonrakiDurum({ ...t, durum: 'saglikli', isaret: false })).toBe('yanitsiz');
    expect(sonrakiDurum({ durum: 'basliyor', isaret: false, gecenMs: 91_000, zamanAsimiSn: 90 })).toBe('yanitsiz');
    expect(sonrakiDurum({ ...t, durum: 'durdu', isaret: true })).toBe('durdu');
    expect(gosterilenPort(4100, [4100, 4101])).toBe(4100);
    expect(gosterilenPort(4100, [5180])).toBe(5180);
    expect(gosterilenPort(4100, [])).toBe(4100);
  });

  it('yoklayıcı yalnız loopback URL üretir ve fetchSarmal üzerinden gider', async () => {
    const urller: string[] = [];
    const y = fetchYoklayici({ cagir: async (u: string) => { urller.push(u); throw new Error('x'); } });
    expect(await y(4100, '/saglik')).toBe(false);
    expect(urller).toEqual(['http://127.0.0.1:4100/saglik', 'http://[::1]:4100/saglik']);
    const ok = fetchYoklayici({ cagir: async () => new Response('ok') });
    expect(await ok(4100, '/')).toBe(true);
  });
});

describe('süreç gözlemi (salt okur)', () => {
  it('lstart ve ps ayrıştırma', () => {
    expect(lstartCoz('Sun Nov 22 04:03:01 2026')).toBe(Date.parse('Sun Nov 22 04:03:01 2026'));
    expect(lstartCoz('bozuk')).toBeNull();
    const t = psAyristir('  101   101 Sun Nov 22 04:03:01 2026\n  102   101 Sun Nov 22 04:03:02 2026\nçöp\n');
    expect(t).toEqual([
      { pid: 101, pgid: 101, baslangic: Date.parse('Sun Nov 22 04:03:01 2026') },
      { pid: 102, pgid: 101, baslangic: Date.parse('Sun Nov 22 04:03:02 2026') },
    ]);
  });

  it('grup sahipliği: pid yeniden kullanımı yabancıdır, lider yoksa üyeler denetlenir', () => {
    const b = 1_000_000;
    expect(grupSahipligi([{ pid: 10, pgid: 10, baslangic: b }], 10, b)).toBe('bizim');
    expect(grupSahipligi([{ pid: 10, pgid: 10, baslangic: b + 5000 }], 10, b)).toBe('yabanci');
    expect(grupSahipligi([{ pid: 10, pgid: 3, baslangic: b }], 10, b)).toBe('yabanci');
    expect(grupSahipligi([{ pid: 11, pgid: 10, baslangic: b + 1000 }], 10, b)).toBe('bizim');
    expect(grupSahipligi([{ pid: 11, pgid: 10, baslangic: b - 1000 }], 10, b)).toBe('yabanci');
    expect(grupSahipligi([], 10, b)).toBe('bos');
    expect(grupSahipligi(null, 10, b)).toBe('bilinmiyor');
  });

  it('lsof -F ayrıştırma ve gerçek başlangıç zamanı', async () => {
    const m = lsofAyristir('p12\ncnode\nf20\nn127.0.0.1:5173\nf21\nn[::1]:5173\np13\nn*:3000\n');
    expect(m.get(12)).toEqual({ portlar: [5173], komut: 'node' });
    expect(m.get(13)).toEqual({ portlar: [3000] });
    const bas = await surecBaslangicMs(process.pid, varsayilanCalistirici());
    expect(bas).not.toBeNull();
    expect(Math.abs((bas ?? 0) - (Date.now() - process.uptime() * 1000))).toBeLessThan(5_000);
    expect(await surecBaslangicMs(-1, varsayilanCalistirici())).toBeNull();
  });

  it('gozlem.ts hiçbir sürece sinyal göndermez', async () => {
    const metin = await readFile(join(SRC, 'surec', 'gozlem.ts'), 'utf8');
    expect(metin).not.toMatch(/\.kill\(|spawn\(/);
  });
});

describe('kusur 20: otomatik port tabanı AirPlay portlarını seçmez', () => {
  it('portTabani 5000 ve 7000 bloklarını atlar, sıra artarken tekdüze kalır', () => {
    const taban = portTabani;
    const tabanlar = Array.from({ length: 400 }, (_, i) => taban(undefined, i));
    for (const t of tabanlar) expect(AYRILMIS_PORTLAR.has(t)).toBe(false);
    expect(new Set(tabanlar).size).toBe(tabanlar.length);
    expect(taban(undefined, 89)).toBe(4990);
    expect(taban(undefined, 90)).toBe(5010);
    expect(taban(4321, 90)).toBe(4321);
  });
});

describe('kusur 39: compose çağrısı ayrıştırma', () => {
  it('alıntılı boşluklu -f yolu, -p ve up -d tanınır; compose up yoksa null', async () => {
    const { composeCagrisiBul } = await import('../../src/calistir/compose.js');
    expect(composeCagrisiBul('docker compose -f "dev ortam.yml" -p ofis up --build'))
      .toEqual({ genel: ['-f', 'dev ortam.yml', '-p', 'ofis'], ayrik: false });
    expect(composeCagrisiBul('pnpm i && docker-compose up -d')).toEqual({ genel: [], ayrik: true });
    expect(composeCagrisiBul('docker compose up --detach && echo -d')).toEqual({ genel: [], ayrik: true });
    expect(composeCagrisiBul('docker compose up && echo -d')).toEqual({ genel: [], ayrik: false });
    expect(composeCagrisiBul('docker compose logs -f')).toBeNull();
    expect(composeCagrisiBul('pnpm dev')).toBeNull();
  });
});
