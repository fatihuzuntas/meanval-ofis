// @vitest-environment jsdom
// Öneri 6: kuyrukta bekleyen görev kartı host zamanlayıcısının bekleme kararını gösterir (neden, sıra, hesap,
// limit bitişi, engel görev). Kart yalnız `gorev.liste` okur; kayıt modunda hesap kimliği DOM'a girmez.
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GorevBeklemesi, KayitliOlay } from '@ofis/contracts';
import { zamanMetni } from '../../src/renderer/ortak/bicim.js';
import { Gorevler } from '../../src/renderer/sekmeler/Gorevler.js';
import { beklemeGorunumu } from '../../src/renderer/sekmeler/gorev/beklemeGosterim.js';
import { ofisIle, olay, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const HESAP = 'claude-kanarya-gercek';
const LIMIT = 1_700_000_900_000;
const adim = { gorevId: 'g1', adimId: 'a1', runId: 'r1', calisanId: 'yazar' };

function bekleme(ek: Partial<GorevBeklemesi> = {}): GorevBeklemesi {
  return {
    runId: 'r1', tur: 'depoYaziliyor', sira: 2, saglayici: 'claude', hesap: HESAP, hesapGizli: false,
    limitBitis: null, engelGorevId: 'gYazan1234567', sinir: null, ...ek,
  };
}
const satir = (b: GorevBeklemesi | null) => ({
  gorevId: 'g1', calisanId: 'yazar', projeId: null, durum: 'suruyor', neden: b?.tur ?? null, ts: 1, sonRunId: null,
  atifSayisi: 0, planOzeti: null, bekleme: b, sensitivity: 'is',
});
const kuyruktaAkis = (): KayitliOlay[] => [
  olay('gorev.olustu', { gorevId: 'g1', calisanId: 'yazar', durum: 'suruyor' }),
  olay('adim.kuyrukta', { ...adim, durum: 'kuyrukta', sira: 2 }),
];

describe('Görev kartı: bekleme nedeni (öneri 6)', () => {
  it('aynı depoya yazan görevi, sırayı ve atanmış hesabı gösterir; yalnız gorev.liste okunur', async () => {
    const kopru = sahteKopru({ 'gorev.liste': () => ({ gorevler: [satir(bekleme())] }) });
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru });
    act(() => { for (const o of kuyruktaAkis()) olaylar.ekle(o); });
    await screen.findByText('Aynı depoya başka ajan yazıyor');
    const bolum = screen.getByRole('region', { name: 'Bekleme nedeni' });
    expect(bolum.textContent).toContain('Sıra2');
    expect(bolum.textContent).toContain(`Claude · ${HESAP}`);
    expect(bolum.textContent).toContain('gYazan12');
    expect(kopru.cagrilar.map((c) => c.method)).toEqual(expect.arrayContaining(['gorev.liste']));
    expect(new Set(kopru.cagrilar.map((c) => c.method))).toEqual(new Set(['gorev.liste']));
    expect(kopru.cagrilar.at(-1)?.params).toEqual({ gorevId: 'g1' });
  });

  it('karar değiştiren olay gelince kart tazelenir (kapasite dolu → hesap limiti + bitiş)', async () => {
    let b = bekleme({ tur: 'saglayiciDolu', sinir: 1, engelGorevId: null });
    const kopru = sahteKopru({ 'gorev.liste': () => ({ gorevler: [satir(b)] }) });
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru });
    act(() => { for (const o of kuyruktaAkis()) olaylar.ekle(o); });
    await screen.findByText('Sağlayıcı kapasitesi dolu');
    expect(screen.getByText(/en çok 1 koşu/)).toBeTruthy();
    b = bekleme({ tur: 'limitli', engelGorevId: null, limitBitis: LIMIT });
    act(() => { olaylar.ekle(olay('hesap.durum', { hesapId: 'x', durum: 'limitli', limitBitis: LIMIT })); });
    await screen.findByText('Hesap limitinde');
    expect(screen.getByText('Hesap değiştirilmez; limit bitince aynı hesapla sürer.')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Bekleme nedeni' }).textContent).toContain(zamanMetni(LIMIT));
  });

  it('kayıt modunda hesap opak; açık kimlik yarışta gelse bile DOM\'a girmez', async () => {
    const kopru = sahteKopru({ 'gorev.liste': () => ({ gorevler: [satir(bekleme({ hesap: 'hesap-1', hesapGizli: true }))] }) });
    const { olaylar, container } = ofisIle(createElement(Gorevler), { kopru, kayitModu: true });
    act(() => { for (const o of kuyruktaAkis()) olaylar.ekle(o); });
    await screen.findByText('Aynı depoya başka ajan yazıyor');
    expect(container.textContent).toContain('hesap-1 (opak)');
    expect(container.innerHTML).not.toContain(HESAP);
    const yaris = beklemeGorunumu(bekleme(), true);
    expect(JSON.stringify(yaris)).not.toContain(HESAP);
  });

  it('kuyruktaki görevin üst rozeti adımla aynı durumu söyler: "Kuyrukta", "Sürüyor" değil (canlı 6)', async () => {
    const kopru = sahteKopru({ 'gorev.liste': () => ({ gorevler: [satir(bekleme())] }) });
    const { olaylar, container } = ofisIle(createElement(Gorevler), { kopru });
    act(() => { for (const o of kuyruktaAkis()) olaylar.ekle(o); });
    await screen.findByText('Aynı depoya başka ajan yazıyor');
    const ust = container.querySelector('.gorev-karti h3 .rozet');
    expect(ust?.textContent).toBe('Kuyrukta');
    expect(container.querySelector('.gorev-karti h3')?.textContent).not.toContain('Sürüyor');
    act(() => { olaylar.ekle(olay('adim.basladi', { ...adim, durum: 'basliyor' })); });
    await waitFor(() => expect(container.querySelector('.gorev-karti h3 .rozet')?.textContent).toBe('Sürüyor'));
    act(() => { olaylar.ekle(olay('adim.hata', { ...adim, durum: 'limit_bekliyor', neden: 'limitli' })); });
    await waitFor(() => expect(container.querySelector('.gorev-karti h3 .rozet')?.textContent).toBe('Limit bekliyor'));
  });

  it('çalışan görevde bekleme için gorev.liste çağrılmaz; host karar vermediyse bölüm görünmez', async () => {
    const kopru = sahteKopru({ 'gorev.liste': () => ({ gorevler: [satir(null)] }) });
    const { olaylar, container } = ofisIle(createElement(Gorevler), { kopru });
    act(() => { for (const o of kuyruktaAkis()) olaylar.ekle(o); });
    // Biri bekleme, biri akışın güncel hassasiyeti (anahtarı durum + son koşu: adım başlaması değiştirmez).
    await waitFor(() => expect(kopru.cagrilar.length).toBe(2));
    expect(container.querySelector('.bekleme-bilgisi')).toBeNull();
    act(() => { olaylar.ekle(olay('adim.basladi', { ...adim, durum: 'basliyor' })); });
    await new Promise((r) => setTimeout(r, 20));
    expect(kopru.cagrilar).toHaveLength(2);
  });

  it('limit adımında sıfırlanma adım çubuğunda yazıyorsa bölüm tekrar etmez; ofisDur açıklaması', async () => {
    const kopru = sahteKopru({
      'gorev.liste': () => ({ gorevler: [satir(bekleme({ tur: 'limitli', sira: null, engelGorevId: null, limitBitis: LIMIT }))] }),
    });
    const { olaylar } = ofisIle(createElement(Gorevler), { kopru });
    act(() => {
      olaylar.ekle(olay('gorev.basladi', { gorevId: 'g1', calisanId: 'yazar', durum: 'suruyor' }));
      olaylar.ekle(olay('adim.basladi', { ...adim, durum: 'basliyor' }));
      olaylar.ekle(olay('started', { runId: 'r1', provider: 'claude', accountId: HESAP, seq: 0 }));
      olaylar.ekle(olay('hesap.durum', { hesapId: HESAP, durum: 'limitli', limitBitis: LIMIT }));
      olaylar.ekle(olay('adim.hata', { ...adim, durum: 'limit_bekliyor', neden: 'limitli' }));
    });
    await screen.findByText('Hesap limitinde');
    expect(screen.getByText(`Sıfırlanma: ${zamanMetni(LIMIT)}`)).toBeTruthy();
    const bolum = screen.getByRole('region', { name: 'Bekleme nedeni' });
    expect(bolum.textContent).not.toContain(zamanMetni(LIMIT));
    expect(bolum.textContent).not.toContain('Sıra');
    expect(beklemeGorunumu(bekleme({ tur: 'ofisDur' }), false)).toMatchObject({
      baslik: 'ofisDur eşiği: otomatik devam durdu', aciklama: 'Tıklamasız devam yok; istersen elle sürdürebilirsin.',
    });
  });
});
