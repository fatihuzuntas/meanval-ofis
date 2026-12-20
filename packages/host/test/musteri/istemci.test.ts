import { describe, expect, it } from 'vitest';
import { KESIT_GOVDE_AZAMI_BAYT, KesitIstemcisi } from '../../src/musteri/istemci.js';
import { anahtarlar, DEFTER_TOKEN, fixtureOku, OKUMA_TOKEN, sahteShowcase, SHOWCASE_URL } from './ortak.js';

const kur = (defter: string | null = DEFTER_TOKEN, url: string | null = SHOWCASE_URL) => {
  const sahte = sahteShowcase(url);
  return { sahte, istemci: new KesitIstemcisi({ ag: sahte.ag, anahtarlar: anahtarlar(defter), saat: () => 5 }) };
};

describe('KesitIstemcisi', () => {
  it('okuma değil defter anahtarını kullanır; GET /api/office/v1/ledger', async () => {
    const { sahte, istemci } = kur();
    const sonuc = await istemci.kesitGetir();
    expect(sonuc).toMatchObject({ ok: true, hedef: SHOWCASE_URL });
    expect(sahte.istekler).toEqual([{ url: `${SHOWCASE_URL}/api/office/v1/ledger`, auth: `Bearer ${DEFTER_TOKEN}` }]);
    expect(JSON.stringify(sahte.istekler)).not.toContain(OKUMA_TOKEN);
  });

  it('anahtar ya da hedef yokken sıfır ağ çağrısı', async () => {
    for (const { sahte, istemci } of [kur(null), kur(DEFTER_TOKEN, null)]) {
      expect(await istemci.erisimHazirMi()).toBe(false);
      expect(await istemci.kesitGetir()).toEqual({ ok: false, erisimYok: true, hata: { zamanMs: 5, kod: 'erisim_yok' } });
      expect(sahte.istekler).toEqual([]);
    }
    expect(await kur().istemci.erisimHazirMi()).toBe(true);
  });

  it.each([
    [401, 'yetkisiz', true], [403, 'kapsam_reddedildi', true], [503, 'servis_kullanilamiyor', false], [500, 'http_hatasi', false],
  ] as const)('HTTP %i → %s', async (durum, kod, erisimYok) => {
    const { sahte, istemci } = kur();
    sahte.yanit({ durum, govde: { code: 'x', request_id: '77777777-7777-4777-8777-777777777777' } });
    expect(await istemci.kesitGetir()).toEqual({ ok: false, erisimYok, hata: { zamanMs: 5, kod, httpDurum: durum } });
  });

  it('429 Retry-After saniyesini taşır', async () => {
    const { sahte, istemci } = kur();
    sahte.yanit({ durum: 429, govde: { code: 'rate_limited' }, basliklar: { 'retry-after': '42' } });
    expect(await istemci.kesitGetir()).toEqual({
      ok: false, erisimYok: false, hata: { zamanMs: 5, kod: 'hiz_siniri', httpDurum: 429, retryAfterSn: 42 },
    });
  });

  it('aşırı büyük gövde, bozuk JSON ve şema dışı yanıt `gecersiz_yanit`', async () => {
    const { sahte, istemci } = kur();
    sahte.yanit({ ham: `{"x":"${'a'.repeat(KESIT_GOVDE_AZAMI_BAYT)}"}` });
    expect(await istemci.kesitGetir()).toMatchObject({ ok: false, hata: { kod: 'gecersiz_yanit' } });
    sahte.yanit({ ham: '{bozuk' });
    expect(await istemci.kesitGetir()).toMatchObject({ ok: false, hata: { kod: 'gecersiz_yanit' } });
    sahte.yanit({ govde: { ...fixtureOku(), counts: { customers: 0, services: 0, payments: 0, proposals: 0 } } });
    expect(await istemci.kesitGetir()).toMatchObject({ ok: false, hata: { kod: 'gecersiz_yanit' } });
  });

  it('hata kaydı token ve gövde taşımaz', async () => {
    const { sahte, istemci } = kur();
    sahte.yanit({ durum: 500, govde: { code: DEFTER_TOKEN, message: 'Ornek Musteri' } });
    const sonuc = JSON.stringify(await istemci.kesitGetir());
    expect(sonuc).not.toContain(DEFTER_TOKEN);
    expect(sonuc).not.toContain('Ornek');
  });
});
