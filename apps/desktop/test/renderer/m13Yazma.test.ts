// @vitest-environment jsdom
// M13-2 renderer: Coolify yazma düğmeleri yalnız host kartını açar (POST yok); kart onayıyla host yürütür;
// kayıt modunda gizli. Compose port eşlemesi salt okuma tablo.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Ortamlar } from '../../src/renderer/sekmeler/Ortamlar.js';
import { Projeler } from '../../src/renderer/sekmeler/Projeler.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'ofis');
});

const ZAMAN = 1_800_000_000_000;
const KART_ID = '123e4567-e89b-42d3-a456-426614174201';
const GOZLEM = { observedAt: ZAMAN, confidence: 'verified', stale: false } as const;
const ORTAM = {
  observedAt: ZAMAN,
  coolify: [{
    ...GOZLEM, source: 'coolify', panelId: 'ana', kurumId: 'ark', durum: 'incelendi', surum: '4',
    uygulamalar: [{ uuid: 'app-1', ad: 'Takvim', durum: 'running', saglik: 'saglikli', fqdn: [], deployIncelendi: true, sonDeploy: null }],
  }],
  hijyen: { ...GOZLEM, source: 'yerel_dosya', mcp: [], uyarilar: [] },
};
function kart(ek: Record<string, unknown> = {}) {
  return {
    kartId: KART_ID, panelId: 'ana', kurumId: 'ark', uuid: 'app-1', uygulamaAd: 'Takvim', fiil: 'deploy', durum: 'acik',
    olusturma: ZAMAN, karar: null, deploymentUuid: null, mesaj: null, ...ek,
  };
}

describe('M13 Coolify yazma düğmeleri', () => {
  it('Deploy yalnız kart açar; onay olmadan karar çağrısı yok; onay host kararını çağırır', async () => {
    const kopru = sahteKopru({
      'ortam.yenile': () => ORTAM,
      'coolify.yazmaHazirla': () => kart(),
      'coolify.yazmaKarar': (p) => kart({ durum: (p as { onay: boolean }).onay ? 'yurutuldu' : 'reddedildi', karar: ZAMAN, deploymentUuid: 'dep-1' }),
    });
    ofisIle(createElement(Ortamlar, { aktif: true }), { kopru, kurum: 'ark' });
    fireEvent.click(await screen.findByRole('button', { name: 'Deploy: Takvim' }));
    expect(await screen.findByText(/Onay bekliyor/)).toBeTruthy();
    expect(kopru.cagrilar.filter(c => c.method === 'coolify.yazmaHazirla').map(c => c.params))
      .toEqual([{ panelId: 'ana', uuid: 'app-1', fiil: 'deploy' }]);
    expect(kopru.cagrilar.some(c => c.method === 'coolify.yazmaKarar')).toBe(false);
    expect((screen.getByRole('button', { name: 'Deploy: Takvim' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Onayla/ }));
    expect(await screen.findByText(/Yürütüldü/)).toBeTruthy();
    expect(kopru.cagrilar.filter(c => c.method === 'coolify.yazmaKarar').map(c => c.params)).toEqual([{ kartId: KART_ID, onay: true }]);
  });

  it('Yeniden başlat kartı reddedilebilir', async () => {
    const fiil = 'restart';
    const kopru = sahteKopru({
      'ortam.yenile': () => ORTAM,
      'coolify.yazmaHazirla': () => kart({ fiil }),
      'coolify.yazmaKarar': () => kart({ fiil, durum: 'reddedildi', karar: ZAMAN }),
    });
    ofisIle(createElement(Ortamlar, { aktif: true }), { kopru, kurum: 'ark' });
    fireEvent.click(await screen.findByRole('button', { name: 'Yeniden başlat: Takvim' }));
    fireEvent.click(await screen.findByRole('button', { name: /Reddet/ }));
    expect(await screen.findByText(/Reddedildi/)).toBeTruthy();
    expect(kopru.cagrilar.find(c => c.method === 'coolify.yazmaKarar')?.params).toEqual({ kartId: KART_ID, onay: false });
  });

  it('kayıt modunda düğmeler hiç çizilmez', async () => {
    const kopru = sahteKopru({ 'ortam.yenile': () => ORTAM });
    ofisIle(createElement(Ortamlar, { aktif: true }), { kopru, kayitModu: true });
    await screen.findByText(/ana · İncelendi/);
    expect(screen.queryByRole('button', { name: /Deploy|Yeniden başlat/ })).toBeNull();
  });
});

describe('M13 compose port eşlemesi', () => {
  const PROC = {
    procId: 'bcf47c1a-1e70-4b6a-9943-88136619d032', projeId: 'lig', profilId: 'dev', durum: 'hazir',
    atananPort: 4100, port: 4101, dinlenenPortlar: [4101], baslangic: 100, bitis: null, cikisKodu: null,
  };
  const PANO = {
    gizli: false, kurumlar: [{ id: 'diger', ad: 'İNCİ', renk: '#123456' }], ipuclari: [],
    projeler: [{ id: 'lig', ad: 'YİLDİZ', kurumId: 'diger', durum: 'arsiv', yerel: true, repo: null, hassas: true, geciciBitis: null, gitYok: true, sonCommit: null }],
  };
  const ENVANTER = {
    ogeler: [], toplamSayi: 0, sonSenkron: null, eksikSenkron: false, eksikSenkronEtiketi: null,
    kapsamFarki: { hamToplam: 0, tekilToplam: 0, nonForkToplam: 0, forkToplam: 0, ortusmeSayisi: 0, fark: 0, aciklama: '' },
  };

  it('süreç için servis → port tablosunu salt okuma gösterir', async () => {
    const kopru = sahteKopru({
      'proje.pano': () => PANO,
      'envanter.liste': () => ENVANTER,
      'calistir.profiller': () => ({
        projeId: 'lig', paketYoneticisi: 'pnpm', uyarilar: [], algilanmaZamani: 100, surecler: [PROC],
        profiller: [{ id: 'dev', ad: 'Geliştirme', komut: 'docker compose up', kaynak: 'elle', tur: 'betik' }],
      }),
      'calistir.composePortlari': () => ({
        procId: PROC.procId, durum: 'okundu', observedAt: ZAMAN,
        eslemeler: [
          { servis: 'web', hedefPort: 3000, yayinPort: 8080, protokol: 'tcp', dosyaylaAyni: false },
          { servis: 'db', hedefPort: 5432, yayinPort: null, protokol: 'tcp', dosyaylaAyni: null },
        ],
      }),
    });
    ofisIle(createElement(Projeler, { aktif: true }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Profiller ve loglar' }));
    const dugme = await screen.findByRole('button', { name: 'Compose portları' });
    expect(kopru.cagrilar.some(c => c.method === 'calistir.composePortlari')).toBe(false);
    fireEvent.click(dugme);
    const tablo = await screen.findByRole('table', { name: 'Compose port eşlemesi' });
    expect(within(tablo).getByText('web')).toBeTruthy();
    expect(within(tablo).getByText('8080/tcp')).toBeTruthy();
    expect(within(tablo).getByText('Dosyadan farklı')).toBeTruthy();
    expect(within(tablo).getByText('Yayınlanmıyor')).toBeTruthy();
    await waitFor(() => expect(kopru.cagrilar.find(c => c.method === 'calistir.composePortlari')?.params).toEqual({ procId: PROC.procId }));
  });

  it('compose değilse bunu söyler', async () => {
    const kopru = sahteKopru({
      'proje.pano': () => PANO,
      'envanter.liste': () => ENVANTER,
      'calistir.profiller': () => ({ projeId: 'lig', paketYoneticisi: 'pnpm', uyarilar: [], algilanmaZamani: 100, surecler: [PROC], profiller: [] }),
      'calistir.composePortlari': () => ({ procId: PROC.procId, durum: 'compose_degil', eslemeler: [], observedAt: ZAMAN }),
    });
    ofisIle(createElement(Projeler, { aktif: true }), { kopru });
    fireEvent.click(await screen.findByRole('button', { name: 'Profiller ve loglar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Compose portları' }));
    expect(await screen.findByText('Bu süreç bir compose projesi değil.')).toBeTruthy();
  });
});
