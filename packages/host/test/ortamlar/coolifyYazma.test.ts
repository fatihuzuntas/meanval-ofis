// M13 alt kapsam: host Coolify yazma (plan §7.2, §7.5). Deploy/restart yalnız masaüstü kartı onayıyla;
// POST'u host yürütür, yazma token'ı ayrı Keychain öğesi; okuma GET allowlist'i değişmez; tekrar yok.
import type { CoolifyPaneli } from '@ofis/contracts';
import { describe, expect, it, vi } from 'vitest';
import { coolifyYolIzinliMi } from '../../src/ortamlar/coolify/istemci.js';
import { coolifyYazmaMetotlariKaydet } from '../../src/ortamlar/coolify/rpc.js';
import { coolifyYazmaHedefi, CoolifyYazmaServisi } from '../../src/ortamlar/coolify/yazma.js';
import { AN, m5Ayar, m5Db } from '../simdi/kurulum.js';

const URL_ = 'https://panel.test';
const OKUMA = 'OKUMA-TOKEN-1111';
const YAZMA = 'YAZMA-TOKEN-2222';
const AYAR = m5Ayar({
  ortamlar: { coolify: [{ id: 'main', kurum: 'meanval', url: URL_, sir: 'ofis.coolify.main' }] },
  projeler: { web: { kurum: 'meanval', canli: { coolify: { panel: 'main', uuid: 'app1' } } } },
});
const PANEL: CoolifyPaneli = {
  panelId: 'main', kurumId: 'meanval', source: 'coolify', confidence: 'verified', stale: false, surum: 'v4.0.0',
  durum: 'incelendi', observedAt: AN, uygulamalar: [
    { uuid: 'app1', ad: 'Takvim', durum: 'running', saglik: 'saglikli', fqdn: [], sonDeploy: null, deployIncelendi: true },
  ],
};

function kur(sirlar: Record<string, string> = { 'ofis.coolify.main': OKUMA, 'ofis.coolify.main.yazma': YAZMA }) {
  const db = m5Db();
  let simdi = AN;
  const istekler: Array<{ url: string; yontem: string | undefined; yetki: string | undefined }> = [];
  const yanit = { govde: { deployments: [{ message: 'ok', resource_uuid: 'app1', deployment_uuid: 'dep9' }] } as unknown, durum: 200 };
  const olaylar: unknown[] = [];
  const servis = new CoolifyYazmaServisi({
    db, etkin: () => AYAR, saat: () => simdi, sirOku: (ad) => sirlar[ad] ?? null, paneller: () => [PANEL],
    yazici: { yaz: (o) => { olaylar.push(o); return 1; } },
    fetchSarmalKur: () => ({
      hedefTemelUrl: () => URL_,
      cagir: async (url, sec) => {
        istekler.push({ url, yontem: sec?.yontem, yetki: sec?.sirBasliklari?.['Authorization'] });
        return Response.json(yanit.govde, { status: yanit.durum });
      },
    }),
  });
  return { db, servis, istekler, yanit, olaylar, ilerle: (ms: number) => { simdi += ms; } };
}

describe('M13 host Coolify yazma', () => {
  it('yazma allowlist yalnız iki sabit fiildir; okuma istemcisi POST/deploy yolunu hâlâ reddeder', () => {
    expect(coolifyYazmaHedefi('deploy', 'app1')).toEqual({ yol: '/api/v1/deploy', sorgu: 'uuid=app1&force=false' });
    expect(coolifyYazmaHedefi('restart', 'app1')).toEqual({ yol: '/api/v1/applications/app1/restart', sorgu: '' });
    for (const kotu of ['../x', 'a/b', 'a?b', 'a&force=true', '']) expect(coolifyYazmaHedefi('deploy', kotu)).toBeNull();
    expect(coolifyYolIzinliMi('POST', '/api/v1/deploy', 'v4.0.0')).toBe(false);
    expect(coolifyYolIzinliMi('GET', '/api/v1/applications/app1/restart', 'v4.0.0')).toBe(false);
  });

  it('kart açmak ağ çağrısı yapmaz; ret POST yapmaz', async () => {
    const k = kur();
    try {
      const kart = k.servis.hazirla({ panelId: 'main', uuid: 'app1', fiil: 'deploy' });
      expect(kart).toMatchObject({ durum: 'acik', uygulamaAd: 'Takvim', fiil: 'deploy' });
      expect(k.istekler).toHaveLength(0);
      expect((await k.servis.karar(kart.kartId, false)).durum).toBe('reddedildi');
      expect(k.istekler).toHaveLength(0);
      await expect(k.servis.karar(kart.kartId, true)).rejects.toMatchObject({ kod: 'kart_kapali' });
      expect(() => k.servis.hazirla({ panelId: 'yok', uuid: 'app1', fiil: 'deploy' })).toThrow(/panel/i);
      expect(() => k.servis.hazirla({ panelId: 'main', uuid: 'baska', fiil: 'restart' })).toThrow(/görüntüsünde/);
    } finally {
      k.db.kapat();
    }
  });

  it('onaylı kart POST\'u yazma token\'ıyla bir kez yürütür; ikinci onay yürütmez', async () => {
    const k = kur();
    try {
      const kart = k.servis.hazirla({ panelId: 'main', uuid: 'app1', fiil: 'deploy' });
      const sonuc = await k.servis.karar(kart.kartId, true);
      expect(sonuc).toMatchObject({ durum: 'yurutuldu', deploymentUuid: 'dep9' });
      expect(k.istekler).toEqual([{ url: `${URL_}/api/v1/deploy?uuid=app1&force=false`, yontem: 'POST', yetki: `Bearer ${YAZMA}` }]);
      await expect(k.servis.karar(kart.kartId, true)).rejects.toMatchObject({ kod: 'kart_kapali' });
      expect(k.istekler).toHaveLength(1);

      const r = k.servis.hazirla({ panelId: 'main', uuid: 'app1', fiil: 'restart' });
      k.yanit.govde = { message: 'Restart request queued.', deployment_uuid: 'dep10' };
      expect(await k.servis.karar(r.kartId, true)).toMatchObject({ durum: 'yurutuldu', deploymentUuid: 'dep10' });
      expect(k.istekler[1]).toMatchObject({ url: `${URL_}/api/v1/applications/app1/restart`, yontem: 'POST' });
      expect(JSON.stringify(k.olaylar)).not.toContain(YAZMA);
    } finally {
      k.db.kapat();
    }
  });

  it('yazma anahtarı yoksa okuma token\'ı kullanılmaz; süresi dolan kart yürütülmez; HTTP hatası tekrar edilmez', async () => {
    const k = kur({ 'ofis.coolify.main': OKUMA });
    try {
      const kart = k.servis.hazirla({ panelId: 'main', uuid: 'app1', fiil: 'deploy' });
      expect(await k.servis.karar(kart.kartId, true)).toMatchObject({ durum: 'hata', mesaj: expect.stringMatching(/Yazma anahtarı/) });
      expect(k.istekler).toHaveLength(0);
    } finally {
      k.db.kapat();
    }
    const e = kur();
    try {
      const kart = e.servis.hazirla({ panelId: 'main', uuid: 'app1', fiil: 'deploy' });
      e.ilerle(11 * 60_000);
      expect((await e.servis.karar(kart.kartId, true)).durum).toBe('suresi_doldu');
      const ikinci = e.servis.hazirla({ panelId: 'main', uuid: 'app1', fiil: 'deploy' });
      e.yanit.durum = 403;
      expect(await e.servis.karar(ikinci.kartId, true)).toMatchObject({ durum: 'hata', mesaj: 'Yazma yetkisi yok' });
      expect(e.istekler).toHaveLength(1);
    } finally {
      e.db.kapat();
    }
  });

  it('RPC yalnız varsayılan ui rolüyle kaydedilir; kayıt modunda uygulama adı çıkmaz', async () => {
    const k = kur();
    try {
      const kayitlar = new Map<string, (p: unknown) => unknown>();
      const metotKaydet = vi.fn((ad: string, fn: (p: unknown) => unknown, ...ek: unknown[]) => {
        expect(ek).toEqual([]);
        kayitlar.set(ad, fn);
      });
      coolifyYazmaMetotlariKaydet({ metotKaydet } as never, k.servis, { acik: () => true, etkin: () => AYAR });
      expect([...kayitlar.keys()]).toEqual(['coolify.yazmaHazirla', 'coolify.yazmaKarar']);
      const kart = await kayitlar.get('coolify.yazmaHazirla')?.({ panelId: 'main', uuid: 'app1', fiil: 'restart' });
      expect(kart).toMatchObject({ uygulamaAd: null, uuid: 'app1', durum: 'acik' });
      await expect(Promise.resolve(kayitlar.get('coolify.yazmaHazirla')?.({ panelId: 'main', uuid: 'a/b', fiil: 'deploy' })))
        .rejects.toMatchObject({ kod: 'gecersiz_istek' });
      expect(k.istekler).toHaveLength(0);
    } finally {
      k.db.kapat();
    }
  });
});
