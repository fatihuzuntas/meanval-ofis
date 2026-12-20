// Claude Coolify kanıtı: gömülü paket + panel (proje biliniyorsa projeye bağlı panel); global tanım sayılmaz. Ağsız.
import type { KayitliOlay, OfisYaml, YetenekListeSonucu, YetenekSaglayici } from '@ofis/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import type { SabitProfil } from '../../src/orkestrasyon/profil.js';
import { yetenekKapisiKur } from '../../src/orkestrasyon/yetenekKapisi.js';
import { aractanYetenek } from '../../src/yetenek/gozlem.js';
import { YetenekDeposu } from '../../src/yetenek/depo.js';
import { mcpProfilHashi, YetenekServisi, type YetenekServisSecenekleri } from '../../src/yetenek/index.js';
import { sahteEnvanter, sahteKayit, testDb } from './yardimci.js';

let db: Db;
const zaman = 1_000_000;
beforeEach(() => {
  db = testDb();
});
afterEach(() => db.kapat());

const PANELLI = {
  surum: 4,
  ortamlar: { coolify: [
    { id: 'ark', kurum: 'meanval', url: 'https://panel.ark.example', sir: 'ofis.coolify.ark' },
    { id: 'baska', kurum: 'diger', url: 'https://baska.example', sir: 'ofis.coolify.baska' },
  ] },
  projeler: {
    site: { kurum: 'meanval', canli: { coolify: { panel: 'ark' } } },
    yabanci: { kurum: 'meanval', canli: { coolify: { panel: 'baska' } } },
    bagsiz: { kurum: 'meanval' },
  },
} as unknown as OfisYaml;
const PANELSIZ = { surum: 4, projeler: { site: { kurum: 'meanval' } } } as unknown as OfisYaml;

function servis(kayitlar: ReturnType<typeof sahteKayit>[], ek: Partial<YetenekServisSecenekleri> = {}) {
  return new YetenekServisi({ db, envanter: sahteEnvanter(kayitlar).fn, saat: () => zaman, coolifyPaketi: () => true, ...ek });
}
const hucre = (r: YetenekListeSonucu, id: string, s: YetenekSaglayici = 'claude') =>
  [...r.satirlar, ...r.mcp].find((x) => x.id === id)?.hucreler.find((h) => h.saglayici === s)?.durum;

describe('Claude coolify_deploy kanıtı', () => {
  it('global tanım yokken paket + panel → hazır; görev kapısı açılır', async () => {
    const s = servis([], { etkin: () => PANELLI });
    const y = await s.yokla();
    expect(y.durumlar['coolify:claude']).toBe('hazir');
    const r = await s.liste();
    expect(hucre(r, 'coolify')).toBe('hazir');
    expect(hucre(r, 'coolify_deploy')).toBe('hazir');
    expect((await s.gorevOnKosulu('coolify_deploy')).izin).toBe(true);
    const kayit = new YetenekDeposu(db).sonKanit('coolify', 'claude', 'varsayilan').yoklama;
    expect(kayit?.result).toMatchObject({ gomulu: true, paket: true, panel: true });
  });

  it('paket yoksa panel olsa da hazır değil', async () => {
    const s = servis([], { etkin: () => PANELLI, coolifyPaketi: () => false });
    await s.yokla();
    const r = await s.liste();
    expect(hucre(r, 'coolify')).toBe('baglanti_gerekli');
    expect((await s.gorevOnKosulu('coolify_deploy')).izin).toBe(false);
  });

  it('panel yoksa paket olsa da hazır değil; etkin verilmezse de panel yok sayılır', async () => {
    for (const ek of [{ etkin: () => PANELSIZ }, {}]) {
      db.run('DELETE FROM capability_probe');
      const s = servis([], ek);
      await s.yokla();
      expect(hucre(await s.liste(), 'coolify')).toBe('baglanti_gerekli');
    }
  });

  it('global Coolify MCP tek başına hazır yapmaz (Codex/agy envanterle sürer)', async () => {
    const kayitlar = [sahteKayit('claude', 'coolify-ark'), sahteKayit('codex', 'coolify')];
    const s = servis(kayitlar, { etkin: () => PANELSIZ });
    await s.yokla();
    const r = await s.liste();
    expect(hucre(r, 'coolify')).toBe('baglanti_gerekli');
    expect(hucre(r, 'coolify', 'codex')).toBe('hazir');
  });

  it('hiç kayıt yokken "test edilmedi" kalır (probe yoksa durum yok)', async () => {
    const s = servis([], { etkin: () => PANELSIZ });
    expect(hucre(await s.liste(), 'coolify')).toBe('bilinmiyor');
  });

  it('yoklamadan sonra panel kaldırılırsa yeniden yoklamadan hazır düşer', async () => {
    let veri = PANELLI;
    const s = servis([], { etkin: () => veri });
    await s.yokla();
    veri = PANELSIZ;
    expect(hucre(await s.liste(), 'coolify')).toBe('baglanti_gerekli');
  });

  it('eksik kaydından sonra panel eklenirse kayıt bayatlar (yeniden yokla)', async () => {
    let veri = PANELSIZ;
    const s = servis([], { etkin: () => veri });
    await s.yokla();
    veri = PANELLI;
    expect(hucre(await s.liste(), 'coolify')).toBe('bilinmiyor');
    await s.yokla();
    expect(hucre(await s.liste(), 'coolify')).toBe('hazir');
  });

  it('eski envanter kaynaklı "available" kaydı gömülü kanıt sayılmaz', async () => {
    const s = servis([], { etkin: () => PANELLI });
    new YetenekDeposu(db).ekle({
      capabilityId: 'coolify', provider: 'claude', accountRef: 'varsayilan', model: null, transport: 'cli',
      providerVersion: null, profileHash: mcpProfilHashi('claude', []), status: 'available',
      evidenceLevel: 'yardim_dokuman', evidenceRef: 'mcp-envanter/claude/coolify', observedAt: zaman,
      result: { neden: 'basladi', kaynak: 'cli' },
    });
    expect(hucre(await s.liste(), 'coolify')).toBe('bilinmiyor');
    expect((await s.gorevOnKosulu('coolify_deploy')).izin).toBe(false);
  });

  it('görev kapısı projeyi biliyorsa projeye bağlı paneli arar; projesiz koşuda panel yok, kapsam yoksa genel kanıt', async () => {
    const s = servis([], { etkin: () => PANELLI });
    await s.yokla();
    expect((await s.gorevOnKosulu('coolify_deploy', 'site')).izin).toBe(true);
    expect((await s.gorevOnKosulu('coolify_deploy', 'bagsiz')).izin).toBe(false);
    expect((await s.gorevOnKosulu('coolify_deploy', 'yabanci')).izin).toBe(false); // panel başka kurumda
    expect((await s.gorevOnKosulu('coolify_deploy', 'yok')).izin).toBe(false);
    expect((await s.gorevOnKosulu('coolify_deploy', null)).izin).toBe(false); // projesiz koşuya panel sabitlenmez
    expect((await s.gorevOnKosulu('coolify_deploy')).izin).toBe(true);
    expect(hucre(await s.liste({}, { projeId: 'bagsiz' }), 'coolify')).toBe('baglanti_gerekli');
  });
});

describe('Claude Coolify koşu gözlemi', () => {
  it('yalnız gömülü coolify-ofis aracı sayılır; global ad Claude için kanıt değil', () => {
    expect(aractanYetenek('claude', 'mcp__coolify-ofis__deploy')).toBe('coolify');
    expect(aractanYetenek('claude', 'mcp__coolify-ark__deploy')).toBeNull();
    expect(aractanYetenek('claude', 'mcp__coolify__deploy')).toBeNull();
    expect(aractanYetenek('agy', 'mcp__coolify-ark__deploy')).toBe('coolify');
  });

  it('coolify-ofis gözlemi canlı kanıt yoksa hazır yapmaz', async () => {
    let veri = PANELLI;
    const s = servis([], { etkin: () => veri });
    const olay: KayitliOlay = {
      id: 1, ts: zaman, type: 'tool_use', phase: 'end', kind: 'mcp', ad: 'mcp__coolify-ofis__deploy', ozet: 'deploy', ok: true,
      provider: 'claude', accountId: 'h', runId: 'r1', seq: 1,
    };
    expect(s.gozlemci.isle(olay)).not.toBeNull();
    expect(hucre(await s.liste(), 'coolify')).toBe('hazir');
    veri = PANELSIZ;
    expect(hucre(await s.liste(), 'coolify')).toBe('baglanti_gerekli');
  });
});

describe('Claude coolify_deploy koşu kapısı', () => {
  const profil = (ek: Partial<SabitProfil> = {}): SabitProfil => ({
    surum: 1, calisanId: 'c', projeId: 'site', kurumId: 'meanval', saglayici: 'claude', hesapId: 'claude-ana',
    hesapDizini: null, model: 'sonnet', erisim: 'tam', kalkan: true, cwd: '/tmp', ekDizinler: [],
    tavan: { maxTurns: 5, zamanAsimiDk: 10 }, configOzeti: null, claude: { coolifyPanel: 'ark' },
    yetenekProfili: {
      tasiyici: { kosuIciOnay: true, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: false, osSandbox: false },
      yetenek: null,
    },
    ...ek,
  });

  it('hücre hazır olsa da anahtar eksikse, kapaliMcp coolify kapatıyorsa ya da erişim tam değilse başlamaz', async () => {
    const s = servis([], { etkin: () => PANELLI });
    await s.yokla();
    const sorulan: string[] = [];
    const anahtarlar = new Set(['ark']);
    const kapi = yetenekKapisiKur(s, db, () => zaman, async (panel) => { sorulan.push(panel); return anahtarlar.has(panel); });
    expect(await kapi('coolify_deploy', profil())).toMatchObject({ izin: true, durum: 'hazir' });
    expect(sorulan).toEqual(['ark']);
    anahtarlar.clear();
    expect(await kapi('coolify_deploy', profil())).toMatchObject({
      izin: false, durum: 'baglanti_gerekli', gerekce: expect.stringContaining('anahtarı eksik'),
    });
    anahtarlar.add('ark');
    expect(await kapi('coolify_deploy', profil({ claude: { coolifyPanel: 'ark', kapaliMcp: ['coolify-ark'] } })))
      .toMatchObject({ izin: false, durum: 'baglanti_gerekli', gerekce: expect.stringContaining('kapaliMcp') });
    expect(await kapi('coolify_deploy', profil({ erisim: 'salt-okunur' }))).toMatchObject({ izin: false, durum: 'baglanti_gerekli' });
    expect(await kapi('coolify_deploy', profil({ claude: {} }))).toMatchObject({ izin: false, durum: 'baglanti_gerekli' });
  });
});

