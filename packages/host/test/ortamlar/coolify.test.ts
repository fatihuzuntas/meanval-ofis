import { CoolifyPaneliSemasi } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { CoolifyIstemcisi, coolifyYolIzinliMi, DEPLOY_SORGUSU } from '../../src/ortamlar/coolify/istemci.js';
import { CoolifyPanelleri } from '../../src/ortamlar/coolify/paneller.js';
import { m5BildirimSablonu } from '../../src/outbox/m5Sablonlari.js';
import { AN, m5Ayar, m5Db, m5Outbox } from '../simdi/kurulum.js';

const TOKEN = 'SAHTE-PANEL-KANARYA-487';
const URL = 'https://panel.test';
const AYAR = m5Ayar({
  ortamlar: { coolify: [
    { id: 'main', kurum: 'meanval', url: URL, sir: 'ofis.coolify.main' },
    { id: 'eski', kurum: 'ikincil', url: 'https://eski.test', sir: 'ofis.coolify.eski.ro' },
    { id: 'bos', kurum: 'meanval', url: 'https://bos.test', sir: 'ofis.coolify.bos' },
  ] },
});

describe('M5 Coolify', () => {
  it('okuma tokenı eklendiğinde otomatik bekleme sürer, elle Yenile hemen GET atar', async () => {
    const db = m5Db();
    let token: string | null = null;
    const cagir = vi.fn(async (url: string) => url.endsWith('/version') ? new Response('v4.0.0') : Response.json([]));
    const paneller = new CoolifyPanelleri({
      db, etkin: () => AYAR, saat: () => AN,
      sirOku: ad => ad === 'ofis.coolify.main' ? token : null,
      fetchSarmalKur: () => ({ hedefTemelUrl: () => URL, cagir }),
    });
    try {
      await paneller.tik('meanval', true);
      expect(paneller.durum('meanval')[0]?.durum).toBe('incelenmedi');
      token = TOKEN;
      await paneller.tik('meanval');
      expect(cagir).not.toHaveBeenCalled();
      await paneller.tik('meanval', true);
      expect(cagir.mock.calls.map(([url]) => url)).toEqual([`${URL}/api/v1/version`, `${URL}/api/v1/applications`]);
      expect(paneller.durum('meanval')[0]).toMatchObject({ durum: 'incelendi', observedAt: AN });
    } finally {
      db.kapat();
    }
  });

  it('sürüm ve yöntem sınırlarını ağ çağrısından önce uygular', async () => {
    const surum = 'v4.0.0-beta.441';
    expect(coolifyYolIzinliMi('GET', '/api/v1/applications', surum)).toBe(true);
    expect(coolifyYolIzinliMi('GET', '/api/v1/deployments/applications/app123', surum)).toBe(true);
    expect(coolifyYolIzinliMi('GET', '/api/v1/deployments/dep123', surum)).toBe(true);
    expect(coolifyYolIzinliMi('GET', '/api/v1/applications', 'v5.0.0')).toBe(false);
    expect(coolifyYolIzinliMi('POST', '/api/v1/applications', surum)).toBe(false);
    // Envanter yolları açık; tekil sunucu, validate, envs ve sorgu dizgesi yasak.
    for (const yol of ['/api/v1/servers', '/api/v1/servers/srv1/resources', '/api/v1/servers/srv1/domains', '/api/v1/applications/app1']) {
      expect(coolifyYolIzinliMi('GET', yol, surum), yol).toBe(true);
    }
    for (const yol of ['/api/v1/servers/srv1', '/api/v1/servers/srv1/validate', '/api/v1/servers/srv1/envs',
      '/api/v1/applications/app1/envs', '/api/v1/projects/p1/envs', '/api/v1/applications/envs', '/api/v1/servers?x=1',
      '/api/v1/servers/srv1/domains?x=1']) {
      expect(coolifyYolIzinliMi('GET', yol, surum), yol).toBe(false);
    }

    const fetchFn = vi.fn<typeof fetch>(async () => new Response(surum));
    const ag = new FetchSarmal({ fetchFn, coolifyPanelleri: [{ id: 'main', url: URL }] });
    const istemci = new CoolifyIstemcisi(ag, 'main', TOKEN, () => AN);
    await expect(istemci.oku('/api/v1/applications')).rejects.toMatchObject({ kod: 'desteklenmiyor' });
    await expect(istemci.surumOku()).resolves.toBe(surum);
    const yazmalar = ['deploy', 'applications/abc/start', 'applications/abc/stop', 'applications/abc/restart',
      'applications/abc/execute', 'applications/abc/envs', 'deployments/cancel', 'deployments/%72estart',
      'deployments/abc/../cancel', 'deployments/abc?foo=x', 'applications\n'];
    for (const yol of yazmalar) {
      await expect(istemci.oku(`/api/v1/${yol}`)).rejects.toMatchObject({ kod: 'desteklenmiyor' });
    }
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[1]).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(new Headers(fetchFn.mock.calls[0]?.[1]?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    const yanlisTemel = new CoolifyIstemcisi({ hedefTemelUrl: () => `${URL}/deploy`, cagir: () => fetchFn(URL) }, 'main', TOKEN, () => AN);
    await expect(yanlisTemel.surumOku()).rejects.toMatchObject({ kod: 'desteklenmiyor' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('dağıtım listesini yalnız en yeni kayıtla ister; sorgu başka yola ya da biçime eklenemez', async () => {
    const fetchFn = vi.fn<typeof fetch>(async (girdi) => String(girdi).endsWith('/version')
      ? new Response('v4.0.0') : Response.json({ deployments: [] }));
    const ag = new FetchSarmal({ fetchFn, coolifyPanelleri: [{ id: 'main', url: URL }] });
    const istemci = new CoolifyIstemcisi(ag, 'main', TOKEN, () => AN);
    await istemci.surumOku();
    await expect(istemci.oku('/api/v1/deployments/applications/app1', DEPLOY_SORGUSU)).resolves.toEqual({ deployments: [] });
    expect(String(fetchFn.mock.calls[1]?.[0])).toBe(`${URL}/api/v1/deployments/applications/app1?skip=0&take=1`);
    await expect(istemci.oku('/api/v1/applications', DEPLOY_SORGUSU)).rejects.toMatchObject({ kod: 'desteklenmiyor' });
    const sahte = '?skip=0&take=99' as typeof DEPLOY_SORGUSU;
    await expect(istemci.oku('/api/v1/deployments/applications/app1', sahte)).rejects.toMatchObject({ kod: 'desteklenmiyor' });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('sadece izinli alanları saklar, 429 ve 403 durumlarını ayırır, Keychain adını sabitler', async () => {
    const db = m5Db();
    try {
      let simdi = AN;
      let kod = 200;
      const istekler: string[] = [];
      const sirOku = vi.fn((ad: string) => ad === 'ofis.coolify.main' ? TOKEN : null);
      const p = new CoolifyPanelleri({
        db, etkin: () => AYAR, saat: () => simdi, sirOku,
        fetchSarmalKur: () => ({
          hedefTemelUrl: () => URL,
          cagir: async url => {
            istekler.push(url);
            if (kod !== 200) return new Response(TOKEN, { status: kod, headers: { 'retry-after': '120' } });
            if (url.endsWith('/version')) return new Response('"v4.0.0"');
            if (url.endsWith('/applications')) return Response.json([
              { uuid: 'app1', name: 'Takvim', status: 'running:healthy', is_health_check_enabled: true,
                fqdn: `https://takvim.test,https://a:${TOKEN}@yasak.test/path,https://sorgu.test/?secret=${TOKEN}`,
                compose: TOKEN, labels: TOKEN, git_repository: TOKEN },
              { uuid: 'app2', status: 'running:unhealthy', is_health_check_enabled: false },
            ]);
            return Response.json({ deployments: [
              { deployment_uuid: 'dep1', status: 'finished', created_at: '2026-11-22 06:00:00',
                updated_at: '2026-11-22 06:01:00', logs: TOKEN, configuration_snapshot: { SECRET: TOKEN } },
            ] });
          },
        }),
      });
      await p.tik();
      const sonuc = p.durum();
      expect(sonuc.every(x => CoolifyPaneliSemasi.safeParse(x).success)).toBe(true);
      expect(sonuc.map(k => [k.panelId, k.kurumId, k.durum])).toEqual([
        ['main', 'meanval', 'incelendi'], ['eski', 'ikincil', 'incelenmedi'], ['bos', 'meanval', 'incelenmedi'],
      ]);
      expect(sonuc[0]?.uygulamalar[0]).toEqual({
        uuid: 'app1', ad: 'Takvim', durum: 'running', saglik: 'saglikli', fqdn: ['takvim.test'],
        sonDeploy: { deploymentUuid: 'dep1', deploymentStatus: 'finished', deploymentStartedAt: AN, deploymentFinishedAt: AN + 60_000 },
        deployIncelendi: true,
      });
      expect(sonuc[0]?.uygulamalar[1]?.saglik).toBe('healthcheck_yok');
      expect(JSON.stringify(db.all('SELECT * FROM env_snapshot'))).not.toContain(TOKEN);
      expect(sirOku.mock.calls.map(([ad]) => ad)).toEqual(['ofis.coolify.main', 'ofis.coolify.eski', 'ofis.coolify.bos']);
      expect(istekler).toHaveLength(4);

      kod = 429;
      simdi += 60_000;
      await p.tik('meanval');
      expect(p.durum()[0]).toMatchObject({ durum: 'incelendi', stale: true, observedAt: AN });
      simdi += 119_000;
      await p.tik('meanval', true);
      expect(istekler).toHaveLength(5);
      kod = 403;
      simdi += 1000;
      await p.tik('meanval');
      expect(p.durum()[0]).toMatchObject({ durum: 'incelenmedi', observedAt: null, uygulamalar: [] });
      expect(db.get("SELECT 1 FROM env_snapshot WHERE kind = 'coolify'")).toBeUndefined();
    } finally {
      db.kapat();
    }
  });

  it('sağlık flappingini eler, düzelmeyi gönderir ve 15 dakika aynı sorunu bastırır', async () => {
    let simdi = AN;
    let durum = 'running:healthy';
    const b = m5Outbox();
    const sec = {
      db: b.db, etkin: () => AYAR, saat: () => simdi, bildirim: b, sirOku: (ad: string) => ad === 'ofis.coolify.main' ? TOKEN : null,
      fetchSarmalKur: () => ({
        hedefTemelUrl: () => URL,
        cagir: async (url: string) => url.endsWith('/version') ? new Response('v4.0.0')
          : url.endsWith('/applications') ? Response.json([{ uuid: 'app', status: durum }]) : Response.json({ deployments: [] }),
      }),
    };
    let p = new CoolifyPanelleri(sec);
    const satirlar = () => b.db.all<{ topic: 'coolify_unhealthy'; sensitivity: 'is'; payload_json: string }>(
      "SELECT topic, sensitivity, payload_json FROM notification_outbox WHERE topic = 'coolify_unhealthy' ORDER BY rowid");
    const tik = async (ms: number, yeni: string) => {
      simdi = AN + ms;
      durum = yeni;
      await p.tik(undefined, true);
    };
    try {
      await tik(0, 'running:healthy');
      await tik(1000, 'running:unhealthy');
      await tik(59_000, 'running:healthy');
      expect(satirlar()).toEqual([]);
      await tik(60_000, 'running:unhealthy');
      p = new CoolifyPanelleri(sec);
      await tik(120_000, 'running:unhealthy');
      await tik(180_000, 'running:healthy');
      await tik(240_000, 'running:healthy');
      await tik(300_000, 'running:unhealthy');
      await tik(360_000, 'running:unhealthy');
      expect(satirlar()).toHaveLength(2);
      expect(satirlar().map(s => m5BildirimSablonu(s, JSON.parse(s.payload_json)))).toEqual([
        'Coolify · Uygulama sağlıksız', 'Coolify · Uygulama yeniden sağlıklı',
      ]);
    } finally {
      b.kapat();
    }
  });
});
