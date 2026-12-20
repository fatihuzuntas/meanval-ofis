// Profil değişimi (Faz 2, 2.6): model/effort değişiminde eski SabitProfil değişmez,
// yeni profil üretilir, tavan ve yetenek/Blender kapıları yeniden çalışır.
import { rm } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IpcHatasi } from '../../src/ipc/tipler.js';
import { configHash, SabitProfilSemasi, type SabitProfil } from '../../src/orkestrasyon/profil.js';
import { etkinEffort, profilDegistir, type YetenekKapilari } from '../../src/orkestrasyon/profilDegisim.js';
import { BLENDER_YETENEGI } from '../../src/orkestrasyon/yetenekKapisi.js';
import { geciciDizin, ofisYaml, SAHTE_SIR, testDb } from './yardimci.js';

let dizin: string;
beforeEach(async () => { dizin = await geciciDizin(); });
afterEach(async () => { await rm(dizin, { recursive: true, force: true }); });

function ornekProfil(ek: Partial<SabitProfil> = {}): SabitProfil {
  return SabitProfilSemasi.parse({
    surum: 1,
    calisanId: 'yazar',
    projeId: 'kukla',
    kurumId: 'meanval',
    saglayici: 'claude',
    hesapId: 'claude-ana',
    hesapDizini: null,
    model: 'sonnet',
    effort: 'medium',
    erisim: 'tam',
    kalkan: true,
    cwd: '/depo/kukla',
    ekDizinler: ['/depo/calisan/yazar'],
    ekler: ['/veri/ekler/a.png'],
    tavan: { maxTurns: 60, maxBudgetUsd: 3, zamanAsimiDk: 15 },
    claude: { ayarlar: 'varsayilan', kapaliMcp: ['eski-mcp'], coolifyPanel: 'ana-panel' },
    configOzeti: 'ozet-1',
    yetenekProfili: {
      tasiyici: {
        kosuIciOnay: true, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: false, osSandbox: false,
      },
      yetenek: null,
    },
    ...ek,
  });
}

describe('etkinEffort', () => {
  it('Codex için xhigh ve max değerlerini high düzeyine kırpar; Claude değerlerini korur', () => {
    expect(etkinEffort('codex', 'xhigh')).toBe('high');
    expect(etkinEffort('codex', 'max')).toBe('high');
    expect(etkinEffort('codex', 'medium')).toBe('medium');
    expect(etkinEffort('codex', undefined)).toBeUndefined();
    expect(etkinEffort('claude', 'xhigh')).toBe('xhigh');
    expect(etkinEffort('claude', 'max')).toBe('max');
  });
});

describe('profilDegistir', () => {
  it('model değişince yeni nesne üretir, eski nesneyi değiştirmez ve sabit alanları korur', async () => {
    const db = testDb();
    const veri = await ofisYaml(dizin);
    const eski = ornekProfil();
    const eskiKopya = structuredClone(eski);
    const kapilar: YetenekKapilari = { db, saat: () => 1_000, veri };

    const yeni = await profilDegistir(eski, { model: 'claude-opus-4-6' }, kapilar);
    expect(yeni).not.toBeNull();
    expect(eski).toEqual(eskiKopya);
    expect(yeni?.model).toBe('claude-opus-4-6');
    expect(yeni).toMatchObject({
      calisanId: eski.calisanId,
      projeId: eski.projeId,
      kurumId: eski.kurumId,
      hesapId: eski.hesapId,
      hesapDizini: eski.hesapDizini,
      saglayici: eski.saglayici,
      cwd: eski.cwd,
      ekDizinler: eski.ekDizinler,
      ekler: eski.ekler,
      erisim: eski.erisim,
      kalkan: eski.kalkan,
      claude: eski.claude,
      configOzeti: eski.configOzeti,
      effort: eski.effort,
    });
    expect(yeni?.yetenekProfili.tasiyici).toEqual(eski.yetenekProfili.tasiyici);
    expect(configHash(yeni!)).not.toBe(configHash(eski));
    expect(() => SabitProfilSemasi.parse(yeni)).not.toThrow();
  });

  it('yalnız effort değişince yeni profil üretir ve effort yoksa alanı siler', async () => {
    const db = testDb();
    const veri = await ofisYaml(dizin);
    const kapilar: YetenekKapilari = { db, saat: () => 1_000, veri };

    const eski = ornekProfil({ effort: 'medium' });
    const eskiKopya = structuredClone(eski);
    const yeni = await profilDegistir(eski, { effort: 'max' }, kapilar);
    expect(yeni).not.toBeNull();
    expect(yeni?.model).toBe(eski.model);
    expect(yeni?.effort).toBe('max');
    expect(eski).toEqual(eskiKopya);
    expect(configHash(yeni!)).not.toBe(configHash(eski));

    const effortsiz = ornekProfil();
    delete effortsiz.effort;
    const modelDegisti = await profilDegistir(effortsiz, { model: 'fable' }, kapilar);
    expect(modelDegisti).not.toBeNull();
    expect('effort' in modelDegisti!).toBe(false);
    expect(() => SabitProfilSemasi.parse(modelDegisti)).not.toThrow();
  });

  it('değişiklik yoksa null döner', async () => {
    const db = testDb();
    const veri = await ofisYaml(dizin);
    const kapilar: YetenekKapilari = { db, saat: () => 1_000, veri };
    const eski = ornekProfil({ model: 'sonnet', effort: 'high' });

    expect(await profilDegistir(eski, {}, kapilar)).toBeNull();
    expect(await profilDegistir(eski, { model: 'sonnet', effort: 'high' }, kapilar)).toBeNull();

    const codexHigh = ornekProfil({ saglayici: 'codex', hesapId: 'codex-ana', model: 'gpt-6.1-terra', effort: 'high' });
    expect(await profilDegistir(codexHigh, { effort: 'xhigh' }, kapilar)).toBeNull();
  });

  it('codex sağlayıcısında xhigh değerini high olarak yazar', async () => {
    const db = testDb();
    const veri = await ofisYaml(dizin);
    const eski = ornekProfil({ saglayici: 'codex', hesapId: 'codex-ana', model: 'gpt-6.1-terra', effort: 'medium', hostCommit: true });
    delete eski.claude;

    const yeni = await profilDegistir(eski, { effort: 'xhigh' }, { db, saat: () => 1_000, veri });
    expect(yeni).not.toBeNull();
    expect(yeni?.effort).toBe('high');
    expect(yeni?.hostCommit).toBe(true);
    expect(() => SabitProfilSemasi.parse(yeni)).not.toThrow();
  });

  it('yetenekli profilde kapı reddederse yetenek_hazir_degil atar, izin verirse yeni probeId yazar', async () => {
    const db = testDb();
    const veri = await ofisYaml(dizin);
    const eski = ornekProfil({
      yetenekProfili: {
        tasiyici: {
          kosuIciOnay: true, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: false, osSandbox: false,
        },
        yetenek: { id: 'figma_tasarim', durum: 'hazir', izin: true, probeId: 'eski-probe' },
      },
    });
    const eskiKopya = structuredClone(eski);

    const retKapisi: YetenekKapilari = {
      db,
      saat: () => 2_000,
      veri,
      yetenekOnKosulu: async () => ({
        izin: false, durum: 'baglanti_gerekli', gerekce: 'yeni modelde yoklama yok', elleDevam: 'Yokla çalıştır',
      }),
    };
    await expect(profilDegistir(eski, { model: 'opus' }, retKapisi)).rejects.toSatisfy(
      (h: unknown) => h instanceof IpcHatasi && h.kod === 'yetenek_hazir_degil' && h.message.includes('yeni modelde yoklama yok'),
    );
    expect(eski).toEqual(eskiKopya);

    const izinKapisi: YetenekKapilari = {
      db,
      saat: () => 2_000,
      veri,
      yetenekOnKosulu: async (_id, profil) => {
        expect(profil.model).toBe('opus');
        return { izin: true, durum: 'hazir', gerekce: 'tamam', elleDevam: null, probeId: 'yeni-probe-42' };
      },
    };
    const yeni = await profilDegistir(eski, { model: 'opus' }, izinKapisi);
    expect(yeni?.yetenekProfili.yetenek).toEqual({
      id: 'figma_tasarim', durum: 'hazir', izin: true, probeId: 'yeni-probe-42',
    });
    expect(eski.yetenekProfili.yetenek?.probeId).toBe('eski-probe');
    expect(() => SabitProfilSemasi.parse(yeni)).not.toThrow();
  });

  it('Blender profilli çalışanda blenderKapisi kapalıysa reddeder, açıksa blender_3d yazar', async () => {
    const db = testDb();
    const veri = await ofisYaml(dizin, {
      calisanlar: [
        { id: 'uretici', oda: 'beyin', rol: '3B Üretici', saglayici: 'codex', model: 'gpt-6.1-terra', hesap: 'codex-ana', kalkan: 'acik', mcpProfili: 'blender' },
      ],
    });
    const eski = ornekProfil({
      calisanId: 'uretici',
      saglayici: 'codex',
      hesapId: 'codex-ana',
      model: 'gpt-6.1-terra',
      yetenekProfili: {
        tasiyici: {
          kosuIciOnay: true, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: false, osSandbox: false,
        },
        yetenek: { id: BLENDER_YETENEGI, durum: 'hazir', izin: true, probeId: 'eski-blender' },
      },
    });
    delete eski.claude;

    const yetenekOnKosulu = vi.fn();
    await expect(profilDegistir(eski, { effort: 'high' }, {
      db,
      saat: () => 3_000,
      veri,
      yetenekOnKosulu,
      blenderKapisi: () => ({ izin: false, durum: 'bilinmiyor', gerekce: 'Blender kapalı', elleDevam: null }),
    })).rejects.toSatisfy(
      (h: unknown) => h instanceof IpcHatasi && h.kod === 'yetenek_hazir_degil' && h.message.includes('Blender kapalı'),
    );
    expect(yetenekOnKosulu).not.toHaveBeenCalled();

    const yeni = await profilDegistir(eski, { effort: 'high' }, {
      db,
      saat: () => 3_000,
      veri,
      yetenekOnKosulu,
      blenderKapisi: () => ({ izin: true, durum: 'hazir', gerekce: 'hazır', elleDevam: null, probeId: 'yeni-blender' }),
    });
    expect(yetenekOnKosulu).not.toHaveBeenCalled();
    expect(yeni?.yetenekProfili.yetenek).toEqual({
      id: BLENDER_YETENEGI, durum: 'hazir', izin: true, probeId: 'yeni-blender',
    });
    expect(() => SabitProfilSemasi.parse(yeni)).not.toThrow();
  });

  it('eski profil Blender\'a bağlıysa canlı YAML\'da Blender profili kalksa da kapı çalışır', async () => {
    const db = testDb();
    const veri = await ofisYaml(dizin);
    const eski = ornekProfil({
      calisanId: 'uretici', saglayici: 'codex', hesapId: 'codex-ana', model: 'gpt-6.1-terra',
      yetenekProfili: {
        tasiyici: { kosuIciOnay: true, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: false, osSandbox: false },
        yetenek: { id: BLENDER_YETENEGI, durum: 'hazir', izin: true, probeId: 'eski-blender' },
      },
    });
    delete eski.claude;
    const blenderKapisi = vi.fn(() => ({ izin: false as const, durum: 'bilinmiyor' as const, gerekce: 'Blender kapalı', elleDevam: null }));
    await expect(profilDegistir(eski, { model: 'gpt-6.2-sol' }, { db, saat: () => 1, veri, blenderKapisi }))
      .rejects.toMatchObject({ kod: 'yetenek_hazir_degil' });
    expect(blenderKapisi).toHaveBeenCalledTimes(1);
  });

  it('sır desenli model adını ve sağlayıcının kabul etmediği model adını profil üretmeden reddeder', async () => {
    const db = testDb();
    const veri = await ofisYaml(dizin);
    const kapilar: YetenekKapilari = { db, saat: () => 1, veri };
    await expect(profilDegistir(ornekProfil(), { model: SAHTE_SIR }, kapilar)).rejects.toMatchObject({ kod: 'gecersiz_istek' });
    const codex = ornekProfil({ saglayici: 'codex', model: 'gpt-6.1-terra' });
    await expect(profilDegistir(codex, { model: 'custom[1m]' }, kapilar)).rejects.toMatchObject({ kod: 'model_yok' });
    expect(await profilDegistir(ornekProfil(), { model: 'opus[1m]' }, kapilar)).toMatchObject({ model: 'opus[1m]' });
  });

  it('tavanı yeni modele göre yeniden çözer ve zaman aşımını korur', async () => {
    const db = testDb();
    const veri = await ofisYaml(dizin, {
      kota: {
        gorevTavani: {
          sonnet: { maxTurns: 60, maxBudgetUsd: 3 },
          opus: { maxTurns: 25, maxBudgetUsd: 8 },
        },
      },
    });
    const eski = ornekProfil({
      model: 'claude-sonnet-5-5',
      tavan: { maxTurns: 60, maxBudgetUsd: 3, zamanAsimiDk: 22 },
    });

    const opus = await profilDegistir(eski, { model: 'claude-opus-4-6' }, { db, saat: () => 1_000, veri });
    expect(opus?.tavan).toEqual({ maxTurns: 25, maxBudgetUsd: 8, zamanAsimiDk: 22 });

    const bilinmeyen = await profilDegistir(eski, { model: 'fable' }, { db, saat: () => 1_000, veri });
    expect(bilinmeyen?.tavan).toEqual({ maxTurns: 40, zamanAsimiDk: 22 });
    expect(() => SabitProfilSemasi.parse(opus)).not.toThrow();
    expect(() => SabitProfilSemasi.parse(bilinmeyen)).not.toThrow();
  });
});
