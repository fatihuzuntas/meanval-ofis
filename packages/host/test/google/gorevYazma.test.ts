// Tasks yazım istemcisi: yöntem, yol, gövde, 401 yenileme, 403 ayrımı, silmede 404 (ağsız sahte FetchSarmal).
import { describe, expect, it, vi } from 'vitest';
import type { AgIstekSecenekleri, FetchSarmal } from '../../src/ag/fetchSarmal.js';
import { GoogleApi } from '../../src/google/api.js';

type Cevap = { durum: number; govde?: unknown; metin?: string };

function kur(cevaplar: Cevap[]) {
  const cagrilar: Array<{ url: string; sec: AgIstekSecenekleri }> = [];
  const cagir = vi.fn(async (url: string, sec: AgIstekSecenekleri) => {
    cagrilar.push({ url, sec });
    const c = cevaplar.shift() ?? { durum: 200, govde: {} };
    const govde = c.metin ?? (c.govde === undefined ? null : JSON.stringify(c.govde));
    return new Response(c.durum === 204 ? null : govde, { status: c.durum });
  });
  const ag = { cagir, hedefTemelUrl: () => 'https://tasks.example' } as unknown as FetchSarmal;
  const unut = vi.fn();
  let sayac = 0;
  const api = new GoogleApi(ag, { erisimJetonu: async () => `jeton-${++sayac}`, unut });
  return { api, cagrilar, unut };
}

const govdesi = (sec: AgIstekSecenekleri | undefined) => JSON.parse(String(sec?.govde)) as unknown;

describe('Google Tasks yazımı', () => {
  it('ekle: POST /lists/{id}/tasks, JSON gövde, vade gece yarısı UTC', async () => {
    const { api, cagrilar } = kur([{ durum: 200, govde: { id: 'y1', title: 'Süt', status: 'needsAction' } }]);
    const g = await api.gorevEkle('b', 'liste/1', { baslik: 'Süt', not: 'n', vadeGun: '2026-11-25' });
    expect(g.id).toBe('y1');
    expect(cagrilar[0]?.url).toBe('https://tasks.example/lists/liste%2F1/tasks');
    expect(cagrilar[0]?.sec).toMatchObject({ yontem: 'POST', basliklar: { 'content-type': 'application/json' } });
    expect(govdesi(cagrilar[0]?.sec)).toEqual({ title: 'Süt', notes: 'n', due: '2026-11-25T00:00:00.000Z' });
  });

  it('güncelle: PATCH; geri alma completed null, vade null temizler', async () => {
    const { api, cagrilar } = kur([{ durum: 200, govde: { id: 't1', status: 'needsAction' } }]);
    await api.gorevGuncelle('b', 'l', 't1', { tamamlandi: false, vadeGun: null, not: null });
    expect(cagrilar[0]?.url).toBe('https://tasks.example/lists/l/tasks/t1');
    expect(cagrilar[0]?.sec.yontem).toBe('PATCH');
    expect(govdesi(cagrilar[0]?.sec)).toEqual({ notes: null, due: null, status: 'needsAction', completed: null });
  });

  it('sil: 204 true, 404 false (ikisi de başarı); gövdesiz istek', async () => {
    const { api, cagrilar } = kur([{ durum: 204 }, { durum: 404, govde: { error: {} } }]);
    expect(await api.gorevSil('b', 'l', 't1')).toBe(true);
    expect(await api.gorevSil('b', 'l', 't1')).toBe(false);
    expect(cagrilar[0]?.sec).toMatchObject({ yontem: 'DELETE' });
    expect(cagrilar[0]?.sec.govde).toBeUndefined();
  });

  it('401 bir kez jeton yeniler ve aynı yazımı yineler; ikinci 401 yeniden_baglan', async () => {
    const ilk = kur([{ durum: 401 }, { durum: 200, govde: { id: 't1' } }]);
    await ilk.api.gorevGuncelle('b', 'l', 't1', { tamamlandi: true });
    expect(ilk.unut).toHaveBeenCalledWith('b');
    expect(ilk.cagrilar.map(c => c.sec.sirBasliklari?.['authorization'])).toEqual(['Bearer jeton-1', 'Bearer jeton-2']);
    expect(ilk.cagrilar.map(c => c.sec.govde)).toEqual([ilk.cagrilar[0]?.sec.govde, ilk.cagrilar[0]?.sec.govde]);
    const ikinci = kur([{ durum: 401 }, { durum: 401 }]);
    await expect(ikinci.api.gorevSil('b', 'l', 't1')).rejects.toMatchObject({ kod: 'yeniden_baglan' });
  });

  it('hata sınıfı: kapsam → yazma_izni; kota/hız (403, 429) → kota; API kapalı ve diğer 4xx → yanit; 5xx → ag', async () => {
    const { api } = kur([
      { durum: 403, govde: { error: { status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } } },
      { durum: 403, govde: { error: { errors: [{ reason: 'insufficientPermissions' }] } } },
      { durum: 403, govde: { error: { errors: [{ reason: 'userRateLimitExceeded' }] } } },
      { durum: 429, govde: { error: { status: 'RESOURCE_EXHAUSTED' } } },
      { durum: 403, govde: { error: { errors: [{ reason: 'accessNotConfigured' }], status: 'PERMISSION_DENIED' } } },
      { durum: 403, govde: { error: { errors: [{ reason: 'forbidden' }] } } },
      { durum: 400, govde: { error: { errors: [{ reason: 'invalid' }] } } },
      { durum: 503, govde: {} },
    ]);
    for (const kod of ['yazma_izni', 'yazma_izni', 'kota', 'kota', 'yanit', 'yanit', 'yanit', 'ag']) {
      await expect(api.gorevEkle('b', 'l', { baslik: 'x' })).rejects.toMatchObject({ kod });
    }
  });

  it('404: güncellemede gorev_yok, eklemede (liste yok) yanit', async () => {
    const { api } = kur([{ durum: 404, govde: {} }, { durum: 404, govde: {} }]);
    await expect(api.gorevGuncelle('b', 'l', 't', { baslik: 'x' })).rejects.toMatchObject({ kod: 'gorev_yok' });
    await expect(api.gorevEkle('b', 'silinen', { baslik: 'x' })).rejects.toMatchObject({ kod: 'yanit' });
  });

  it('tamamlananlar: showCompleted/showHidden/completedMin; açık kalan süzülür', async () => {
    const { api, cagrilar } = kur([{ durum: 200, govde: { items: [{ id: 'a', status: 'needsAction' }, { id: 'b', status: 'completed' }] } }]);
    const min = '2026-11-22T21:00:00.000Z';
    expect((await api.tamamlananGorevler('b', 'l', min)).map(g => g.id)).toEqual(['b']);
    const p = new URL(cagrilar[0]?.url ?? '').searchParams;
    expect([p.get('showCompleted'), p.get('showHidden'), p.get('completedMin')]).toEqual(['true', 'true', min]);
    expect(cagrilar[0]?.sec.yontem).toBe('GET');
  });

  it('varsayılan liste: GET /users/@me/lists/@default', async () => {
    const { api, cagrilar } = kur([{ durum: 200, govde: { id: 'gercek-liste' } }]);
    expect(await api.varsayilanGorevListesi('b')).toBe('gercek-liste');
    expect(cagrilar[0]?.url).toBe('https://tasks.example/users/@me/lists/@default');
  });
});
