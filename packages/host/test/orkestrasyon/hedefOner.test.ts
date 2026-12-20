// GmRouter.hedefOner gerçek kapıları (bosluk-18): GM kapalı nedenleri (limitli, ofis_dur, günlük tavan, sağlayıcı
// yok) modeli çağırmaz; tur limitli → hesap işaretlenir ve kapalı; tur hatası → hata; rapor kayıtlı hedefle
// doğrulanır (listede olmayan ya da arşiv proje hata).
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OfisYaml } from '@ofis/contracts';
import { routerKur, type GmRouter } from '../../src/orkestrasyon/router.js';
import { geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, type Kurulum, type SahteSenaryo } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

/** GM `claude-yedek` hesabında; `site` aktif, `eski` arşiv. */
async function veri(): Promise<OfisYaml> {
  const taban = await ofisYaml(dizin);
  return ofisYaml(dizin, {
    calisanlar: [
      { id: 'gm', oda: 'beyin', rol: 'Genel müdür', tur: 'yonetim', saglayici: 'claude', model: 'haiku', hesap: 'claude-yedek', kalkan: 'kapali' },
      ...taban.calisanlar ?? [],
    ],
    projeler: {
      ...taban.projeler,
      site: { kurum: 'meanval', yol: dizin, durum: 'aktif', ad: 'Site' },
      eski: { kurum: 'meanval', yol: dizin, durum: 'arsiv' },
    },
  });
}

interface Ortam { router: GmRouter; claude: SahteAdaptor; kurulum: Kurulum }

async function ortam(senaryo: () => SahteSenaryo, claudeVar = true): Promise<Ortam> {
  const claude = new SahteAdaptor('claude', senaryo);
  const v = await veri();
  const kurulum = await kur(dizin, kayit(claude), {}, v);
  k = kurulum;
  await kurulum.servis.baslat();
  const y = kurulum.yazici;
  const { router } = routerKur({
    servis: kurulum.servis, db: kurulum.db, olayYaz: (e) => y.yaz(e), etkin: () => v,
    adaptorler: claudeVar ? kayit(claude) : kayit(), calismaDizini: join(dizin, 'gm-bos'),
    yetenekListe: async () => ({ satirlar: [], mcp: [], sonYoklama: null }),
  });
  return { router, claude, kurulum };
}

const rapor = (metin: string) => (): SahteSenaryo => ({ olaylar: [{ type: 'done', rapor: metin }] });

describe('GmRouter.hedefOner: kapalı nedenler modeli çağırmaz', () => {
  it('GM hesabı limitli', async () => {
    const o = await ortam(rapor('{"hedef":"proje","proje":"site"}'));
    o.kurulum.servis.kota.limitIsaretle('claude-yedek', Date.now() + 3_600_000);
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'kapali', neden: 'limitli' });
    expect(o.claude.tanimlar).toHaveLength(0);
    expect(o.router.cagriSayisi).toBe(0);
  });

  it('haftalık kullanım ofisDur eşiğinin üstünde', async () => {
    const o = await ortam(rapor('{"hedef":"proje","proje":"site"}'));
    o.kurulum.servis.kota.kosuGozlemi({
      runId: 'r', provider: 'claude', accountId: 'claude-yedek', seq: 1, ts: Date.now(),
      type: 'rate_limit', status: 'allowed_warning', window: 'seven_day', utilization: 0.95,
    });
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'kapali', neden: 'ofis_dur' });
    expect(o.claude.tanimlar).toHaveLength(0);
  });

  it('günlük Claude tavanı aşıldı', async () => {
    const o = await ortam(rapor('{"hedef":"proje","proje":"site"}'));
    const db = o.kurulum.db;
    db.run(`INSERT INTO task(id, created_at, source, prompt, target, status) VALUES ('t', 1, 'kullanici', 'p', 'yazar', 'bitti')`);
    db.run(`INSERT INTO step(id, task_id, idx, employee_id, instruction, status) VALUES ('s', 't', 0, 'yazar', 'p', 'bitti')`);
    db.run(`INSERT INTO run(id, step_id, attempt, provider, account_id, cwd, config_hash, status, started_at, cost_usd)
      VALUES ('r', 's', 1, 'claude', 'claude-ana', '/', 'h', 'bitti', ?, 25)`, Date.now());
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'kapali', neden: 'gunluk_tavan' });
    expect(o.claude.tanimlar).toHaveLength(0);
  });

  it('Claude sağlayıcısı kayıtlı değil', async () => {
    const o = await ortam(rapor('{"hedef":"proje","proje":"site"}'), false);
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'kapali', neden: 'saglayici_yok' });
    expect(o.claude.tanimlar).toHaveLength(0);
  });
});

describe('GmRouter.hedefOner: tur sonucu', () => {
  it('tur limitli: GM hesabı işaretlenir, kapalı döner; sonraki çağrı modeli çağırmaz', async () => {
    const o = await ortam(() => ({ olaylar: [], sonuc: { durum: 'limitli' } }));
    const isaretle = vi.spyOn(o.kurulum.servis.kota, 'limitIsaretle');
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'kapali', neden: 'limitli' });
    expect(isaretle).toHaveBeenCalledWith('claude-yedek', null);
    expect(o.claude.tanimlar).toHaveLength(1);
    expect(o.claude.tanimlar[0]).toMatchObject({ hesapId: 'claude-yedek', erisim: 'aracsiz', tavan: { maxTurns: 1 } });
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'kapali', neden: 'limitli' });
    expect(o.claude.tanimlar).toHaveLength(1);
  });

  it('tur hatası ya da taşıyıcı istisnası hata döner; hesap işaretlenmez', async () => {
    const o = await ortam(() => ({ olaylar: [], sonuc: { durum: 'hata' } }));
    const isaretle = vi.spyOn(o.kurulum.servis.kota, 'limitIsaretle');
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'hata' });
    o.claude.senaryo = () => { throw new Error('taşıyıcı düştü'); };
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'hata' });
    expect(isaretle).not.toHaveBeenCalled();
  });

  it('rapor kayıtlı hedefle doğrulanır: bilinmeyen ve arşiv proje hata, geçerli proje ve kişisel konu tamam', async () => {
    const o = await ortam(rapor('{"hedef":"proje","proje":"bilinmeyen"}'));
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'hata' });
    o.claude.senaryo = rapor('{"hedef":"proje","proje":"eski"}');
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'hata' });
    o.claude.senaryo = rapor('düz metin, JSON yok');
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'hata' });
    o.claude.senaryo = rapor('{"hedef":"proje","proje":"site","gerekce":"site işi"}');
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'tamam', hedef: { tur: 'proje', projeId: 'site' }, gerekce: 'site işi' });
    o.claude.senaryo = rapor('{"hedef":"kisisel","konu":"İş Başvurusu"}');
    expect(await o.router.hedefOner('s')).toEqual({ durum: 'tamam', hedef: { tur: 'kisisel', konu: 'is-basvurusu' } });
    expect(o.router.cagriSayisi).toBe(5);
  });
});
