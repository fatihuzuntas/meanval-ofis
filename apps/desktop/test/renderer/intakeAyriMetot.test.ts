// @vitest-environment jsdom
// Astra 6: yeni host yarım taslakları `intake.taslaklar`, sıradaki soruları `intake.sorular` ile verir (önizleme
// ve bekleyen listesi eski istemcinin katı şemasına uyar). Metodu bilmeyen ara sürüm host'unda eski alanlar okunur.
import { cleanup, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcIstemcisi } from '../../src/renderer/durum/istemci.js';
import { BekleyenKayitlar } from '../../src/renderer/sekmeler/BekleyenKayitlar.js';
import { onizleSorulariyla } from '../../src/renderer/sekmeler/intakeYetenek.js';
import { doluTaslak, ofisIle, onizlemeYaniti } from './yardimci.js';
import { sahteKopru } from './isKabulKopru.js';

afterEach(cleanup);

const FIYAT = { alan: 'fiyat', soru: 'Fiyat ve para birimi nedir?' };
const taslak = (etiket: string) => ({ oturumId: 't-1', guncellendi: 1, eksikSayisi: 2, asama: 'taslak', etiket });
const BEKLEYEN = { oturumlar: [] };

function ciz(isleyiciler: Parameters<typeof sahteKopru>[0]) {
  const kopru = sahteKopru(isleyiciler);
  ofisIle(createElement(BekleyenKayitlar, { mesgul: false, kayitModu: false, onDevam: () => undefined }), { kopru });
  return kopru;
}

describe('yarım taslak listesi', () => {
  it('yeni host: liste intake.taslaklar ile gelir', async () => {
    ciz({ 'intake.durum': () => BEKLEYEN, 'intake.taslaklar': () => ({ taslaklar: [taslak('Kurumsal site')] }) });
    expect((await screen.findByRole('list', { name: 'Yarım taslaklar' })).textContent).toContain('Kurumsal site');
  });

  it('ara sürüm host (metot yok): bekleyen listesindeki taslaklar okunur', async () => {
    ciz({ 'intake.durum': () => ({ ...BEKLEYEN, taslaklar: [taslak('Eski host işi')] }) });
    expect((await screen.findByRole('list', { name: 'Yarım taslaklar' })).textContent).toContain('Eski host işi');
  });
});

describe('onizleSorulariyla', () => {
  const ONIZLEME = { ...onizlemeYaniti(doluTaslak()), oturumId: 'o-1' };

  it('yeni host: sorular ayrı metottan önizlemeye eklenir', async () => {
    const kopru = sahteKopru({ 'intake.onizle': () => ONIZLEME, 'intake.sorular': () => ({ sorular: [FIYAT] }) });
    const s = await onizleSorulariyla(new RpcIstemcisi(kopru), 'o-1');
    expect(s?.ok === true && s.veri.sorular).toEqual([FIYAT]);
  });

  it('metodu bilmeyen host: önizlemenin kendi alanı (varsa) kalır; önizleme hatası aynen döner', async () => {
    const ara = sahteKopru({ 'intake.onizle': () => ({ ...ONIZLEME, sorular: [FIYAT] }) });
    const s = await onizleSorulariyla(new RpcIstemcisi(ara), 'o-1');
    expect(s?.ok === true && s.veri.sorular).toEqual([FIYAT]);
    const hata = await onizleSorulariyla(new RpcIstemcisi(sahteKopru({})), 'o-1');
    expect(hata).toMatchObject({ ok: false, kod: 'bilinmeyen_metod' });
  });
});
