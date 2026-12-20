// @vitest-environment jsdom
// M13 masaüstü onay kartı: telefondan gelen `/çalıştır` istekleri Canlı akışta kart olarak görünür; İzin ver /
// Reddet host kararını çağırır; kayıt modunda komut gizli ve izin kapalı. Hata kodlarının Türkçe metinleri.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { hataMetni } from '../../src/renderer/durum/istemci.js';
import { CanliAkis } from '../../src/renderer/sekmeler/CanliAkis.js';
import { CalistirKarti } from '../../src/renderer/sekmeler/projeler/CalistirKarti.js';
import { ofisIle, olay, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const ISTEK_ID = '123e4567-e89b-42d3-a456-426614174301';
const PROC_ID = '123e4567-e89b-42d3-a456-426614174302';

function istek(ek: Record<string, unknown> = {}) {
  const simdi = Date.now();
  return {
    istekId: ISTEK_ID, projeId: 'selvi-web', profilId: 'dev', neden: 'dis_eylem', ts: simdi, sonGecerlilik: simdi + 600_000,
    guvenlikNedeni: 'pnpm build: run olmadan izinli değil',
    plan: { cwd: '.', komut: 'pnpm build && ./scripts/yayinla.sh', betikler: [{ ad: 'build', govde: 'prisma migrate deploy && next build' }], eksik: false },
    onaylanabilir: true, ...ek,
  };
}

const KART = { name: 'Telefondan çalıştırma isteği' } as const;

describe('Telefondan çalıştırma kartı', () => {
  it('kart proje, neden ve komutu gösterir; İzin ver host kararını çağırır', async () => {
    let acik = true;
    const kopru = sahteKopru({
      'calistir.uzaktanListe': () => ({ istekler: acik ? [istek()] : [] }),
      'calistir.uzaktanKarar': (p) => {
        acik = false;
        return { istekId: (p as { istekId: string }).istekId, durum: 'baslatildi', procId: PROC_ID };
      },
    });
    ofisIle(createElement(CanliAkis), { kopru });
    const kart = await screen.findByRole('listitem', KART);
    expect(within(kart).getByText(/selvi-web/)).toBeTruthy();
    expect(within(kart).getByText(/güvenli sayılan listede değil/)).toBeTruthy();
    expect(within(kart).getByLabelText('Çalışacak komut').textContent).toBe('pnpm build && ./scripts/yayinla.sh');
    expect(within(kart).queryAllByRole('textbox')).toHaveLength(0);
    // Fable F4: masaüstü onayı beyaz listenin yerine geçer; neden ve betik gövdesi kartta görünür.
    expect(within(kart).getByText(/run olmadan izinli değil/)).toBeTruthy();
    expect(within(kart).getByLabelText('Betik gövdesi: build').textContent).toBe('prisma migrate deploy && next build');
    fireEvent.click(within(kart).getByRole('button', { name: 'İzin ver' }));
    expect(await within(kart).findByText(/Başlatıldı/)).toBeTruthy();
    expect(kopru.cagrilar.find((c) => c.method === 'calistir.uzaktanKarar')?.params).toEqual({ istekId: ISTEK_ID, karar: 'onayla' });
  });

  it('Reddet kararı gönderir', async () => {
    const kopru = sahteKopru({
      'calistir.uzaktanListe': () => ({ istekler: [istek()] }),
      'calistir.uzaktanKarar': () => ({ istekId: ISTEK_ID, durum: 'reddedildi', procId: null }),
    });
    ofisIle(createElement(CanliAkis), { kopru });
    const kart = await screen.findByRole('listitem', KART);
    fireEvent.click(within(kart).getByRole('button', { name: 'Reddet' }));
    expect(await within(kart).findByText('Reddedildi.')).toBeTruthy();
    expect(kopru.cagrilar.find((c) => c.method === 'calistir.uzaktanKarar')?.params).toEqual({ istekId: ISTEK_ID, karar: 'reddet' });
  });

  it('kayıt modunda proje takma adla, komut gizli, İzin ver kapalı, Reddet açık', async () => {
    const kopru = sahteKopru({ 'calistir.uzaktanListe': () => ({ istekler: [istek({ projeId: 'Proje 1', profilId: 'gizli', guvenlikNedeni: null, plan: null })] }) });
    ofisIle(createElement(CanliAkis), { kopru, kayitModu: true });
    const kart = await screen.findByRole('listitem', KART);
    expect(within(kart).getByText(/Proje 1/)).toBeTruthy();
    expect(within(kart).queryByLabelText('Çalışacak komut')).toBeNull();
    expect(within(kart).getByText(/Kayıt modunda komut gizli/)).toBeTruthy();
    expect(kart.textContent).not.toMatch(/prisma|izinli değil|Betik/);
    expect((within(kart).getByRole('button', { name: 'İzin ver' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(kart).getByRole('button', { name: 'Reddet' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('planı olmayan istek onaylanamaz; telegram.komut olayı listeyi yeniler', async () => {
    let istekler: unknown[] = [];
    const kopru = sahteKopru({ 'calistir.uzaktanListe': () => ({ istekler }) });
    const { olaylar } = ofisIle(createElement(CanliAkis), { kopru });
    await waitFor(() => expect(kopru.cagrilar.filter((c) => c.method === 'calistir.uzaktanListe')).toHaveLength(1));
    expect(screen.queryByRole('listitem', KART)).toBeNull();
    istekler = [istek({ neden: 'yerelde_degil', plan: null, onaylanabilir: false })];
    act(() => olaylar.ekle(olay('telegram.komut', { komut: 'calistir', projeId: 'selvi-web', durum: 'masaustu_karti' })));
    const kart = await screen.findByRole('listitem', KART);
    expect(within(kart).getByText(/yerel değil/)).toBeTruthy();
    expect((within(kart).getByRole('button', { name: 'İzin ver' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('betikler kartta tam gösterilemiyorsa uyarı çıkar ve İzin ver kapalı (Fable2 bulgu 4)', async () => {
    const plan = { cwd: '.', komut: 'pnpm dev', betikler: [{ ad: 'dev', govde: 'pnpm a0 && pnpm run kotu' }], eksik: true };
    const kopru = sahteKopru({ 'calistir.uzaktanListe': () => ({ istekler: [istek({ plan, onaylanabilir: false })] }) });
    ofisIle(createElement(CanliAkis), { kopru });
    const kart = await screen.findByRole('listitem', KART);
    expect(within(kart).getByText(/tamamı kartta gösterilemiyor/)).toBeTruthy();
    expect(within(kart).getByText(/package\.json.*sadeleştir/)).toBeTruthy();
    expect(within(kart).queryByText(/Onaylanabilir plan yok/)).toBeNull();
    expect((within(kart).getByRole('button', { name: 'İzin ver' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(kart).getByRole('button', { name: 'Reddet' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('plan değiştiyse Türkçe hata metni gösterilir', async () => {
    const kopru = sahteKopru({
      'calistir.uzaktanListe': () => ({ istekler: [istek()] }),
      'calistir.uzaktanKarar': () => { throw new SahteHata('calistir_plan_degisti', 'Başlatma planı onaydan önce değişti'); },
    });
    ofisIle(createElement(CanliAkis), { kopru });
    const kart = await screen.findByRole('listitem', KART);
    fireEvent.click(within(kart).getByRole('button', { name: 'İzin ver' }));
    const uyari = await within(kart).findByRole('alert');
    expect(uyari.textContent).toMatch(/planı onaydan sonra değişti.*yürütülmedi/);
    expect(uyari.textContent).not.toContain('calistir_plan_degisti');
  });

  it('kurulum gerekiyorsa kart açık kalır ve nedeni söyler', async () => {
    const kopru = sahteKopru({
      'calistir.uzaktanListe': () => ({ istekler: [istek()] }),
      'calistir.uzaktanKarar': () => ({ istekId: ISTEK_ID, durum: 'kurulum_gerekli', procId: null }),
    });
    ofisIle(createElement(CanliAkis), { kopru });
    const kart = await screen.findByRole('listitem', KART);
    fireEvent.click(within(kart).getByRole('button', { name: 'İzin ver' }));
    expect(await within(kart).findByText(/Kurulum gerekli/)).toBeTruthy();
    expect((within(kart).getByRole('button', { name: 'İzin ver' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('hata kodlarının Türkçe metinleri', () => {
  it('calistir_plan_degisti, calistir_hedef_bilinmiyor, takma_ad_dogrulanamadi', () => {
    expect(hataMetni({ kod: 'calistir_plan_degisti', mesaj: 'x' })).toMatch(/^Başlatma planı onaydan sonra değişti.*yeniden gözden geçir\.$/);
    expect(hataMetni({ kod: 'calistir_hedef_bilinmiyor', mesaj: 'x' })).toMatch(/^Compose hedefi bilinmiyor/);
    expect(hataMetni({ kod: 'takma_ad_dogrulanamadi', mesaj: 'x' })).toMatch(/takma ad/);
    expect(hataMetni({ kod: 'baska_kod', mesaj: 'Ham mesaj' })).toBe('Ham mesaj');
  });

  it('klon çakışmasında takma_ad_dogrulanamadi nedeni Türkçe gösterilir', async () => {
    const kopru = sahteKopru({
      'repo.klonlaCalistir': () => ({ durum: 'cakisma', yerelYol: '/klonlar/ekin', yeniKlon: false, oneriAd: 'ekin-2', cakismaNedeni: 'takma_ad_dogrulanamadi' }),
    });
    ofisIle(createElement(CalistirKarti, { projeId: 'ekin', yerel: false, repo: 'org/ekin', yenile: () => undefined }), { kopru });
    fireEvent.click(screen.getByRole('button', { name: 'Klonla ve çalıştır' }));
    expect(await screen.findByText('Hedef klasör dolu')).toBeTruthy();
    expect(screen.getByText(/SSH takma ad/)).toBeTruthy();
  });
});
