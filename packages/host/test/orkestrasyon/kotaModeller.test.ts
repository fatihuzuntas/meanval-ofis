// Faz 1.6: Claude yoklamasının model listesi `account_state.windows_json` içinde `$modeller` anahtarında saklanır
// (göç yok); `hesap.yokla` görünümü ve `calisan.liste` hesapları bunu taşır. Eski kayıtta alan yoktur.
import { rm } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CalisanListeSonucuSemasi, HesapGorunumuSemasi, OfisYamlSemasi, type HesapDurumu, type ModelSecenegi,
} from '@ofis/contracts';
import { calisanListesiOlustur } from '../../src/ipc/calisanListe.js';
import { HesapKotasi, MODEL_ANAHTARI } from '../../src/orkestrasyon/kota.js';
import { kotalariOku } from '../../src/simdi/depo.js';
import { geciciDizin, kayit, kur, SahteAdaptor, testDb, type Kurulum } from './yardimci.js';

const SAAT = Date.parse('2026-11-26T09:00:00Z');
const MODELLER: ModelSecenegi[] = [
  { deger: 'opus', ad: 'Opus', aciklama: 'En yetenekli', effortlar: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { deger: 'haiku', ad: 'Haiku', effortlar: ['low', 'medium'] },
];
const VERI = OfisYamlSemasi.parse({
  surum: 4,
  ofis: { ad: 'Ofis' },
  kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
  hesaplar: [{ id: 'claude-ana', saglayici: 'claude', home: 'varsayilan' }],
});
const hazir = (modeller?: ModelSecenegi[]): HesapDurumu => ({
  hesapId: 'claude-ana', durum: 'hazir', ...(modeller === undefined ? {} : { modeller }),
});

describe('yoklama model listesi saklama', () => {
  it('yokla → saklanır, görünüm taşır; kosu gözlemi ve modelsiz yoklama listeyi korur', () => {
    const db = testDb();
    const k = new HesapKotasi(db, () => SAAT);
    k.yoklamaYaz('claude-ana', hazir(MODELLER), true);
    const g = HesapGorunumuSemasi.parse(k.gorunum('claude-ana', 'claude', VERI));
    expect(g.modeller).toEqual(MODELLER);
    expect(g.pencereler).toEqual([]);
    k.kosuGozlemi({
      type: 'rate_limit', ts: SAAT, seq: 1, runId: 'r1', provider: 'claude', accountId: 'claude-ana',
      window: 'five_hour', status: 'allowed', utilization: 0.2,
    });
    k.yoklamaYaz('claude-ana', hazir(), true);
    expect(k.modeller('claude-ana')).toEqual(MODELLER);
    expect(k.gorunum('claude-ana', 'claude', VERI).pencereler.map((p) => p.ad)).toEqual(['five_hour']);
    // Ayrılmış anahtar Şimdi kotasında pencere sayılmaz.
    expect(kotalariOku(db, VERI, SAAT, null)[0]?.pencereler.map((p) => p.ad)).toEqual(['five_hour']);
  });

  it('eski kayıt (anahtar yok) ya da bozuk liste: alan yok, şema geçerli', () => {
    const db = testDb();
    const k = new HesapKotasi(db, () => SAAT);
    db.run(`INSERT INTO account_state(account_id, health, windows_json, limited_until, observed_at, source)
      VALUES ('claude-ana', 'hazir', '{}', NULL, ?, 'yokla')`, SAAT);
    const eski = HesapGorunumuSemasi.parse(k.gorunum('claude-ana', 'claude', VERI));
    expect('modeller' in eski).toBe(false);
    db.run('UPDATE account_state SET windows_json = ?', JSON.stringify({ [MODEL_ANAHTARI]: [{ deger: '' }] }));
    expect(k.modeller('claude-ana')).toBeNull();
    expect('modeller' in k.gorunum('claude-ana', 'claude', VERI)).toBe(false);
  });

  it('süren limitte yoklama sağlığı değiştirmez ama model listesini tazeler', () => {
    const db = testDb();
    const k = new HesapKotasi(db, () => SAAT);
    k.limitIsaretle('claude-ana', SAAT + 3_600_000);
    k.yoklamaYaz('claude-ana', hazir(MODELLER), true);
    expect(k.uygunMu('claude-ana')).toBe(false);
    expect(k.gorunum('claude-ana', 'claude', VERI).saglik).toBe('limitli');
    expect(k.modeller('claude-ana')).toEqual(MODELLER);
  });

  it('calisan.liste hesapları saklanmış listeyi taşır; kayıt modunda ve listesiz hesapta alan yok', () => {
    const db = testDb();
    const k = new HesapKotasi(db, () => SAAT);
    const veri = OfisYamlSemasi.parse({
      ...VERI,
      hesaplar: [...(VERI.hesaplar ?? []), { id: 'codex-ana', saglayici: 'codex', home: 'varsayilan' }],
    });
    expect(calisanListesiOlustur(veri, null, (id) => k.modeller(id)).hesaplar.every((h) => !('modeller' in h))).toBe(true);
    k.yoklamaYaz('claude-ana', hazir(MODELLER), true);
    const s = CalisanListeSonucuSemasi.parse(calisanListesiOlustur(veri, null, (id) => k.modeller(id)));
    expect(s.hesaplar.map((h) => h.modeller?.map((m) => m.deger) ?? null)).toEqual([['opus', 'haiku'], null]);
    const gizli = calisanListesiOlustur(veri, (tur, gercek) => `${tur}-${gercek.length}`, (id) => k.modeller(id));
    expect(JSON.stringify(gizli)).not.toContain('opus');
  });
});

describe('hesap.yokla servisi', () => {
  let dizin: string | undefined;
  let kurulum: Kurulum | undefined;
  afterEach(async () => {
    await kurulum?.servis.durdur();
    kurulum?.yazici.kapat();
    kurulum = undefined;
    if (dizin !== undefined) await rm(dizin, { recursive: true, force: true });
  });

  it('adaptör modelleri sonuçta ve sonraki görünümde yer alır', async () => {
    dizin = await geciciDizin();
    const adaptor = new SahteAdaptor('claude', () => ({}));
    adaptor.yokla = (hesapId) => Promise.resolve({ hesapId, durum: 'hazir', modeller: MODELLER });
    kurulum = await kur(dizin, kayit(adaptor));
    const [g] = (await kurulum.servis.hesapYokla({ hesapId: 'claude-ana' })).hesaplar;
    expect(g?.modeller).toEqual(MODELLER);
    expect(kurulum.servis.kota.modeller('claude-ana')).toEqual(MODELLER);
  });
});
