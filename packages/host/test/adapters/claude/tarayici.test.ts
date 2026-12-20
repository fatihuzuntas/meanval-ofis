import { OfisYamlSemasi, TARAYICI_ARAC_ONEKI, TARAYICI_SUNUCUSU } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { ClaudeAdaptor } from '../../../src/adapters/claude/claudeAdaptor.js';
import {
  calisanAyariniSabitle, claudeCalisanAyari, claudeKosuSecenekleri, claudeOrtami, sabitCalisanAyari,
  type ClaudeCalisanAyari,
} from '../../../src/adapters/claude/profil.js';
import { claudeTarayiciAyari, tarayiciKesisimi, tarayiciSinirla } from '../../../src/adapters/claude/tarayici.js';
import { SabitProfilSemasi, configHash, tanimKur } from '../../../src/orkestrasyon/profil.js';
import { claudeProfilAyari } from '../../../src/orkestrasyon/profilDegisim.js';
import { kosu, sahteQuery } from './yardimci.js';

const CIHAZ_1 = '11111111-1234-5678-9abc-def012345678';
const CIHAZ_2 = '22222222-1234-5678-9abc-def012345678';

const ORNEK_YAML = OfisYamlSemasi.parse({
  surum: 4,
  ofis: { ad: 'Ofis' },
  kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
  hesaplar: [
    { id: 'h-esli', saglayici: 'claude', home: 'varsayilan', chromeCihazi: CIHAZ_1 },
    { id: 'h-esli-2', saglayici: 'claude', home: '/hesap-2', chromeCihazi: CIHAZ_2 },
    { id: 'h-sade', saglayici: 'claude', home: '/hesap-3' },
    { id: 'h-codex', saglayici: 'codex', home: '/codex' },
  ],
  odalar: [{ id: 'oda-1', ad: 'Yazılım', tur: 'ortak-proje' }],
  calisanlar: [
    { id: 'varsayilan', oda: 'oda-1', rol: 'Yazılım', saglayici: 'claude', hesap: 'h-esli' },
    { id: 'onayli', oda: 'oda-1', rol: 'Yazılım', saglayici: 'claude', hesap: 'h-esli', tarayici: 'onayli' },
    { id: 'kapali', oda: 'oda-1', rol: 'Yazılım', saglayici: 'claude', hesap: 'h-esli', tarayici: 'kapali' },
    { id: 'eslesiz', oda: 'oda-1', rol: 'Yazılım', saglayici: 'claude', hesap: 'h-sade' },
    { id: 'codex-c', oda: 'oda-1', rol: 'Yazılım', saglayici: 'codex', hesap: 'h-codex' },
  ],
  projeler: {
    site: { kurum: 'meanval', sorumlu: { saglayici: 'claude', hesap: 'h-esli-2' } },
    siteKapali: { kurum: 'meanval', sorumlu: { saglayici: 'claude', hesap: 'h-esli-2', tarayici: 'kapali' } },
  },
});

const ESKI_PROFIL = {
  surum: 1 as const, calisanId: 'varsayilan', projeId: null, kurumId: null, saglayici: 'claude' as const,
  hesapId: 'h-esli', model: 'sonnet', erisim: 'tam' as const, kalkan: true, cwd: '/x', ekDizinler: [],
  tavan: { maxTurns: 5, zamanAsimiDk: 10 }, configOzeti: null,
  yetenekProfili: {
    tasiyici: { kosuIciOnay: true, aracOlaylari: true, resume: true, usage: true, kotaYuzdesi: false, osSandbox: false },
    yetenek: null,
  },
};

describe('claudeTarayiciAyari ve profil birleştirme', () => {
  it('eşleme, kip, sağlayıcı, sorumlu yolu ve prototip korumasını uygular', () => {
    expect(claudeTarayiciAyari(ORNEK_YAML, 'eslesiz')).toBeUndefined();
    expect(claudeTarayiciAyari(ORNEK_YAML, 'kapali')).toBeUndefined();
    expect(claudeTarayiciAyari(ORNEK_YAML, 'codex-c')).toBeUndefined();
    expect(claudeTarayiciAyari(ORNEK_YAML, 'varsayilan')).toEqual({ tarayici: 'serbest', chromeCihazi: CIHAZ_1 });
    expect(claudeTarayiciAyari(ORNEK_YAML, 'onayli')).toEqual({ tarayici: 'onayli', chromeCihazi: CIHAZ_1 });
    expect(claudeTarayiciAyari(ORNEK_YAML, 'site')).toEqual({ tarayici: 'serbest', chromeCihazi: CIHAZ_2 });
    expect(claudeTarayiciAyari(ORNEK_YAML, 'siteKapali')).toBeUndefined();
    expect(claudeTarayiciAyari(null, 'varsayilan')).toBeUndefined();

    const projeler = { ...ORNEK_YAML.projeler };
    Object.setPrototypeOf(projeler, { constructor: projeler['site'], kalitilan: projeler['site'] });
    for (const id of ['yok', 'constructor', '__proto__', 'kalitilan']) {
      expect(claudeTarayiciAyari({ ...ORNEK_YAML, projeler }, id)).toBeUndefined();
    }
  });

  it('claudeProfilAyari yalnız eşlenmiş tarayıcıyı profile ekler; claudeCalisanAyari tarayıcı açmaz', () => {
    expect(claudeCalisanAyari(ORNEK_YAML, 'varsayilan')).toEqual({});
    expect(claudeProfilAyari(ORNEK_YAML, 'varsayilan', null)).toEqual({ tarayici: 'serbest', chromeCihazi: CIHAZ_1 });
    expect(claudeProfilAyari(ORNEK_YAML, 'eslesiz', null)).toEqual({});
    expect(claudeProfilAyari(ORNEK_YAML, 'kapali', null)).toEqual({});
  });
});

describe('ClaudeAdaptor Chrome açma ve yasaklama kuralları', () => {
  it('sabit ayarlı, kalkanlı, tam erişimli koşuda --chrome verir ve switch_browser engeller', async () => {
    const { query } = sahteQuery();
    const adaptor = new ClaudeAdaptor({ query });
    const t = kosu({ calisanId: 'varsayilan', erisim: 'tam', kalkan: true });
    calisanAyariniSabitle(t, { tarayici: 'serbest', chromeCihazi: CIHAZ_1, kapaliMcp: ['takvim'] });

    expect((await adaptor.baslat(t, () => undefined).bitti).durum).toBe('tamam');
    const options = query.mock.calls[0]?.[0].options;
    expect(options?.extraArgs).toEqual({ chrome: null });
    expect(options?.disallowedTools).toContain(`${TARAYICI_ARAC_ONEKI}switch_browser`);
    expect(options?.disallowedTools).toContain('mcp__takvim');
    expect(options?.disallowedTools).not.toContain(`mcp__${TARAYICI_SUNUCUSU}`);
    expect(options?.env).not.toHaveProperty('CLAUDE_CODE_ENABLE_CFC');
  });

  it('kalkan kapalı, salt-okunur ya da sabit ayarsız koşularda Chrome açılmaz ve sunucu engellenir', async () => {
    const durumlar = [
      { ad: 'kalkansiz', tanim: kosu({ kalkan: false }), sabitle: true },
      { ad: 'salt-okunur', tanim: kosu({ erisim: 'salt-okunur', kalkan: true }), sabitle: true },
      { ad: 'canli-yaml-yedegi', tanim: kosu({ calisanId: 'varsayilan', erisim: 'tam', kalkan: true }), sabitle: false },
    ];
    for (const d of durumlar) {
      const { query } = sahteQuery();
      const adaptor = new ClaudeAdaptor({ query, calisanAyari: id => claudeCalisanAyari(ORNEK_YAML, id) });
      if (d.sabitle) calisanAyariniSabitle(d.tanim, { tarayici: 'serbest', chromeCihazi: CIHAZ_1 });
      expect((await adaptor.baslat(d.tanim, () => undefined).bitti).durum, d.ad).toBe('tamam');
      const options = query.mock.calls[0]?.[0].options;
      expect(options?.extraArgs, d.ad).toBeUndefined();
      expect(options?.disallowedTools, d.ad).toContain(`mcp__${TARAYICI_SUNUCUSU}`);
      expect(options?.env, d.ad).not.toHaveProperty('CLAUDE_CODE_ENABLE_CFC');
    }
  });

  it('hooks ya da canUseTool eksikse ve araçsız profilde Chrome açılmaz', () => {
    const abortController = new AbortController();
    const tasiyici = {
      env: claudeOrtami(),
      abortController,
      spawnClaudeCodeProcess: () => { throw new Error('çağrılmamalı'); },
    };
    const kancasiz = claudeKosuSecenekleri(
      kosu({ erisim: 'tam', kalkan: true }),
      { tarayici: 'onayli', chromeCihazi: CIHAZ_1 },
      tasiyici,
      { canUseTool: async () => ({ behavior: 'deny', message: 'ret' }) },
      [],
    );
    expect(kancasiz.extraArgs).toBeUndefined();
    expect(kancasiz.disallowedTools).toContain(`mcp__${TARAYICI_SUNUCUSU}`);

    const aracsiz = claudeKosuSecenekleri(
      kosu({ erisim: 'aracsiz', kalkan: true }),
      { tarayici: 'serbest', chromeCihazi: CIHAZ_1 },
      tasiyici,
      {},
      [],
    );
    expect(aracsiz.extraArgs).toBeUndefined();
    expect(aracsiz.disallowedTools).toBeUndefined();
  });
});

describe('SabitProfil geriye uyumluluğu', () => {
  it('eski profil.json alanları olmadan geçer ve configHash değişmez; yeni alanlar tanimKur ile sabitlenir', () => {
    const eski = SabitProfilSemasi.parse(ESKI_PROFIL);
    expect(configHash(eski)).toBe(configHash({ ...eski, claude: undefined }));

    const eskiClaude = SabitProfilSemasi.parse({ ...ESKI_PROFIL, claude: { ayarlar: 'varsayilan' } });
    expect(configHash(eskiClaude)).toBe(
      configHash({ ...eskiClaude, claude: { ayarlar: 'varsayilan', tarayici: undefined, chromeCihazi: undefined } }),
    );

    const yeni = SabitProfilSemasi.parse({
      ...ESKI_PROFIL, claude: { tarayici: 'onayli', chromeCihazi: CIHAZ_1 },
    });
    expect(sabitCalisanAyari(tanimKur(yeni, 'r1', 'p', ''))).toEqual({ tarayici: 'onayli', chromeCihazi: CIHAZ_1 });
    expect(SabitProfilSemasi.safeParse({
      ...ESKI_PROFIL, claude: { tarayici: 'kapali', chromeCihazi: CIHAZ_1 },
    }).success).toBe(false);
    expect(SabitProfilSemasi.safeParse({
      ...ESKI_PROFIL, claude: { tarayici: 'serbest', chromeCihazi: 'kisa' },
    }).success).toBe(false);
  });
});

describe('tarayıcı sıkılaştırma (sabit profil ∩ güncel YAML)', () => {
  const sabit = { ayarlar: 'yalin' as const, tarayici: 'serbest' as const, chromeCihazi: CIHAZ_1 };
  it('güncel onaylıysa onaylı; kapalı, cihaz yok ya da farklıysa tarayıcı alanları düşer', () => {
    expect(tarayiciKesisimi(sabit, { tarayici: 'onayli', chromeCihazi: CIHAZ_1 })).toEqual({ tarayici: 'onayli', chromeCihazi: CIHAZ_1 });
    expect(tarayiciKesisimi({ ...sabit, tarayici: 'onayli' }, { tarayici: 'serbest', chromeCihazi: CIHAZ_1 }))
      .toEqual({ tarayici: 'onayli', chromeCihazi: CIHAZ_1 });
    expect(tarayiciKesisimi(sabit, undefined)).toBeUndefined();
    expect(tarayiciKesisimi(sabit, { tarayici: 'serbest', chromeCihazi: 'baska-cihaz-1234' })).toBeUndefined();
    expect(tarayiciSinirla(sabit, undefined)).toEqual({ ayarlar: 'yalin' });
    const yalin: ClaudeCalisanAyari = { ayarlar: 'yalin' };
    expect(tarayiciSinirla(yalin, undefined)).toBe(yalin);
  });
});
