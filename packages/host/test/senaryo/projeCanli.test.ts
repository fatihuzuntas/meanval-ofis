// Proje kartının canlı satırı (plan §5.4): adresler onaylı YAML'dan, sağlık mevcut Coolify gözleminden.
// Pano okuması yeni HTTP isteği üretmez; aynı adlı iki uygulamada hedef tahmin edilmez; kayıt modunda adres yok.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi, ProjePanoSonucuSemasi, type PanoProjesi } from '@ofis/contracts';
import { expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from '../entegrasyon/yardimci.js';

const PANEL_URL = 'https://coolify.example';
const AN = Date.parse('2026-11-22T06:00:00Z');

// Proje klasörü yazılmaz: kayıt modu klasör adını da gerçek ad sayar ve yanıt metninde değiştirir.
function yaml(): string {
  return `surum: 4
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  ark: {ad: ARK, takmaAd: Kurum A}
  kisisel: {ad: Kişisel}
projeler:
  ark-web:
    kurum: ark
    ad: ARK Vitrin
    takmaAd: Proje A
    canli: {url: 'https://ark.example/giris', demo: 'http://localhost:4100', coolify: {panel: ark, uygulama: ARK Web}}
  ikiz:
    kurum: ark
    ad: İkiz Site
    canli: {coolify: {panel: ark, uygulama: Ikiz}}
  ikiz-kimlikli:
    kurum: ark
    ad: İkiz Kimlikli
    canli: {coolify: {panel: ark, uuid: ikiz0002}}
ortamlar:
  coolify:
    - {id: ark, kurum: ark, url: ${PANEL_URL}, sir: ofis.coolify.ark}
telegram: {etkin: false}
`;
}

function proje(sonuc: unknown, ad: string): PanoProjesi {
  const p = ProjePanoSonucuSemasi.parse(sonuc).projeler.find(x => x.ad === ad);
  if (p === undefined) throw new Error(`Pano projesi yok: ${ad}`);
  return p;
}

it('proje kartı canlı/demo/Coolify bağlantısını ve mevcut sağlık gözlemini taşır; aynı adda tahmin yok', async () => {
  const kok = await mkdtemp(join(tmpdir(), 'ofis-canli-'));
  const temizlik: (() => unknown)[] = [];
  const istekler: string[] = [];
  vi.stubEnv('HOME', kok);
  try {
    const k = await kurulumHazirla(kok, yaml);
    const s = sahteleriKur();
    s.fetch.mockImplementation(async (girdi) => {
      const adres = new URL(String(girdi instanceof Request ? girdi.url : girdi));
      if (adres.origin !== PANEL_URL) throw new Error('Beklenmeyen HTTP hedefi');
      istekler.push(adres.pathname);
      switch (adres.pathname) {
        case '/api/v1/version': return new Response('v4.0.0');
        case '/api/v1/applications': return Response.json([
          { uuid: 'arkweb01', name: 'ARK Web', status: 'running:healthy' },
          { uuid: 'ikiz0001', name: 'Ikiz', status: 'exited:unhealthy' },
          { uuid: 'ikiz0002', name: 'Ikiz', status: 'running:unhealthy' },
        ]);
        default: return Response.json({ deployments: [] });
      }
    });
    const sec = hostSecenekleri(k, s);
    const host = await hostAc({ ...sec, servis: {
      ...sec.servis, saat: () => AN, sirOku: ad => ad === 'ofis.coolify.ark' ? 'sahte-okuma' : null,
    } }, temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);

    // Gözlem yokken pano yoklama başlatmaz; Coolify bağlantısı "gözlenmedi" nedeniyle kapalı.
    const ilk = await cagir('proje.pano', {});
    expect(proje(ilk['result'], 'ARK Vitrin').canli).toEqual({
      baglantilar: [
        { tur: 'canli', url: 'https://ark.example/giris', engel: null },
        { tur: 'demo', url: 'http://localhost:4100/', engel: 'https_degil' },
        { tur: 'coolify', url: null, engel: 'gozlenmedi' },
      ],
      coolify: { esleme: 'gozlenmedi', uygulamaAd: null, durum: null, saglik: null, observedAt: null, stale: false },
    });
    expect(istekler).toEqual([]);

    expect(await cagir('ortam.yenile', { kurumId: 'ark' })).toMatchObject({ ok: true });
    const yoklama = istekler.length;
    const pano = await cagir('proje.pano', {});
    expect(istekler).toHaveLength(yoklama);
    expect(proje(pano['result'], 'ARK Vitrin').canli).toMatchObject({
      baglantilar: [{ tur: 'canli', engel: null }, { tur: 'demo' }, { tur: 'coolify', url: `${PANEL_URL}/`, engel: null }],
      coolify: { esleme: 'eslesti', uygulamaAd: 'ARK Web', durum: 'running', saglik: 'saglikli', observedAt: AN, stale: false },
    });
    expect(proje(pano['result'], 'İkiz Site').canli).toEqual({
      baglantilar: [{ tur: 'coolify', url: null, engel: 'belirsiz' }],
      coolify: { esleme: 'belirsiz', uygulamaAd: null, durum: null, saglik: null, observedAt: AN, stale: false },
    });
    expect(proje(pano['result'], 'İkiz Kimlikli').canli).toMatchObject({
      baglantilar: [{ tur: 'coolify', url: `${PANEL_URL}/`, engel: null }],
      coolify: { esleme: 'eslesti', durum: 'running', saglik: 'sagliksiz' },
    });

    host.sunucu.kayitModu.ayarla(true);
    const gizli = await cagir('proje.pano', {});
    const metin = JSON.stringify(gizli);
    expect(metin).not.toMatch(/ark\.example|coolify\.example|localhost|ARK Web|ARK Vitrin/u);
    expect(proje(gizli['result'], 'Proje A').canli).toEqual({
      baglantilar: ['canli', 'demo', 'coolify'].map(tur => ({ tur, url: null, engel: 'kayit_modu' })),
      coolify: { esleme: 'eslesti', uygulamaAd: null, durum: 'running', saglik: 'saglikli', observedAt: AN, stale: false },
    });
    expect(istekler).toHaveLength(yoklama);
  } finally {
    for (const fn of temizlik.reverse()) await fn();
    vi.unstubAllEnvs();
    await rm(kok, { recursive: true, force: true });
  }
}, 15_000);

function atamaYamli(): string {
  return `surum: 4
# Üst yorum
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  ark: {ad: ARK, takmaAd: Kurum A}
  kisisel: {ad: Kişisel}
projeler:
  ark-web:
    # Proje yorumu
    kurum: ark
    ad: ARK Vitrin
    canli: {url: 'https://ark.example', coolify: {panel: ark, uygulama: ARK Web}}
  bos:
    kurum: ark
    ad: Boş Proje
ortamlar:
  coolify:
    - {id: ark, kurum: ark, url: ${PANEL_URL}, sir: ofis.coolify.ark}
    - {id: ark-yedek, kurum: ark, url: ${PANEL_URL}, sir: ofis.coolify.ark-yedek}
    - {id: mv, kurum: meanval, url: ${PANEL_URL}, sir: ofis.coolify.mv}
telegram: {etkin: false}
`;
}

it('proje.coolifyAta canli.coolify düğümünü yorumları koruyarak yazar/siler; başka kurumun paneli reddedilir; pano seçenekleri taşır', async () => {
  const kok = await mkdtemp(join(tmpdir(), 'ofis-coolify-ata-'));
  const temizlik: (() => unknown)[] = [];
  vi.stubEnv('HOME', kok);
  try {
    const k = await kurulumHazirla(kok, atamaYamli);
    const host = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    const cagir = await baglan(host, temizlik);
    await ilkKurulumuOnayla(cagir);
    const yamlOku = () => readFile(k.yamlYolu, 'utf8');

    const pano = await cagir('proje.pano', {});
    expect(proje(pano['result'], 'ARK Vitrin')).toMatchObject({ coolifyPanel: 'ark', coolifySecenekleri: ['ark', 'ark-yedek'] });
    expect(proje(pano['result'], 'Boş Proje')).toMatchObject({ coolifyPanel: null, coolifySecenekleri: ['ark', 'ark-yedek'] });

    const hata = (y: Record<string, unknown>) => (y['hata'] as { kod?: string } | undefined)?.kod;
    expect(hata(await cagir('proje.coolifyAta', { projeId: 'ark-web', panelId: 'mv' }))).toBe('panel_yok');
    expect(hata(await cagir('proje.coolifyAta', { projeId: 'ark-web', panelId: 'yok' }))).toBe('panel_yok');
    expect(hata(await cagir('proje.coolifyAta', { projeId: 'yok', panelId: null }))).toBe('proje_yok');

    // Aynı panel: dosya değişmez.
    const ilkMetin = await yamlOku();
    expect((await cagir('proje.coolifyAta', { projeId: 'ark-web', panelId: 'ark' }))['result']).toEqual({ adet: 1 });
    expect(await yamlOku()).toBe(ilkMetin);

    // Panel değişir: eski uygulama/uuid düşer, kardeş alanlar ve yorumlar kalır.
    expect((await cagir('proje.coolifyAta', { projeId: 'ark-web', panelId: 'ark-yedek' }))['result']).toEqual({ adet: 1 });
    let metin = await yamlOku();
    expect(metin).toContain('# Üst yorum');
    expect(metin).toContain('# Proje yorumu');
    let veri = OfisYamlSemasi.parse(parse(metin));
    expect(veri.projeler?.['ark-web']?.canli).toEqual({ url: 'https://ark.example', coolify: { panel: 'ark-yedek' } });

    expect((await cagir('proje.coolifyAta', { projeId: 'ark-web', panelId: null }))['result']).toEqual({ adet: 1 });
    expect((await cagir('proje.coolifyAta', { projeId: 'bos', panelId: 'ark' }))['result']).toEqual({ adet: 1 });
    metin = await yamlOku();
    expect(metin).toContain('# Proje yorumu');
    veri = OfisYamlSemasi.parse(parse(metin));
    expect(veri.projeler?.['ark-web']?.canli).toEqual({ url: 'https://ark.example' });
    expect(veri.projeler?.['bos']?.canli).toEqual({ coolify: { panel: 'ark' } });

    expect((await cagir('proje.coolifyAta', { projeId: 'bos', panelId: null }))['result']).toEqual({ adet: 1 });
    expect(OfisYamlSemasi.parse(parse(await yamlOku())).projeler?.['bos']?.canli).toBeUndefined();

    host.sunucu.kayitModu.ayarla(true);
    const gizli = await cagir('proje.pano', {});
    for (const p of ProjePanoSonucuSemasi.parse(gizli['result']).projeler) {
      expect(p).toMatchObject({ coolifyPanel: null, coolifySecenekleri: [] });
    }
  } finally {
    for (const fn of temizlik.reverse()) await fn();
    vi.unstubAllEnvs();
    await rm(kok, { recursive: true, force: true });
  }
}, 15_000);
