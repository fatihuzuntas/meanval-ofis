// Ortam özeti: eski (stale) panel gözlemi sayaçlarda sessizce kaybolmaz.
import type { CoolifyPaneli } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { ortamOzeti } from '../../src/renderer/sekmeler/ortamlar/ortamDurumu.js';

const panel = (ek: Record<string, unknown>) => ({
  panelId: 'p', kurumId: 'k', durum: 'tamam', sorun: null, stale: false, uygulamalar: [], ...ek,
}) as unknown as CoolifyPaneli;
const uyg = { uuid: 'u', ad: 'a', durum: 'running', saglik: 'saglikli', sonDeploy: null };

describe('ortamOzeti eskiPanel', () => {
  it('stale ve sorunsuz panel eskiPanel sayılır', () => {
    expect(ortamOzeti([panel({ stale: true, uygulamalar: [uyg] })]).eskiPanel).toBe(1);
  });
  it('taze panel ve sorunlu panel sayılmaz', () => {
    expect(ortamOzeti([panel({ uygulamalar: [uyg] })]).eskiPanel).toBe(0);
    expect(ortamOzeti([panel({ stale: true, sorun: { neden: 'yetki', httpDurum: 401 }, uygulamalar: [uyg] })]).eskiPanel).toBe(0);
  });
});
