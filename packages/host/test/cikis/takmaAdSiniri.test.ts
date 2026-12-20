// Kayıt modu takma ad sınırı: kısa/yaygın proje adları ('proje', 'client', 'admin', 'web') şema alan adlarını,
// bilinen enum değerlerini ve opak kimlikleri bozmaz; ad gömülü her şey yine eşlenir (fail-closed).
import { describe, expect, it } from 'vitest';
import type { KayitliOlay } from '@ofis/contracts';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';

function acikMod(takmaAdlar: Record<string, string>): KayitModu {
  const mod = new KayitModu({ takmaAdlar: () => takmaAdlar });
  mod.ayarla(true);
  return mod;
}

const yanit = (mod: KayitModu, result: unknown): unknown =>
  cikisaHazirla({ tur: 'yanit', yanit: { id: 'r1', ok: true, result }, baslangic: mod.anlik() }, mod);

describe('kayıt modu takma ad sınırı', () => {
  const SOZLUK = { proje: 'Proje 1', client: 'Proje 2', admin: 'Proje 3', web: 'Proje 4' };

  // Ada eşit enum değeri ('tur: proje') takma ada iner; adı içeren enum ('proje_kurulumu_bekliyor') korunur.
  it('şema alan adları, enum değerleri, takma ad ve opak kimlik korunur; serbest metin eşlenir', () => {
    const result = {
      projeler: [{
        id: 'Proje 2', projeId: 'proje-1', durum: 'aktif', kaynak: 'project_domain', kurulum: 'proje_kurulumu_bekliyor',
        tur: 'proje', ad: 'client sitesi', yol: '/kod/client/src', aciklama: 'admin_onayi',
      }],
      durumlar: { client: 'aktif', 'web-dev': 'beklemede' },
    };
    const y = yanit(acikMod(SOZLUK), result);
    expect(y).toMatchObject({ ok: true });
    const r = (y as { result: Record<string, unknown> }).result;
    expect(Object.keys(r)).toEqual(['projeler', 'durumlar']);
    expect(r['projeler']).toEqual([{
      id: 'Proje 2', projeId: 'proje-1', durum: 'aktif', kaynak: 'project_domain', kurulum: 'proje_kurulumu_bekliyor',
      tur: 'Proje 1', ad: 'Proje 2 sitesi', yol: '/kod/Proje 2/src', aciklama: 'Proje 3_onayi',
    }]);
    // Ada göre kurulmuş kayıtta anahtarın kendisi addır: eşlenir.
    expect(r['durumlar']).toEqual({ 'Proje 2': 'aktif', 'Proje 4-dev': 'beklemede' });
  });

  it('ofis olayında projeId anahtarı korunur ve takma kimliğe eşlenir', () => {
    const olay = { id: 7, type: 'telegram.komut', ts: 1, projeId: 'client', durum: 'masaustu_karti' } as KayitliOlay;
    const c = cikisaHazirla({ tur: 'olay', abonelikId: 'a1', olay }, acikMod(SOZLUK));
    expect(c?.olay).toEqual({ id: 7, type: 'telegram.komut', ts: 1, projeId: 'Proje 2', durum: 'masaustu_karti' });
  });
});

// İnceleme bulgusu: biçime bakan enum muafiyeti ve sıkı anahtar sınırı ad gömülü değerleri ham bırakıyordu.
describe('kayıt modu sızıntı yok (cikisaHazirla yolu)', () => {
  const SOZLUK = {
    ark: 'Kurum 1', lig: 'Proje 1', ilan: 'Proje 2', ekin: 'Proje 3', yildiz: 'Proje 4', client: 'Proje 5',
    admin: 'Proje 6', selvi: 'Proje 7', Meanval: 'Kurum 2', atlas: 'Proje 8', 'selvi.com': 'Proje 7',
  };
  const GERCEK = /selvi|yildiz|atlas|meanval|ilan|ark|ekin|admin|client/i;

  it.each([
    { durum: 'selvi_hazir' }, { tur: 'yikad_api' }, { kod: 'atlas2' }, { type: 'app.selvi.com' },
    { provider: 'meanvalde' }, { saglayici: 'selvihosting' }, { faz: 'ilan_yayinda' }, { asama: 'ark.portal' },
    { a: [{ b: { kod: 'yikad_x' } }] }, { selviApp: 1 }, { Meanvalde: 1 }, { yikad2024: 1 }, { YIKADlar: 1 },
    { atlasPort: 1 }, { selviweb: 1 }, { 'apiselvi.com': 1 }, { ekin: 1 }, { hata: { kod: 'admin_yok' } },
  ])('yanıt: %j', (result) => {
    const y = yanit(acikMod(SOZLUK), result);
    expect(y).toMatchObject({ ok: true });
    expect(JSON.stringify(y)).not.toMatch(GERCEK);
  });

  it('ofis ve koşu olayında ad gömülü enum biçimli değerler eşlenir', () => {
    const mod = acikMod(SOZLUK);
    const ofis = {
      id: 1, ts: 1, type: 'calistir.durum', projeId: 'selvi', durum: 'selvi_dev', tur: 'yildiz.api', faz: 'meanvalde',
      asama: 'esam_2', saglayici: 'selvihosting', status: 'selvi_dev', uyari: 'selvi_dev',
    } as unknown as KayitliOlay;
    const kosu = {
      id: 2, ts: 1, type: 'error', provider: 'codex', accountId: 'h', runId: 'r1', sessionId: 's', seq: 1, mesaj: 'x',
      kurtarilabilir: false, kod: 'selvi_repo_bulunamadi',
    } as unknown as KayitliOlay;
    for (const olay of [ofis, kosu]) {
      const c = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, mod);
      expect(c, String(olay.type)).not.toBeNull();
      expect(JSON.stringify(c)).not.toMatch(GERCEK);
    }
  });
});

// Ada eşit kimlik/enum değeri (ör. ayrılmış kurum kimliği 'meanval') şema muafiyetinden yararlanmaz.
describe('ada eşit değer her zaman takma ada iner (cikisaHazirla yolu)', () => {
  it.each([
    { ad: 'Meanval', takma: 'Kurum 2', desen: /meanval/i },
    { ad: 'admin', takma: 'Proje 6', desen: /admin/i },
    { ad: 'demo', takma: 'Proje 9', desen: /demo/i },
  ])('$ad', ({ ad, takma, desen }) => {
    const mod = acikMod({ [ad]: takma });
    const kimlik = ad.toLocaleLowerCase('tr');
    for (const result of [{ kurumId: kimlik }, { tur: kimlik }, { saglayici: kimlik }, { [kimlik]: 1 }]) {
      const y = yanit(mod, result);
      expect(y).toMatchObject({ ok: true });
      expect(JSON.stringify(y), JSON.stringify(result)).not.toMatch(desen);
    }
    const olay = { id: 3, type: 'telegram.komut', ts: 1, kurumId: kimlik, projeId: kimlik, durum: 'masaustu_karti', tur: kimlik } as KayitliOlay;
    const c = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay }, mod);
    expect(c).not.toBeNull();
    expect(JSON.stringify(c)).not.toMatch(desen);
    expect(c?.olay).toMatchObject({ kurumId: takma, projeId: takma });
  });
});
