import type { CoolifyPaneli, OfisYaml, ProjeTanimi } from '@ofis/contracts';
import { expect, it } from 'vitest';
import { canliKur } from '../../src/yasam/canli.js';

const AN = 1_700_000_000_000;
const panel = (uygulamalar: [string, string | null][], kurumId = 'ark'): CoolifyPaneli => ({
  observedAt: AN, stale: false, confidence: 'verified', source: 'coolify', panelId: 'ark', kurumId, surum: null,
  durum: 'incelendi', uygulamalar: uygulamalar.map(([uuid, ad]) => ({
    uuid, ad, durum: 'running', saglik: 'saglikli', fqdn: [], sonDeploy: null, deployIncelendi: false,
  })),
});
const ayar = (url = 'https://coolify.example') =>
  ({ ortamlar: { coolify: [{ id: 'ark', kurum: 'ark', url, sir: 'ofis.coolify.ark' }] } }) as unknown as OfisYaml;
const proje = (canli: ProjeTanimi['canli']): ProjeTanimi => ({ kurum: 'ark', ...(canli ? { canli } : {}) });

it('canli tanımı yoksa satır yok; sağlayıcı yoksa Coolify "gözlenmedi"', () => {
  expect(canliKur(proje(undefined), ayar(), [], false)).toBeNull();
  expect(canliKur(proje({ coolify: { panel: 'ark', uuid: 'a1' } }), ayar(), null, false)).toMatchObject({
    baglantilar: [{ tur: 'coolify', url: null, engel: 'gozlenmedi' }], coolify: { esleme: 'gozlenmedi', observedAt: null },
  });
});

it('uuid aynı adlı uygulamalarda bile hedefi seçer; ad tek değilse belirsiz, başka kurumun paneli yok sayılır', () => {
  const ikiz = panel([['a1', 'Ikiz'], ['a2', 'Ikiz']]);
  expect(canliKur(proje({ coolify: { panel: 'ark', uuid: 'a2' } }), ayar(), [ikiz], false)?.coolify)
    .toMatchObject({ esleme: 'eslesti', uygulamaAd: 'Ikiz' });
  expect(canliKur(proje({ coolify: { panel: 'ark', uygulama: 'Ikiz' } }), ayar(), [ikiz], false)?.baglantilar)
    .toEqual([{ tur: 'coolify', url: null, engel: 'belirsiz' }]);
  expect(canliKur(proje({ coolify: { panel: 'ark', uygulama: 'Yok' } }), ayar(), [ikiz], false)?.coolify?.esleme)
    .toBe('bulunamadi');
  expect(canliKur(proje({ coolify: { panel: 'ark', uuid: 'a1' } }), ayar(), [panel([['a1', 'X']], 'baska')], false)?.coolify)
    .toMatchObject({ esleme: 'panel_yok' });
});

it('https olmayan panel ve kimlik bilgili adres açılabilir sayılmaz', () => {
  const s = canliKur(proje({ url: 'https://k:s@ark.example/', coolify: { panel: 'ark', uuid: 'a1' } }),
    ayar('http://localhost:8000'), [panel([['a1', 'Web']])], false);
  expect(s?.baglantilar).toEqual([
    { tur: 'canli', url: null, engel: 'https_degil' },
    { tur: 'coolify', url: null, engel: 'https_degil' },
  ]);
  expect(s?.coolify?.esleme).toBe('eslesti');
});
