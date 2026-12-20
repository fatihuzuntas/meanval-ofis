// @vitest-environment jsdom
// Ortamlar görünümü: özet şeridi, sıra, rozetler, kayıt modu, boş ve yükleniyor durumları.
import { cleanup, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Ortamlar } from '../../src/renderer/sekmeler/Ortamlar.js';
import { ofisIle, sahteKopru, SahteHata } from './yardimci.js';

afterEach(cleanup);

const Z = 1_800_000_000_000;
const GOZLEM = { observedAt: Z, confidence: 'verified', stale: false } as const;
const HIJYEN = { ...GOZLEM, source: 'yerel_dosya', mcp: [], uyarilar: [] };

function uyg(ek: Record<string, unknown>) {
  return { uuid: 'uuid-x', ad: 'x', durum: 'running', saglik: 'saglikli', fqdn: [], sonDeploy: null, deployIncelendi: true, ...ek };
}
function panel(ek: Record<string, unknown>) {
  return { ...GOZLEM, source: 'coolify', kurumId: 'ark', panelId: 'ana', durum: 'incelendi', surum: null, uygulamalar: [], sorun: null, ...ek };
}
function kopruIle(coolify: unknown[]) {
  return sahteKopru({ 'ortam.yenile': () => ({ observedAt: Z, coolify, hijyen: HIJYEN }) });
}
const goster = (kopru: ReturnType<typeof sahteKopru>, kayitModu = false) =>
  ofisIle(createElement(Ortamlar, { aktif: true }), { kopru, kurum: 'tumu', kayitModu });

const KARMA = [
  panel({ kurumId: 'ark', panelId: 'ana', uygulamalar: [
    uyg({ uuid: 'u-iyi', ad: 'saglikli-uyg', fqdn: ['iyi.ornek.test'] }),
    uyg({ uuid: 'u-kotu', ad: 'sonlanan-uyg', durum: 'exited' }),
  ] }),
  panel({ kurumId: 'meanval', panelId: 'diger', uygulamalar: [uyg({ uuid: 'u-m', ad: 'meanval-uyg' })] }),
];

describe('Ortamlar görünümü', () => {
  it('özet listesi doğru sayıları verir', async () => {
    goster(kopruIle(KARMA));
    const liste = await screen.findByRole('list', { name: 'Ortam özeti' });
    const sayi = (etiket: string) => within(liste).getByText(etiket).parentElement?.querySelector('.t-sayac-sayi')?.textContent;
    expect(sayi('Sorunlu')).toBe('1');
    expect(sayi('Çalışıyor')).toBe('2');
    expect(sayi('Durdu')).toBe('0');
  });

  it('sorunlu uygulama sağlıklıdan önce, sorunlu kurum önce gelir', async () => {
    goster(kopruIle(KARMA));
    const kotu = await screen.findByText('sonlanan-uyg');
    const iyi = screen.getByText('saglikli-uyg');
    expect(kotu.compareDocumentPosition(iyi) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const basliklar = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(basliklar).toEqual(['ARK', 'Meanval']);
  });

  it('her rozet ton, ikon ve metin taşır', async () => {
    const { container } = goster(kopruIle(KARMA));
    await screen.findByText('sonlanan-uyg');
    const rozetler = container.querySelectorAll('li.t-kart .t-rozet');
    expect(rozetler.length).toBe(3);
    for (const r of rozetler) {
      expect(r.getAttribute('data-ton')).toBeTruthy();
      expect(r.querySelector('svg')).not.toBeNull();
      expect((r.textContent ?? '').length).toBeGreaterThan(0);
    }
  });

  it('kayıt modunda ad, uuid, fqdn ve vurgu rengi yok', async () => {
    const { container } = goster(kopruIle(KARMA), true);
    await screen.findAllByText('Uygulama 1');
    const html = container.innerHTML;
    for (const gizli of ['saglikli-uyg', 'u-iyi', 'iyi.ornek.test', 'sonlanan-uyg']) expect(html).not.toContain(gizli);
    const ust = container.querySelector('.t-grup-ust') as HTMLElement;
    expect(ust.style.getPropertyValue('--t-vurgu')).toBe('');
    expect(screen.queryByRole('button', { name: /Deploy:/ })).toBeNull();
  });

  it('kayıt modu kapalıyken kurum vurgu rengi atanır', async () => {
    const { container } = goster(kopruIle(KARMA));
    await screen.findByText('sonlanan-uyg');
    expect((container.querySelector('.t-grup-ust') as HTMLElement).style.getPropertyValue('--t-vurgu')).toBe('#27AE60');
  });

  it('anahtar_yok panelinde Bağlantılar’ı aç düğmesi, kayıt modunda yok', async () => {
    const p = [panel({ durum: 'incelenmedi', sorun: { neden: 'anahtar_yok', httpDurum: null, zaman: Z } })];
    goster(kopruIle(p));
    expect(await screen.findByRole('button', { name: 'Bağlantılar’ı aç' })).toBeTruthy();
    cleanup();
    goster(kopruIle(p), true);
    await screen.findByText(/Son okuma tamamlanamadı/);
    expect(screen.queryByRole('button', { name: 'Bağlantılar’ı aç' })).toBeNull();
  });

  it('boş durum ve yükleniyor iskeleti', async () => {
    const kopru = sahteKopru({ 'ortam.yenile': () => ({ observedAt: Z, coolify: [], hijyen: HIJYEN }) });
    const { container } = goster(kopru);
    expect(container.querySelectorAll('.t-iskelet').length).toBe(3);
    expect(await screen.findByText('Coolify paneli bulunamadı.')).toBeTruthy();
    expect(container.querySelector('.t-bos')).not.toBeNull();
    expect(container.querySelectorAll('.t-iskelet').length).toBe(0);
  });

  it('role=alert yalnız RPC hatasında', async () => {
    goster(kopruIle(KARMA));
    await screen.findByText('sonlanan-uyg');
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();
    goster(sahteKopru({ 'ortam.yenile': () => { throw new SahteHata('ic_hata', 'bozuk'); } }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
