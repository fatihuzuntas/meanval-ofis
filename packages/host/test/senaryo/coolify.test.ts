import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoolifyYazmaKartiSemasi, PROTOKOL_SURUMU } from '@ofis/contracts';
import { expect, it, vi } from 'vitest';
import { baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from '../entegrasyon/yardimci.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

const PANEL_URL = 'https://coolify.example';
const OKUMA = 'sahte-ark-okuma';
const YAZMA = 'sahte-ark-yazma';
const AN = Date.parse('2026-11-22T06:00:00Z');

function yaml(proje: string): string {
  return `surum: 4
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  ark: {ad: ARK}
  kisisel: {ad: Kişisel}
projeler:
  ark-web:
    kurum: ark
    yol: ${JSON.stringify(proje)}
    canli: {coolify: {panel: ark, uuid: arkweb01}}
ortamlar:
  coolify:
    - {id: ark, kurum: ark, url: ${PANEL_URL}, sir: ofis.coolify.ark}
telegram: {etkin: false}
`;
}

it('SIR-13 ARK Yenile yeni okuma tokenını alır ve deploy kartı tek yetkili POST gönderir', async () => {
  const kok = await mkdtemp(join(tmpdir(), 'ofis-ark-'));
  const temizlik: (() => unknown)[] = [];
  const istekler: { adres: string; yontem: string; yetki: string | null }[] = [];
  let okuma: string | null = null;
  vi.stubEnv('HOME', kok);
  try {
    const k = await kurulumHazirla(kok, yaml);
    const s = sahteleriKur();
    s.fetch.mockImplementation(async (girdi, init) => {
      const adres = new URL(String(girdi instanceof Request ? girdi.url : girdi));
      if (adres.origin !== PANEL_URL) throw new Error('Beklenmeyen HTTP hedefi');
      istekler.push({ adres: adres.href, yontem: init?.method ?? 'GET', yetki: new Headers(init?.headers).get('authorization') });
      switch (adres.pathname) {
        case '/api/v1/version': return new Response('v4.0.0');
        case '/api/v1/applications': return Response.json([{ uuid: 'arkweb01', name: 'ARK Web', status: 'running:healthy' }]);
        case '/api/v1/deployments/applications/arkweb01': return Response.json({ deployments: [] });
        case '/api/v1/deploy': return Response.json({ deployments: [{ deployment_uuid: 'arkdep01' }] });
        default: return new Response(null, { status: 404 });
      }
    });
    const sec = hostSecenekleri(k, s);
    const host = await hostAc({ ...sec, servis: {
      ...sec.servis, saat: () => AN,
      sirOku: ad => ad === 'ofis.coolify.ark' ? okuma : ad === 'ofis.coolify.ark.yazma' ? YAZMA : null,
    } }, temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);

    expect(await cagir('ortam.yenile', { kurumId: 'ark' })).toMatchObject({
      ok: true, result: { coolify: [{ durum: 'incelenmedi', uygulamalar: [] }] },
    });
    expect(istekler).toEqual([]);
    okuma = OKUMA;
    expect(await cagir('ortam.yenile', { kurumId: 'ark' })).toMatchObject({
      ok: true, result: { coolify: [{ durum: 'incelendi', observedAt: AN, uygulamalar: [{ uuid: 'arkweb01' }] }] },
    });
    expect(istekler).toEqual(['/version', '/applications', '/deployments/applications/arkweb01?skip=0&take=1'].map(yol => ({
      adres: `${PANEL_URL}/api/v1${yol}`, yontem: 'GET', yetki: `Bearer ${OKUMA}`,
    })));

    const istek = { panelId: 'ark', uuid: 'arkweb01', fiil: 'deploy' };
    const kart = CoolifyYazmaKartiSemasi.parse((await cagir('coolify.yazmaHazirla', istek))['result']);
    expect(kart).toMatchObject({ durum: 'acik', uygulamaAd: 'ARK Web' });
    expect(istekler).toHaveLength(3);
    const karar = { kartId: kart.kartId, onay: true };
    expect(await cagir('coolify.yazmaKarar', karar)).toMatchObject({ ok: true, result: { durum: 'yurutuldu' } });
    expect(await cagir('coolify.yazmaKarar', karar)).toMatchObject({ ok: false, hata: { kod: 'coolify_kart_kapali' } });

    const kanca = await Istemci.ac(host.yollar.hostSock);
    temizlik.push(() => kanca.soket.destroy());
    kanca.gonder({ protocolVersion: PROTOKOL_SURUMU, token: host.sunucu.kancaTokenUret('sahte-kosu', 30_000), rol: 'kanca' });
    expect((await kanca.bekle(1))[0]).toMatchObject({ ok: true });
    kanca.gonder({ v: PROTOKOL_SURUMU, id: 'kanca-deploy', method: 'coolify.yazmaHazirla', params: istek });
    expect(await kanca.bul(idIle('kanca-deploy'))).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });

    host.sunucu.kayitModu.ayarla(true);
    expect(await cagir('coolify.yazmaHazirla', istek)).toMatchObject({ ok: true, result: { uygulamaAd: null } });
    expect(await cagir('coolify.yazmaHazirla', { ...istek, uuid: 'gozlenmedi' })).toMatchObject({
      ok: false, hata: { kod: 'coolify_uygulama_yok' },
    });
    expect(istekler.filter(i => i.yontem === 'POST')).toEqual([{
      adres: `${PANEL_URL}/api/v1/deploy?uuid=arkweb01&force=false`, yontem: 'POST', yetki: `Bearer ${YAZMA}`,
    }]);
  } finally {
    for (const fn of temizlik.reverse()) await fn();
    vi.unstubAllEnvs();
    await rm(kok, { recursive: true, force: true });
  }
}, 15_000);
