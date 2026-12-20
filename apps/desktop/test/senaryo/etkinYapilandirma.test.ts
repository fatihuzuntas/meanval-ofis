// @vitest-environment jsdom
// Bulgu 11 (dalga 2): host etkin yapılandırma özeti değişince içeriksiz `config.degisti` yayınlar (doğrudan YAML
// düzenlemesi, başka pencereden kurum taşıma); açık sahne bu olaya abone olup girdisini yeniden çeker.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { OlaySemasi, type KayitliOlay } from '@ofis/contracts';
import { onerilenOfis } from '@ofis/yerlesim';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { OlayDeposu } from '../../src/renderer/durum/olayDeposu.js';
import { SAHNE_YENILEYEN_OLAYLAR, useSahneAnligi } from '../../src/renderer/durum/sahneGirdisi.js';

afterEach(cleanup);

describe('bulgu 11 · etkin yapılandırma değişimi olayı', () => {
  it('config.degisti sözleşmede içeriksiz geçerli bir olaydır', () => {
    expect(OlaySemasi.safeParse({ type: 'config.degisti', ts: 1 }).success).toBe(true);
  });

  it('config.degisti gelince açık sahne girdisi yeniden çekilir', async () => {
    let cagri = 0;
    const kopru = {
      cagir: async (method: string) => {
        if (method !== 'sahne.yerlesim') return { ok: false as const, hata: { kod: 'bilinmeyen_metod', mesaj: method }, modRev: 0 };
        cagri += 1;
        return { ok: true as const, result: { girdi: onerilenOfis(), kayitModu: false, calisiyor: [], observedAt: 1 }, modRev: 0 };
      },
    };
    const olaylar = new OlayDeposu();
    const istemci = new RpcIstemcisi(kopru);
    const hook = renderHook(() => useSahneAnligi(istemci, true, 0, false, olaylar));
    await waitFor(() => expect(cagri).toBe(1));
    expect(SAHNE_YENILEYEN_OLAYLAR.has('config.degisti')).toBe(true);
    act(() => olaylar.ekle({ id: 1, ts: 1, type: 'config.degisti' } as unknown as KayitliOlay));
    await waitFor(() => expect(cagri).toBeGreaterThanOrEqual(2));
    hook.unmount();
  });
});
