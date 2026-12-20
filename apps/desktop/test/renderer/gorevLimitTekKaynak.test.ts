// @vitest-environment jsdom
// Canlı tur 5 bulgu 6: limitteki görevde kart "Limit bekliyor" derken bekleme bölümü "Kuyrukta · Zamanlayıcı henüz
// karar vermedi", görev kutusu rozeti "Çalışıyor" diyordu. Durumun tek kaynağı olaydan çıkan son adım durumudur.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GorevBeklemesi, KayitliOlay } from '@ofis/contracts';
import { Composer } from '../../src/renderer/sekmeler/Composer.js';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { calisanRozeti, gorevKayitlari } from '../../src/renderer/sekmeler/gorev/gorevDurumu.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const HESAP = 'hesap-kanarya';
const SIFIRLANMA = 1_700_000_900_000;
const adim = { gorevId: 'g1', adimId: 'a1', runId: 'r1', calisanId: 'kodcu' };

function limitAkisi(): KayitliOlay[] {
  return [
    olay('gorev.basladi', { gorevId: 'g1', calisanId: 'kodcu', durum: 'suruyor' }),
    olay('adim.basladi', { ...adim, durum: 'basliyor' }),
    olay('hesap.durum', { hesapId: HESAP, durum: 'limitli', limitBitis: SIFIRLANMA }),
    olay('adim.hata', { ...adim, durum: 'limit_bekliyor', neden: 'limitli' }),
  ];
}
const kararsiz: GorevBeklemesi = {
  runId: 'r1', tur: null, sira: null, saglayici: 'codex', hesap: HESAP, hesapGizli: false,
  limitBitis: null, engelGorevId: null, sinir: null,
};
const satir = {
  gorevId: 'g1', calisanId: 'kodcu', projeId: null, durum: 'suruyor', neden: null, ts: 1, sonRunId: 'r1',
  atifSayisi: 0, planOzeti: null, bekleme: kararsiz, sensitivity: 'is',
};

describe('Limitteki görev tek durum söyler (canlı 5 bulgu 6)', () => {
  it('zamanlayıcı kararı yokken bekleme bölümü "Kuyrukta/henüz karar vermedi" demez, limit der', async () => {
    const kopru = sahteKopru({ 'gorev.liste': () => ({ gorevler: [satir] }) });
    const { olaylar, container } = ofisIle(createElement(Gorevler), { kopru });
    act(() => { for (const o of limitAkisi()) olaylar.ekle(o); });
    expect(screen.getByText('1. Limit bekliyor')).toBeTruthy();
    await waitFor(() => expect(kopru.cagrilar.some((c) => c.method === 'gorev.liste')).toBe(true));
    await screen.findByText('Hesap limitinde');
    expect(container.textContent).not.toContain('henüz karar vermedi');
    expect(container.textContent).not.toMatch(/Kuyrukta/);
  });

  it('calisanRozeti: limitteki çalışan "Limit bekliyor", kuyruktaki "Kuyrukta", koşan "Çalışıyor", işsiz "Boşta"', () => {
    const limitte = gorevKayitlari(limitAkisi());
    expect(calisanRozeti(limitte, 'kodcu')).toEqual({ etiket: 'Limit bekliyor', renk: 'sari' });
    expect(calisanRozeti(limitte, 'yazar')).toEqual({ etiket: 'Boşta', renk: 'gri' });
    const kuyrukta = gorevKayitlari([
      olay('gorev.olustu', { gorevId: 'g2', calisanId: 'yazar', durum: 'suruyor' }),
      olay('adim.kuyrukta', { gorevId: 'g2', adimId: 'b1', runId: 'r2', calisanId: 'yazar' }),
    ]);
    expect(calisanRozeti(kuyrukta, 'yazar')).toEqual({ etiket: 'Kuyrukta', renk: 'gri' });
    const kosuyor = gorevKayitlari([...limitAkisi().slice(0, 2)]);
    expect(calisanRozeti(kosuyor, 'kodcu')).toEqual({ etiket: 'Çalışıyor', renk: 'sari' });
  });

  it('görev kutusu rozeti limitteki çalışan için "Çalışıyor" değil "Limit bekliyor" gösterir', async () => {
    const kopru = sahteKopru({
      'yetenek.liste': () => ({ satirlar: [], mcp: [], sonYoklama: 1 }),
      'proje.pano': () => ({ gizli: false, projeler: [], kurumlar: [], ipuclari: [] }),
      'calisan.liste': () => ({ calisanlar: [{ id: 'kodcu', takmaAd: 'kodcu', saglayici: 'codex', hesapId: 'cx', tur: 'rol' }], hesaplar: [] }),
    });
    const { olaylar } = ofisIle(createElement(Composer, { istek: null }), { kopru });
    const kime = await screen.findByRole('combobox', { name: /Kime/ });
    await screen.findByRole('option', { name: 'kodcu' });
    fireEvent.change(kime, { target: { value: 'calisan:kodcu' } });
    act(() => { for (const o of limitAkisi()) olaylar.ekle(o); });
    const rozet = await screen.findByRole('status');
    expect(rozet.textContent).toBe('Limit bekliyor');
  });
});
