// @vitest-environment jsdom
// Erişilemeyen Coolify panelinin nedeni ve taranmamış hijyen raporu dürüst metinle görünür.
import { cleanup, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Ortamlar } from '../../src/renderer/sekmeler/Ortamlar.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const ZAMAN = 1_800_000_000_000;
const GOZLEM = { observedAt: ZAMAN, confidence: 'verified', stale: false } as const;

function panel(ek: Record<string, unknown>) {
  return { ...GOZLEM, source: 'coolify', kurumId: 'ark', durum: 'incelenmedi', surum: null, uygulamalar: [], ...ek };
}

describe('Ortamlar erişim sorunu', () => {
  it('Coolify okumasının neden tamamlanamadığını gösterir', async () => {
    const kopru = sahteKopru({
      'ortam.yenile': () => ({
        observedAt: ZAMAN,
        coolify: [
          panel({ panelId: 'ana', durum: 'incelendi', stale: true, sorun: { neden: 'sunucu_hatasi', httpDurum: 502, zaman: ZAMAN } }),
          panel({ panelId: 'yavas', sorun: { neden: 'zaman_asimi', httpDurum: null, zaman: ZAMAN } }),
          panel({ panelId: 'anahtarsiz', sorun: { neden: 'anahtar_yok', httpDurum: null, zaman: ZAMAN } }),
          panel({ panelId: 'kapali', sorun: { neden: 'erisilemedi', httpDurum: null, zaman: ZAMAN } }),
          panel({ panelId: 'sorunsuz', sorun: null }),
        ],
        hijyen: { ...GOZLEM, source: 'yerel_dosya', mcp: [], uyarilar: [] },
      }),
    });
    ofisIle(createElement(Ortamlar, { aktif: true }), { kopru, kurum: 'ark' });
    expect(await screen.findByText(/Panel sunucu hatası döndürdü \(HTTP 502\)/)).toBeTruthy();
    expect(screen.getByText(/Panel zamanında yanıt vermedi/)).toBeTruthy();
    expect(screen.getByText(/Okuma anahtarı Keychain’de bulunamadı/)).toBeTruthy();
    expect(screen.getByText(/Panele erişilemedi/)).toBeTruthy();
    expect(screen.getAllByText(/Son okuma tamamlanamadı/)).toHaveLength(4);
  });

  it('hiç taranmamış hijyen raporunu "kayıt yok" diye göstermez', async () => {
    const kopru = sahteKopru({
      'ortam.yenile': () => ({
        observedAt: ZAMAN, coolify: [],
        hijyen: { source: 'yerel_dosya', observedAt: null, confidence: 'unknown', stale: true, mcp: [], uyarilar: [] },
      }),
    });
    ofisIle(createElement(Ortamlar, { aktif: true }), { kopru, kurum: 'ark' });
    expect(await screen.findAllByText('Henüz taranmadı.')).toHaveLength(2);
    expect(screen.queryByText('Uyarı kaydı yok.')).toBeNull();
    expect(screen.queryByText('MCP kaydı yok.')).toBeNull();
  });
});
