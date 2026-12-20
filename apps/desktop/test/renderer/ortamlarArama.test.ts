// @vitest-environment jsdom
// Ortamlar araması: Coolify paneli/uygulaması, MCP çipi, hijyen uyarısı, "Eşleşen yok", bekleyen onay kartı.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Ortamlar } from '../../src/renderer/sekmeler/Ortamlar.js';
import { hijyenAramaSuz, panelleriAramaSuz } from '../../src/renderer/sekmeler/ortamlar/ortamDurumu.js';
import { ofisIle, sahteKopru } from './yardimci.js';

afterEach(cleanup);

const Z = 1_800_000_000_000;
const GOZLEM = { observedAt: Z, confidence: 'verified', stale: false } as const;
const uyg = (ek: Record<string, unknown>) =>
  ({ uuid: 'uuid-x', ad: 'x', durum: 'running', saglik: 'saglikli', fqdn: [], sonDeploy: null, deployIncelendi: true, ...ek });
const panel = (ek: Record<string, unknown>) =>
  ({ ...GOZLEM, source: 'coolify', kurumId: 'ark', panelId: 'ana', durum: 'incelendi', surum: null, uygulamalar: [], sorun: null, ...ek });
const HIJYEN = {
  ...GOZLEM, source: 'yerel_dosya',
  mcp: [{ saglayici: 'claude', ad: 'figma-mcp', tur: 'http' }, { saglayici: 'codex', ad: 'coolify', tur: 'stdio' }],
  uyarilar: [{ tur: 'duz_metin_sir', projeId: 'selvi-web', hesapId: null, yol: null, satir: null, oneri: 'Sırrı Keychain’e taşı.' }],
};
const PANELLER = [
  panel({ kurumId: 'ark', panelId: 'ana', uygulamalar: [
    uyg({ uuid: 'u1', ad: 'okul-portali', fqdn: ['okul.ornek.test'] }),
    uyg({ uuid: 'u2', ad: 'api-sunucu', durum: 'exited' }),
  ] }),
  panel({ kurumId: 'meanval', panelId: 'diger', uygulamalar: [uyg({ uuid: 'u3', ad: 'meanval-site' })] }),
];
const goster = (paneller: unknown[] = PANELLER, hijyen: unknown = HIJYEN, kopruEk = {}) =>
  ofisIle(createElement(Ortamlar, { aktif: true }), {
    kopru: sahteKopru({ 'ortam.yenile': () => ({ observedAt: Z, coolify: paneller, hijyen }), ...kopruEk }), kurum: 'tumu',
  });
const yaz = (d: string) => fireEvent.change(screen.getByRole('searchbox', { name: 'Ortamlarda ara' }), { target: { value: d } });

describe('Ortamlar saf süzgeç', () => {
  it('uygulama adı/alan adı/durum; panel eşleşirse tüm uygulamalar kalır', () => {
    const p = PANELLER as never;
    expect(panelleriAramaSuz(p, 'okul', [])[0]?.uygulamalar.map((u) => u.uuid)).toEqual(['u1']);
    expect(panelleriAramaSuz(p, 'sonlandi', []).flatMap((x) => x.uygulamalar.map((u) => u.uuid))).toEqual(['u2']);
    expect(panelleriAramaSuz(p, 'diger', [])[0]?.uygulamalar).toHaveLength(1);
    expect(panelleriAramaSuz(p, 'yokyok', [])).toEqual([]);
  });
  it('sabit uygulama eşleşmese de kalır', () => {
    const r = panelleriAramaSuz(PANELLER as never, 'okul', [], new Set(['u2']));
    expect(r[0]?.uygulamalar.map((u) => u.uuid)).toEqual(['u1', 'u2']);
  });
  it('hijyen: MCP adı ve uyarı proje metni', () => {
    const h = HIJYEN as never;
    expect(hijyenAramaSuz(h, 'figma').mcp).toHaveLength(1);
    expect(hijyenAramaSuz(h, 'figma').uyarilar).toHaveLength(0);
    expect(hijyenAramaSuz(h, 'selvi').uyarilar).toHaveLength(1);
  });
});

describe('Ortamlar araması (ekran)', () => {
  it('uygulama süzer, boş Coolify/MCP bölümü gizlenir', async () => {
    goster();
    await screen.findByText('okul-portali');
    yaz('okul');
    expect(screen.queryByText('api-sunucu')).toBeNull();
    expect(screen.queryByText('meanval-site')).toBeNull();
    expect(screen.getByText('okul-portali')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'MCP envanteri' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Hijyen uyarıları' })).toBeNull();
  });

  it('MCP adı yalnız envanteri bırakır; Coolify bölümü gizlenir', async () => {
    goster();
    await screen.findByText('okul-portali');
    yaz('figma');
    expect(screen.getByText(/figma-mcp/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Coolify' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Hijyen uyarıları' })).toBeNull();
  });

  it('uyarıdaki proje metni uyarıyı bulur', async () => {
    goster();
    await screen.findByText('okul-portali');
    yaz('selvi web');
    expect(screen.getByRole('region', { name: 'Hijyen uyarıları' })).toBeTruthy();
  });

  it('hiçbir şey eşleşmezse "Eşleşen yok"; temizlenince geri gelir', async () => {
    goster();
    await screen.findByText('okul-portali');
    yaz('zzzz');
    expect((await screen.findAllByText('Eşleşen yok')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Aramayı temizle' }));
    expect(screen.getByText('api-sunucu')).toBeTruthy();
  });

  it('onay bekleyen kart arama değişince gizlenmez', async () => {
    const kart = {
      kartId: '123e4567-e89b-42d3-a456-426614174201', panelId: 'ana', kurumId: 'ark', uuid: 'u2', uygulamaAd: 'api-sunucu',
      fiil: 'restart', durum: 'acik', olusturma: Z, karar: null, deploymentUuid: null, mesaj: null,
    };
    goster(PANELLER, HIJYEN, { 'coolify.yazmaHazirla': () => kart });
    await screen.findByText('api-sunucu');
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden başlat: api-sunucu' }));
    await screen.findByRole('button', { name: /Onayla: Yeniden başlat api-sunucu/ });
    yaz('okul');
    await waitFor(() => expect(screen.queryByText('meanval-site')).toBeNull());
    expect(screen.getByText('api-sunucu')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Onayla: Yeniden başlat api-sunucu/ })).toBeTruthy();
  });

  it('karar sonucu (hata mesajı) süzgeçte sökülmez; Kapat ile bırakılır', async () => {
    const kart = {
      kartId: '123e4567-e89b-42d3-a456-426614174202', panelId: 'ana', kurumId: 'ark', uuid: 'u2', uygulamaAd: 'api-sunucu',
      fiil: 'restart', durum: 'acik', olusturma: Z, karar: null, deploymentUuid: null, mesaj: null,
    };
    goster(PANELLER, HIJYEN, {
      'coolify.yazmaHazirla': () => kart,
      'coolify.yazmaKarar': () => ({ ...kart, durum: 'hata', karar: Z + 1, mesaj: 'Coolify 500 döndü' }),
    });
    await screen.findByText('api-sunucu');
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden başlat: api-sunucu' }));
    yaz('okul');
    fireEvent.click(await screen.findByRole('button', { name: /Onayla: Yeniden başlat api-sunucu/ }));
    await screen.findByText(/Coolify 500 döndü/);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByText(/Coolify 500 döndü/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sonucu kapat: api-sunucu' }));
    await waitFor(() => expect(screen.queryByText('api-sunucu')).toBeNull());
  });
});
