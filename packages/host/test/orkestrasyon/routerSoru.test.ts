// GM router Cep soru yolu (Mac-önce): soruKapisi (limit, tasarruf eşiği, hesap yok) ve soruYanitla koşu tanımı,
// metin parçaları, kullanım, limit işareti ve iptal. Sahte Claude taşıyıcısıyla.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kimlikUret, SORU_SISTEM_ISTEMI, type IstemciCercevesi } from '@ofis/mobil-protokol';
import { MacSoru } from '../../src/mobil/soru.js';
import { routerKur, varsayilanGmHesabi, type GmRouter } from '../../src/orkestrasyon/router.js';
import { geciciDizin, kayit, kur, SahteAdaptor, type Kurulum, type SahteSenaryo } from './yardimci.js';

let dizin: string;
let k: Kurulum | undefined;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

async function ortam(senaryo: () => SahteSenaryo, gmHesabi?: () => string | null): Promise<{ router: GmRouter; claude: SahteAdaptor; hesap: string }> {
  const claude = new SahteAdaptor('claude', senaryo);
  k = await kur(dizin, kayit(claude));
  await k.servis.baslat();
  const v = k.veri;
  const y = k.yazici;
  const { router } = routerKur({
    servis: k.servis, db: k.db, olayYaz: (e) => y.yaz(e), etkin: () => v, adaptorler: kayit(claude),
    yetenekListe: async () => ({ satirlar: [], mcp: [], sonYoklama: null }), calismaDizini: join(dizin, 'gm-bos'),
    ...(gmHesabi === undefined ? {} : { gmHesabi }),
  });
  return { router, claude, hesap: varsayilanGmHesabi(v) ?? '' };
}

const haftalik = (hesap: string, utilization: number) => k!.servis.kota.kosuGozlemi({
  runId: 'r', provider: 'claude', accountId: hesap, seq: 1, ts: Date.now(),
  type: 'rate_limit', status: 'allowed_warning', window: 'seven_day', utilization,
});

describe('GM soruKapisi', () => {
  it('açık; tasarruf eşiğinde ofis_dur; limitte limitli; hesap yoksa hesap_yok', async () => {
    const o = await ortam(() => ({ olaylar: [] }));
    expect(o.router.soruKapisi()).toBeNull();
    haftalik(o.hesap, 0.5);
    expect(o.router.soruKapisi()).toBeNull();
    haftalik(o.hesap, 0.8);
    expect(o.router.soruKapisi()).toBe('ofis_dur');
    k!.servis.kota.limitIsaretle(o.hesap, Date.now() + 3_600_000);
    expect(o.router.soruKapisi()).toBe('limitli');
    expect(o.claude.tanimlar).toHaveLength(0);
  });

  it('GM hesabı yoksa hesap_yok', async () => {
    const o = await ortam(() => ({ olaylar: [] }), () => null);
    expect(o.router.soruKapisi()).toBe('hesap_yok');
  });
});

describe('GM soruYanitla', () => {
  it('araçsız haiku tek tur; text olayları parçaya; kullanım döner', async () => {
    const o = await ortam(() => ({
      olaylar: [{ type: 'text', text: 'Bir' }, { type: 'text', text: 'İki' }, { type: 'usage', in: 5, out: 6 }, { type: 'done', rapor: 'İki' }],
    }));
    const parcalar: string[] = [];
    const s = await o.router.soruYanitla({ istem: 'Soru', sinyal: new AbortController().signal, parca: (m) => parcalar.push(m) });
    expect(s).toEqual({ durum: 'tamam', girdi: 5, cikti: 6 });
    expect(parcalar).toEqual(['Bir', 'İki']);
    const t = o.claude.tanimlar[0];
    expect(t).toMatchObject({
      calisanId: 'gm', hesapId: o.hesap, model: 'haiku', effort: 'low', erisim: 'aracsiz', kalkan: false,
      prompt: 'Soru', ekTalimat: SORU_SISTEM_ISTEMI, tavan: { maxTurns: 1, zamanAsimiDk: 1 },
    });
    expect(t?.runId).toMatch(/^soru-/);
  });

  it('text olayı yoksa rapor tek parça; limitli sonuçta limit işaretlenir', async () => {
    let limitli = false;
    const o = await ortam(() => (limitli ? { olaylar: [], sonuc: { durum: 'limitli' } } : { olaylar: [{ type: 'done', rapor: 'Rapor' }] }));
    const parcalar: string[] = [];
    const sinyal = new AbortController().signal;
    expect(await o.router.soruYanitla({ istem: 'S', sinyal, parca: (m) => parcalar.push(m) })).toMatchObject({ durum: 'tamam' });
    expect(parcalar).toEqual(['Rapor']);
    limitli = true;
    expect(await o.router.soruYanitla({ istem: 'S', sinyal, parca: () => undefined })).toEqual({ durum: 'limitli' });
    expect(k!.servis.kota.uygunMu(o.hesap)).toBe(false);
    expect(o.router.soruKapisi()).toBe('limitli');
  });

  it('sinyal abort olunca koşu iptal edilir', async () => {
    const o = await ortam(() => ({ olaylar: [{ type: 'started' }], asili: true }));
    const denetci = new AbortController();
    const p = o.router.soruYanitla({ istem: 'S', sinyal: denetci.signal, parca: () => undefined });
    await new Promise((coz) => setTimeout(coz, 20));
    denetci.abort();
    expect(await p).toEqual({ durum: 'hata' });
  });
});

describe('MacSoru + gerçek GmRouter', () => {
  // Regresyon: soruYanitla sınıf metodu; MacSoru onu bağlamından koparırsa `this` kaybolur ve her soru ret:hata olur.
  it('üretim kablosu (gm: () => router) ile kabul → parça → bitti', async () => {
    const o = await ortam(() => ({ olaylar: [{ type: 'text', text: 'Yanıt' }, { type: 'usage', in: 2, out: 3 }, { type: 'done', rapor: 'Yanıt' }] }));
    const giden: IstemciCercevesi[] = [];
    const s = new MacSoru({
      gm: () => o.router, kayitModu: { acik: false }, saat: () => Date.now(), log: () => undefined,
      gonder: (c) => { giden.push(c); return true; },
    });
    s.cerceve({ t: 'soru.sor', soruId: kimlikUret(), mesajlar: [{ rol: 'kullanici', metin: 'Soru' }] });
    await expect.poll(() => giden.at(-1)?.t).toBe('soru.bitti');
    expect(giden.map((c) => c.t)).toEqual(['soru.kabul', 'soru.parca', 'soru.bitti']);
    expect(giden[1]).toMatchObject({ metin: 'Yanıt' });
    expect(giden[2]).toMatchObject({ girdi: 2, cikti: 3 });
  });
});
