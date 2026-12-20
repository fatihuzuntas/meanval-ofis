// @vitest-environment jsdom
// Günlük brifing kartı Şu An'da: satırlar görünür; gizli yanıt, eski host ve kayıt modunda kart hiç çizilmez.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CoolifyPaneli, SimdiDurumSonucu } from '@ofis/contracts';
import { SuAn } from '../../src/renderer/sekmeler/SuAn.js';
import { ofisIle, olay, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

// Bekleyen yanıtların işlenmesi için olay döngüsünü bir tur ilerletir.
const bosalt = () => act(() => new Promise<void>((r) => { setTimeout(r, 0); }));

const simdi = (): SimdiDurumSonucu => ({
  observedAt: 1, eventCursor: 0, employees: [], applications: [], sessions: [], deployments: [],
  quotas: [], kurumKullanimi: [], bekleyenOnay: 0,
});

const brifing = {
  gizli: false, baslangic: 1, bitis: 2, gorevler: { biten: 3, hata: 1 },
  bekleyen: { onay: 2, plan: 1, limit: 0, telafi: 1, ipucu: 4 }, kesilenKosu: 2,
};

const uyg = (saglik: 'saglikli' | 'sagliksiz') => ({
  uuid: `u-${saglik}`, ad: null, durum: 'running' as const, saglik, fqdn: [], sonDeploy: null, deployIncelendi: true,
});
const panel = (panelId: string, o: Partial<CoolifyPaneli>): CoolifyPaneli => ({
  observedAt: 5, stale: false, confidence: 'verified', source: 'coolify', panelId, kurumId: 'k1', surum: null,
  durum: 'incelendi', uygulamalar: [uyg('sagliksiz'), uyg('saglikli')], sorun: null, ...o,
});
const ortamPaneller = [
  panel('taze', {}),
  panel('bayat', { stale: true, uygulamalar: [uyg('sagliksiz'), uyg('sagliksiz')] }),
  panel('okunmamis', { durum: 'incelenmedi', observedAt: null, uygulamalar: [] }),
];

const SECICI = { name: 'Günlük brifing' };

describe('Günlük brifing kartı', () => {
  it('satırlar ve kesilen koşu uyarısı görünür', async () => {
    const kopru = sahteKopru({ 'simdi.durum': simdi, 'ozet.brifing': () => brifing });
    ofisIle(createElement(SuAn, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', SECICI);
    const metin = kart.textContent;
    expect(metin).toContain('Dünden beri');
    expect(metin).toContain('Görev: 3 bitti · 1 hata');
    expect(metin).toContain('Bekleyen: 2 onay · 1 plan · 0 limit · 1 rutin telafisi · 4 proje önerisi');
    expect(metin).toContain('2 koşu yarıda kesildi');
  });

  it('now.updated olayında yenilenir ve kapsamı tüm kurumlar olarak yazar', async () => {
    let onay = 1;
    const kopru = sahteKopru({ 'simdi.durum': simdi, 'ozet.brifing': () => ({ ...brifing, bekleyen: { ...brifing.bekleyen, onay } }) });
    const { olaylar } = ofisIle(createElement(SuAn, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', SECICI);
    expect(kart.textContent).toContain('tüm kurumlar');
    expect(kart.textContent).toContain('Bekleyen: 1 onay');
    onay = 0;
    act(() => olaylar.ekle(olay('now.updated')));
    await waitFor(() => expect(screen.getByRole('region', SECICI).textContent).toContain('Bekleyen: 0 onay'));
  });

  it('kesilen koşu yoksa uyarı satırı yok', async () => {
    const kopru = sahteKopru({ 'simdi.durum': simdi, 'ozet.brifing': () => ({ ...brifing, kesilenKosu: 0 }) });
    ofisIle(createElement(SuAn, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', SECICI);
    expect(kart.textContent).not.toContain('yarıda kesildi');
  });

  it('gizli yanıtta kart çıkmaz', async () => {
    const kopru = sahteKopru({ 'simdi.durum': simdi, 'ozet.brifing': () => ({ ...brifing, gizli: true }) });
    ofisIle(createElement(SuAn, { aktif: true }), { kopru });
    await screen.findByRole('list', { name: 'Operasyon sayıları' });
    await bosalt();
    expect(screen.queryByRole('region', SECICI)).toBeNull();
  });

  it('eski host (bilinmeyen_metod) kart ve alert çizmez; Şu An çalışır', async () => {
    const kopru = sahteKopru({ 'simdi.durum': simdi });
    ofisIle(createElement(SuAn, { aktif: true }), { kopru });
    expect(await screen.findByRole('list', { name: 'Operasyon sayıları' })).toBeTruthy();
    await bosalt();
    expect(screen.queryByRole('region', SECICI)).toBeNull();
    expect(document.body.textContent).not.toContain('bilinmeyen_metod');
  });

  it('kayıt modunda ozet.brifing hiç çağrılmaz', async () => {
    const kopru = sahteKopru({ 'simdi.durum': simdi, 'ozet.brifing': () => brifing });
    ofisIle(createElement(SuAn, { aktif: true }), { kopru, kayitModu: true });
    await screen.findByRole('list', { name: 'Operasyon sayıları' });
    await bosalt();
    expect(screen.queryByRole('region', SECICI)).toBeNull();
    expect(kopru.cagrilar.filter((c) => c.method === 'ozet.brifing')).toHaveLength(0);
  });

  it('ortam satırı yalnız taze panelleri sayar; bayat ve okunmamış ikinci sayaçta', async () => {
    const kopru = sahteKopru({
      'simdi.durum': () => ({ ...simdi(), deployments: ortamPaneller }), 'ozet.brifing': () => brifing,
    });
    ofisIle(createElement(SuAn, { aktif: true }), { kopru });
    await waitFor(() => expect(screen.getByRole('region', SECICI).textContent).toContain('1 sağlıksız uygulama'));
    const metin = screen.getByRole('region', SECICI).textContent;
    expect(metin).toContain('Ortam (tüm kurumlar)');
    expect(metin).toContain('2 panel doğrulanamadı');
    expect(metin).toContain('Dünden beri · tüm kurumlar');
  });

  it('ilk yanıt beklenirken sıfır sağlıksız göstermez', async () => {
    const kopru = sahteKopru({ 'simdi.durum': () => new Promise(() => undefined), 'ozet.brifing': () => brifing });
    ofisIle(createElement(SuAn, { aktif: true }), { kopru });
    const kart = await screen.findByRole('region', SECICI);
    expect(kart.textContent).toContain('okunuyor');
    expect(kart.textContent).not.toContain('0 sağlıksız');
  });

  it('çalışan seçilince ortam sayısı çalışana ait gibi etiketlenmez (host panelleri çalışana göre süzmez)', async () => {
    const kopru = sahteKopru({
      'sahne.yerlesim': () => ({
        kayitModu: false, observedAt: 1, calisiyor: [],
        girdi: { kurumlar: [], odalar: [{ id: 'o1', ad: 'Oda 1' }], calisanlar: [{ id: 'ajan1', oda: 'o1' }], projeler: [] },
      }),
      // Gerçek host gibi: deployments calisanId ile süzülmez.
      'simdi.durum': () => ({ ...simdi(), deployments: ortamPaneller }),
      'ozet.brifing': () => brifing,
    });
    ofisIle(createElement(SuAn, { aktif: true }), { kopru });
    await waitFor(() => expect(screen.getByRole('region', SECICI).textContent).toContain('1 sağlıksız'));
    const secici = await screen.findByRole('option', { name: 'ajan1' });
    act(() => { fireEvent.change(secici.parentElement as HTMLSelectElement, { target: { value: 'ajan1' } }); });
    await waitFor(() => expect(screen.getByRole('region', SECICI).textContent).toContain('Ortam (tüm kurumlar · çalışana göre süzülmez): 1 sağlıksız'));
    expect(screen.getByRole('region', SECICI).textContent).not.toContain('çalışan ajan1');
  });

  it('ilk simdi.durum hatasında ortam satırı okunuyor değil okunamadı der', async () => {
    const kopru = sahteKopru({
      'simdi.durum': () => { throw new SahteHata('ic_hata', 'Okunamadı'); }, 'ozet.brifing': () => brifing,
    });
    ofisIle(createElement(SuAn, { aktif: true }), { kopru });
    await waitFor(() => expect(screen.getByRole('region', SECICI).textContent).toContain('okunamadı'));
    expect(screen.getByRole('region', SECICI).textContent).not.toContain('okunuyor');
  });

  it('yenileme hata verirse son başarılı sağlık sayımı güncel gösterilmez', async () => {
    let hatali = false;
    const kopru = sahteKopru({
      'simdi.durum': () => { if (hatali) throw new SahteHata('ic_hata', 'Okunamadı'); return { ...simdi(), deployments: ortamPaneller }; },
      'ozet.brifing': () => brifing,
    });
    const { olaylar } = ofisIle(createElement(SuAn, { aktif: true }), { kopru });
    await waitFor(() => expect(screen.getByRole('region', SECICI).textContent).toContain('1 sağlıksız'));
    hatali = true;
    act(() => olaylar.ekle(olay('now.updated')));
    await waitFor(() => expect(screen.getByRole('region', SECICI).textContent).toContain('okunamadı'));
    expect(screen.getByRole('region', SECICI).textContent).not.toContain('sağlıksız');
  });

  it('kayıt modunda kart ve brifing çağrısı yok, ortam satırı da yok', async () => {
    const kopru = sahteKopru({ 'simdi.durum': () => ({ ...simdi(), deployments: [] }), 'ozet.brifing': () => brifing });
    ofisIle(createElement(SuAn, { aktif: true }), { kopru, kayitModu: true });
    await screen.findByRole('list', { name: 'Operasyon sayıları' });
    await bosalt();
    expect(screen.queryByRole('region', SECICI)).toBeNull();
    expect(kopru.cagrilar.filter((c) => c.method === 'ozet.brifing')).toHaveLength(0);
  });
});
