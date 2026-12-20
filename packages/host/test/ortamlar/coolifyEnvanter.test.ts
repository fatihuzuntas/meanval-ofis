import { describe, expect, it, vi } from 'vitest';
import { CoolifyEnvanteri, ENVANTER_ARALIK_MS, ENVANTER_TURU } from '../../src/ortamlar/coolify/envanter.js';
import { alanlariAyristir, envanterUygulamalari, sunuculariAyristir } from '../../src/ortamlar/coolify/envanterAyristir.js';
import { AN, m5Ayar, m5Db } from '../simdi/kurulum.js';

const TOKEN = 'SAHTE-ENVANTER-KANARYA-913';
const URL = 'https://panel.test';
const AYAR = m5Ayar({ ortamlar: { coolify: [{ id: 'main', kurum: 'meanval', url: URL, sir: 'ofis.coolify.main' }] } });
const SIR_ALANLARI = {
  sentinel_token: 'SENTINEL-GIZLI', logdrain_axiom_api_key: 'AXIOM-GIZLI', ssh_host_key: 'SSH-GIZLI',
};

function yanitlar(ek: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    '/api/v1/version': 'v4.0.0',
    '/api/v1/servers': [
      { uuid: 'srv1', name: 'Ana', ip: '203.0.113.10', settings: { is_reachable: true, is_usable: true, ...SIR_ALANLARI } },
      { uuid: 'srv2', name: 'Ad ile', ip: 'host.internal', settings: {} },
    ],
    '/api/v1/applications': [
      { uuid: 'app1', name: 'Site', fqdn: 'https://www.ornek.test,https://ornek.test', git_repository: 'https://github.com/Meanval/Site.git',
        git_branch: 'main', build_pack: 'nixpacks', http_basic_auth_password: 'BASIC-GIZLI', manual_webhook_secret_github: 'HOOK-GIZLI',
        docker_compose_raw: 'COMPOSE-GIZLI', git_full_url: `https://x:${TOKEN}@github.com/a/b` },
      { uuid: 'app2', name: 'Panel', fqdn: null },
    ],
    '/api/v1/servers/srv1/resources': [{ uuid: 'app1', type: 'application' }, { uuid: 'db1', type: 'standalone-postgresql' }],
    '/api/v1/servers/srv1/domains': [{ ip: '203.0.113.10', domains: ['ornek.test', 'www.ornek.test'] }],
    '/api/v1/servers/srv2/resources': [{ uuid: 'app2', type: 'application' }],
    '/api/v1/servers/srv2/domains': [],
    '/api/v1/applications/app2': { uuid: 'app2', git_repository: 'meanval/panel', git_branch: 'dev', build_pack: 'dockerfile' },
    ...ek,
  };
}

function kur(cevaplar = yanitlar(), saat = () => AN) {
  const db = m5Db();
  const cagir = vi.fn(async (url: string) => {
    const yol = new globalThis.URL(url).pathname;
    const g = cevaplar[yol];
    if (g === undefined) return new Response('yok', { status: 404 });
    return typeof g === 'string' ? new Response(g) : Response.json(g);
  });
  const envanter = new CoolifyEnvanteri({
    db, etkin: () => AYAR, saat, sirOku: (ad) => (ad === 'ofis.coolify.main' ? TOKEN : null),
    fetchSarmalKur: () => ({ hedefTemelUrl: () => URL, cagir }),
  });
  return { db, envanter, cagir };
}

describe('Coolify envanteri', () => {
  it('sunucu, uygulama eşlemesi ve git alanlarını sıralı okur; sır alanları saklanmaz', async () => {
    const { db, envanter, cagir } = kur();
    await expect(envanter.tik()).resolves.toBe(true);
    const yollar = cagir.mock.calls.map(([u]) => new globalThis.URL(u).pathname);
    expect(yollar).toEqual([
      '/api/v1/version', '/api/v1/servers', '/api/v1/applications',
      '/api/v1/servers/srv1/resources', '/api/v1/servers/srv1/domains',
      '/api/v1/servers/srv2/resources', '/api/v1/servers/srv2/domains', '/api/v1/applications/app2',
    ]);
    const [e] = envanter.oku();
    expect(e?.sunucular).toEqual([
      { uuid: 'srv1', ad: 'Ana', ip: '203.0.113.10', erisilebilir: true, kullanilabilir: true, fqdnler: ['ornek.test', 'www.ornek.test'] },
      { uuid: 'srv2', ad: 'Ad ile', ip: null, erisilebilir: null, kullanilabilir: null, fqdnler: [] },
    ]);
    expect(e?.uygulamalar).toEqual([
      { uuid: 'app1', ad: 'Site', sunucuUuid: 'srv1', repo: 'meanval/site', dal: 'main', buildPack: 'nixpacks',
        fqdnler: ['ornek.test', 'www.ornek.test'], ayrintiAt: null },
      { uuid: 'app2', ad: 'Panel', sunucuUuid: 'srv2', repo: 'meanval/panel', dal: 'dev', buildPack: 'dockerfile',
        fqdnler: [], ayrintiAt: AN },
    ]);
    expect([...envanter.bizimIpler()]).toEqual(['203.0.113.10']);
    const ham = db.get<{ data_json: string }>('SELECT data_json FROM env_snapshot WHERE kind = ?', ENVANTER_TURU)?.data_json ?? '';
    for (const sir of [TOKEN, 'SENTINEL', 'AXIOM', 'SSH-GIZLI', 'BASIC', 'HOOK', 'COMPOSE']) expect(ham).not.toContain(sir);
    db.kapat();
  });

  it('6 saat dolmadan yeniden okumaz; panel yoksa ağ yok', async () => {
    let simdi = AN;
    const { db, envanter, cagir } = kur(yanitlar(), () => simdi);
    await envanter.tik();
    const sayi = cagir.mock.calls.length;
    simdi = AN + ENVANTER_ARALIK_MS - 1;
    await expect(envanter.tik()).resolves.toBe(false);
    expect(cagir).toHaveBeenCalledTimes(sayi);
    const bos = new CoolifyEnvanteri({ db, etkin: () => null, sirOku: () => TOKEN, fetchSarmalKur: () => ({ hedefTemelUrl: () => URL, cagir }) });
    await expect(bos.tik()).resolves.toBe(false);
    expect(cagir).toHaveBeenCalledTimes(sayi);
    db.kapat();
  });

  it('okuma hatası eski envanteri silmez', async () => {
    let simdi = AN;
    const cevaplar = yanitlar();
    const { db, envanter } = kur(cevaplar, () => simdi);
    await envanter.tik();
    cevaplar['/api/v1/servers'] = 'bozuk';
    simdi = AN + ENVANTER_ARALIK_MS;
    await expect(envanter.tik()).resolves.toBe(false);
    expect(envanter.oku()[0]?.observedAt).toBe(AN);
    db.kapat();
  });

  it('ayrıştırıcı token taşıyan kimliği ve adı atar', () => {
    expect(sunuculariAyristir([{ uuid: TOKEN.slice(0, 20), name: `x ${TOKEN}`, ip: '1.1.1.1' }], TOKEN)?.[0]?.ad).toBeNull();
    expect(envanterUygulamalari([{ uuid: 'a1', name: 'A', git_repository: 'git@github.com:Sahip/Ad.git' }], TOKEN)?.[0]?.repo)
      .toBe('sahip/ad');
    expect(envanterUygulamalari('x', TOKEN)).toBeNull();
  });

  it('token taşıyan alan adı uygulama ve sunucu listelerine, saklanan envantere girmez', async () => {
    const sizan = `${TOKEN.toLowerCase()}.ornek.test`;
    expect(envanterUygulamalari([{ uuid: 'a1', fqdn: `https://${sizan},https://temiz.test` }], TOKEN)?.[0]?.fqdnler).toEqual(['temiz.test']);
    expect(alanlariAyristir([{ ip: '203.0.113.10', domains: [sizan, 'temiz.test'] }], TOKEN)).toEqual(['temiz.test']);
    const { db, envanter } = kur(yanitlar({
      '/api/v1/servers/srv1/domains': [{ ip: '203.0.113.10', domains: [sizan] }],
      '/api/v1/applications': [{ uuid: 'app1', name: 'Site', fqdn: `https://${sizan}`, git_repository: 'meanval/site' }],
    }));
    await envanter.tik();
    const ham = db.get<{ data_json: string }>('SELECT data_json FROM env_snapshot WHERE kind = ?', ENVANTER_TURU)?.data_json ?? '';
    expect(ham.toLowerCase()).not.toContain(TOKEN.toLowerCase());
    db.kapat();
  });

  it('panel adresi değişince eski envanter okunmaz ve hemen yeniden okunur', async () => {
    const ayar = { url: URL };
    const db = m5Db();
    const cagir = vi.fn(async (url: string) => {
      const g = yanitlar()[new globalThis.URL(url).pathname];
      return g === undefined ? new Response('yok', { status: 404 }) : typeof g === 'string' ? new Response(g) : Response.json(g);
    });
    const etkin = () => m5Ayar({ ortamlar: { coolify: [{ id: 'main', kurum: 'meanval', url: ayar.url, sir: 'ofis.coolify.main' }] } });
    const envanter = new CoolifyEnvanteri({
      db, etkin, saat: () => AN, sirOku: () => TOKEN, fetchSarmalKur: () => ({ hedefTemelUrl: () => ayar.url, cagir }),
    });
    await expect(envanter.tik()).resolves.toBe(true);
    expect(envanter.oku()).toHaveLength(1);
    ayar.url = 'https://baska-panel.test';
    expect(envanter.oku()).toEqual([]);
    expect([...envanter.bizimIpler()]).toEqual([]);
    await expect(envanter.tik()).resolves.toBe(true);
    expect(envanter.oku()).toHaveLength(1);
    db.kapat();
  });
});
