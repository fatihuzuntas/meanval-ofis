// @vitest-environment jsdom
// "claude.ai'de aç": bilgi olayı koşuyu işaretler; düğme yalnız o koşu süren görevde ve kayıt modu kapalıyken görünür.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { KayitliOlay } from '@ofis/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { GorevKarti } from '../../src/renderer/sekmeler/gorev/GorevKarti.js';
import { gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { bilgiUygula, bosBilgiler } from '../../src/renderer/sekmeler/gorev/kosuBilgisi.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const o = (id: number, type: string, ek: Record<string, unknown> = {}, runId = 'r1'): KayitliOlay =>
  ({ id, ts: 1000 + id, type, gorevId: 'g1', runId, calisanId: 'c1', ...ek }) as unknown as KayitliOlay;
const suren = (): KayitliOlay[] => [o(1, 'gorev.olustu'), o(2, 'gorev.basladi'), o(3, 'adim.basladi', { adimId: 'a1', provider: 'claude' })];
const uzaktan = (runId = 'r1') => o(4, 'bilgi', { tur: 'uzaktan', metin: "claude.ai'de açıldı" }, runId);
const AD = { name: "claude.ai'de aç" };

function kart(liste: KayitliOlay[], kayitModu = false) {
  const [g] = gorevKayitlari(liste);
  const kopru = sahteKopru({});
  Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
  ofisIle(createElement(GorevKarti, { g: g! }), { kopru, ...(kayitModu ? { kayitModu } : {}) });
  return kopru;
}

describe('uzaktanRunId', () => {
  it('uzaktan bilgi olayı koşu kimliğini saklar; başka tür dokunmaz', () => {
    const b = bosBilgiler();
    expect(b.uzaktanRunId).toBeNull();
    bilgiUygula(b, o(1, 'bilgi', { tur: 'mesaj', metin: 'x' }));
    expect(b.uzaktanRunId).toBeNull();
    bilgiUygula(b, uzaktan('r7'));
    expect(b.uzaktanRunId).toBe('r7');
  });
});

describe('claude.ai düğmesi', () => {
  it('süren görevde düğme çıkar ve yalnız koşu kimliğini köprüye verir', async () => {
    const kopru = kart([...suren(), uzaktan()]);
    fireEvent.click(screen.getByRole('button', AD));
    await waitFor(() => expect(kopru.uzaktanAcilanlar).toEqual(['r1']));
  });

  it('olay yokken, başka koşunun olayıyla, bitince ve kayıt modunda düğme yok', () => {
    kart(suren());
    expect(screen.queryByRole('button', AD)).toBeNull();
    cleanup();
    kart([...suren(), uzaktan('eski')]);
    expect(screen.queryByRole('button', AD)).toBeNull();
    cleanup();
    kart([...suren(), uzaktan(), o(5, 'adim.bitti', { adimId: 'a1' }), o(6, 'gorev.bitti')]);
    expect(screen.queryByRole('button', AD)).toBeNull();
    cleanup();
    kart([...suren(), uzaktan()], true);
    expect(screen.queryByRole('button', AD)).toBeNull();
  });
});
