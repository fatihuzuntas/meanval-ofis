// @vitest-environment jsdom
// Tur 5: `yetenek.liste` ekran isteği. Eski host `tazele`'yi tanımaz (`gecersiz_istek`) ya da vekil süresi
// dolarsa `{}` ile bir kez yeniden istenir; Composer arkada biten yoklamayı (`capability.changed`) görür.
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { METOT_ZAMAN_ASIMLARI } from '../../src/main/zamanAsimlari.js';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { KimNeYapabilir } from '../../src/renderer/sekmeler/KimNeYapabilir.js';
import { yetenekListesiIste } from '../../src/renderer/sekmeler/yetenek/yetenekListesi.js';
import { ofisIle, olay, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const bos = () => ({ satirlar: [], mcp: [], sonYoklama: null });
const listeCagrilari = (k: { cagrilar: { method: string; params: unknown }[] }) =>
  k.cagrilar.filter((c) => c.method === 'yetenek.liste').map((c) => c.params);

/** `tazele` gelirse eski host gibi reddeder. */
const eskiHost = (params: unknown) => {
  if (typeof params === 'object' && params !== null && 'tazele' in params) throw new SahteHata('gecersiz_istek', 'Parametreler geçersiz');
  return bos();
};

describe('yetenekListesiIste', () => {
  it('gecersiz_istek ve zaman_asimi → {} ile bir kez yeniden; diğer hata yinelenmez', async () => {
    const eski = sahteKopru({ 'yetenek.liste': eskiHost });
    expect(await yetenekListesiIste(new RpcIstemcisi(eski))).toMatchObject({ ok: true });
    expect(listeCagrilari(eski)).toEqual([{ tazele: true }, {}]);

    let n = 0;
    const yavas = sahteKopru({ 'yetenek.liste': () => { n += 1; if (n === 1) throw new SahteHata('zaman_asimi', 'Host yanıt vermedi'); return bos(); } });
    expect(await yetenekListesiIste(new RpcIstemcisi(yavas))).toMatchObject({ ok: true });
    expect(listeCagrilari(yavas)).toEqual([{ tazele: true }, {}]);

    const kotu = sahteKopru({ 'yetenek.liste': () => { throw new SahteHata('ic_hata', 'x'); } });
    expect(await yetenekListesiIste(new RpcIstemcisi(kotu))).toMatchObject({ ok: false, kod: 'ic_hata' });
    expect(listeCagrilari(kotu)).toHaveLength(1);
  });

  it('vekil haritasında yetenek.liste yetenek.yokla ile aynı üst sınırda', () => {
    expect(METOT_ZAMAN_ASIMLARI['yetenek.liste']).toBe(90_000);
  });
});

describe('ekranlar', () => {
  it('Kim Ne Yapabilir eski host reddinde hata göstermez, listeyi {} ile alır', async () => {
    const kopru = sahteKopru({ 'yetenek.liste': eskiHost });
    ofisIle(createElement(KimNeYapabilir, { aktif: true, onGorevVer: () => undefined }), { kopru });
    await waitFor(() => expect(listeCagrilari(kopru)).toEqual([{ tazele: true }, {}]));
    expect(screen.queryByText('Parametreler geçersiz')).toBeNull();
  });

  it('Composer capability.changed gelince yetenek listesini yeniden çeker', async () => {
    const kopru = sahteKopru({
      'yetenek.liste': bos,
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'calisan.liste': () => ({ calisanlar: [], hesaplar: [] }),
    });
    const { olaylar } = ofisIle(createElement(Composer, { istek: null }), { kopru });
    await waitFor(() => expect(listeCagrilari(kopru)).toHaveLength(1));
    act(() => olaylar.ekle(olay('capability.changed')));
    await waitFor(() => expect(listeCagrilari(kopru)).toHaveLength(2));
  });
});
