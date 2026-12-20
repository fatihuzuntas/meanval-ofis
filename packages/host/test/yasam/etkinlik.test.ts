import type { CoolifyPaneli, OfisYaml, ProjeTanimi } from '@ofis/contracts';
import { expect, it } from 'vitest';
import { canliKaniti, etkinlikTopla, type EtkinlikGirdisi } from '../../src/yasam/etkinlik.js';

const AN = 1_700_000_000_000;
const bos: EtkinlikGirdisi = { git: null, pushedAt: null, sonGorev: null, sonDefter: null, eylem: null, coolifyDeploy: null };
const git = (sonCommit: number | null) => ({ gitYok: false, sonCommit, degisim: null });

it('en yeni kaynak kazanır; geri çağırma yalnız commit/push sayar', () => {
  expect(etkinlikTopla({ ...bos, git: git(AN - 50), pushedAt: AN - 10, sonGorev: AN - 20 }))
    .toEqual({ sonEtkinlik: AN - 10, kaynak: 'push', sonKod: AN - 10, belirsiz: false });
  expect(etkinlikTopla({ ...bos, git: git(AN - 50), sonDefter: AN - 5, eylem: { zaman: AN - 1, tur: 'deploy' } }))
    .toEqual({ sonEtkinlik: AN - 1, kaynak: 'deploy', sonKod: AN - 50, belirsiz: false });
  expect(etkinlikTopla({ ...bos, git: git(AN - 50), coolifyDeploy: AN - 40 }).kaynak).toBe('deploy');
});

it('kod geçmişi okunamazsa belirsiz; git\'siz klasör değişimi kaynak adı taşımaz', () => {
  expect(etkinlikTopla({ ...bos, sonGorev: AN })).toEqual({ sonEtkinlik: AN, kaynak: 'gorev', sonKod: null, belirsiz: true });
  expect(etkinlikTopla(bos)).toEqual({ sonEtkinlik: null, kaynak: null, sonKod: null, belirsiz: true });
  expect(etkinlikTopla({ ...bos, git: { gitYok: true, sonCommit: null, degisim: AN } }))
    .toEqual({ sonEtkinlik: AN, kaynak: null, sonKod: null, belirsiz: false });
});

const panel = (durum: 'running' | 'exited' | 'unknown', ek: Partial<CoolifyPaneli> = {}): CoolifyPaneli => ({
  observedAt: AN, stale: false, confidence: 'verified', source: 'coolify', panelId: 'mv', kurumId: 'meanval', surum: null,
  durum: 'incelendi', uygulamalar: [{
    uuid: 'a1', ad: 'Web', durum, saglik: 'saglikli', fqdn: [], deployIncelendi: true,
    sonDeploy: { deploymentUuid: 'd1', deploymentStatus: 'finished', deploymentStartedAt: AN - 9, deploymentFinishedAt: AN - 8 },
  }], ...ek,
});
const ayar = { ortamlar: { coolify: [{ id: 'mv', kurum: 'meanval', url: 'https://c.example', sir: 'x' }] } } as unknown as OfisYaml;
const proje = (canli?: ProjeTanimi['canli']): ProjeTanimi => ({ kurum: 'meanval', ...(canli ? { canli } : {}) });

it('Coolify gözleminden canlılık ve son deploy', () => {
  const hedef = { coolify: { panel: 'mv', uuid: 'a1' } };
  expect(canliKaniti(proje(hedef), ayar, [panel('running')])).toEqual({ canli: true, belirsiz: false, deploy: AN - 8 });
  expect(canliKaniti(proje(hedef), ayar, [panel('exited')])).toMatchObject({ canli: false, belirsiz: false });
  expect(canliKaniti(proje(hedef), ayar, [panel('unknown')])).toMatchObject({ canli: null, belirsiz: true });
  expect(canliKaniti(proje(hedef), ayar, [panel('running', { stale: true })])).toMatchObject({ canli: true, belirsiz: true });
  expect(canliKaniti(proje({ coolify: { panel: 'mv', uuid: 'yok' } }), ayar, [panel('running')]))
    .toMatchObject({ canli: false, belirsiz: false });
});

it('panel gözlenmedi, panel ayarı yok ya da yalnız canlı adres: arşiv bekler', () => {
  const hedef = { coolify: { panel: 'mv', uuid: 'a1' } };
  expect(canliKaniti(proje(hedef), ayar, null)).toMatchObject({ canli: null, belirsiz: true });
  expect(canliKaniti(proje({ coolify: { panel: 'baska', uuid: 'a1' } }), ayar, [panel('running')])).toMatchObject({ belirsiz: true });
  expect(canliKaniti(proje({ url: 'https://site.example' }), ayar, null)).toMatchObject({ canli: null, belirsiz: true });
  expect(canliKaniti(proje(), ayar, null)).toEqual({ canli: null, belirsiz: false, deploy: null });
});
