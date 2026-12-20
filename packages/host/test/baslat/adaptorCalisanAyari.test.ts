import { OfisYamlSemasi } from '@ofis/contracts';
import { expect, it } from 'vitest';
import { adaptorKaydiKur, claudeCalisanAyari } from '../../src/baslat/adaptorler.js';
import { calisanAyariniSabitle } from '../../src/adapters/claude/profil.js';
import { kosu, sahteQuery } from '../adapters/claude/yardimci.js';

const HESAP = { saglayici: 'claude', hesap: 'hesap-1' } as const;
const CALISAN = { ...HESAP, oda: 'oda-1', rol: 'Yazılım' };
const AYAR = OfisYamlSemasi.parse({
  surum: 4,
  ofis: { ad: 'Ofis' },
  kurumlar: { meanval: { ad: 'Meanval' }, kisisel: { ad: 'Kişisel' } },
  hesaplar: [{ id: HESAP.hesap, saglayici: HESAP.saglayici, home: 'varsayilan' }],
  odalar: [{ id: 'oda-1', ad: 'Yazılım', tur: 'ortak-proje' }],
  calisanlar: [
    { ...CALISAN, id: 'filtreli', ayarlar: 'varsayilan', kapaliMcp: ['coolify'] },
    { ...CALISAN, id: 'yalin', ayarlar: 'yalin', kapaliMcp: [] },
  ],
  projeler: { proje: { kurum: 'meanval', sorumlu: { ...HESAP, kapaliMcp: ['takvim'] } } },
});

it('çalışan ve proje sorumlusunun yalnız Claude tercihlerini döndürür', () => {
  const ayar = claudeCalisanAyari(AYAR, 'filtreli');
  expect(ayar).toEqual({ ayarlar: 'varsayilan', kapaliMcp: ['coolify'] });
  expect(ayar.kapaliMcp).not.toBe(AYAR.calisanlar?.[0]?.kapaliMcp);
  expect(claudeCalisanAyari(AYAR, 'yalin')).toEqual({ ayarlar: 'yalin' });
  expect(claudeCalisanAyari(AYAR, 'proje')).toEqual({ kapaliMcp: ['takvim'] });
});

it('bilinmeyen ve prototip kimlikleri ile eksik YAML için boş ayar döndürür', () => {
  const projeler = { ...AYAR.projeler };
  Object.setPrototypeOf(projeler, { constructor: projeler['proje'], kalitilan: projeler['proje'] });
  for (const id of ['gm', 'intake', 'constructor', '__proto__', 'kalitilan']) {
    expect(claudeCalisanAyari({ ...AYAR, projeler }, id)).toEqual({});
  }
  expect(claudeCalisanAyari(null, 'filtreli')).toEqual({});
});

it('kayıtlı Claude adaptörü etkin çalışan ayarlarını SDK çağrısına geçirir', async () => {
  const { query } = sahteQuery();
  let etkin: typeof AYAR | null = null;
  const kayit = adaptorKaydiKur({ etkin: () => etkin, runtime: null, kosularDizini: '/kosular', claudeQuery: query });
  const adaptor = kayit.al('claude');
  if (adaptor === null) throw new Error('Claude adaptörü kayıtlı değil');
  etkin = AYAR;

  for (const calisanId of ['filtreli', 'yalin']) {
    const sonuc = await adaptor.baslat(kosu({ calisanId, kalkan: false }), () => undefined).bitti;
    expect(sonuc.durum).toBe('tamam');
  }
  expect(query.mock.calls[0]?.[0].options).toMatchObject({
    settings: { enableArtifact: false },
    disallowedTools: ['mcp__coolify', 'mcp__claude-in-chrome', 'Artifact', 'RemoteTrigger', 'PushNotification', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'],
  });
  expect(query.mock.calls[1]?.[0].options).toMatchObject({
    settingSources: [], strictMcpConfig: true, settings: { enableArtifact: false },
    disallowedTools: ['mcp__claude-in-chrome', 'Artifact', 'RemoteTrigger', 'PushNotification', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'],
  });
});

it('profile sabitlenmiş kısıt canlı YAML’dan önce gelir (çalışan kaldırılsa da devam kısıtsız kalmaz)', async () => {
  const { query } = sahteQuery();
  const kayit = adaptorKaydiKur({ etkin: () => null, runtime: null, kosularDizini: '/kosular', claudeQuery: query });
  const adaptor = kayit.al('claude');
  if (adaptor === null) throw new Error('Claude adaptörü kayıtlı değil');
  const t = kosu({ calisanId: 'kaldirilan', kalkan: false });
  calisanAyariniSabitle(t, { ayarlar: 'yalin', kapaliMcp: ['coolify'] });
  expect((await adaptor.baslat(t, () => undefined).bitti).durum).toBe('tamam');
  expect(query.mock.calls[0]?.[0].options).toMatchObject({
    settingSources: [], strictMcpConfig: true, settings: { enableArtifact: false },
    disallowedTools: ['mcp__coolify', 'mcp__claude-in-chrome', 'Artifact', 'RemoteTrigger', 'PushNotification', 'CronCreate', 'CronDelete', 'CronList', 'ScheduleWakeup'],
  });
});
