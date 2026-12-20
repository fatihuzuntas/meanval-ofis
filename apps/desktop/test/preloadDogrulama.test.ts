// Köprü doğrulaması: preload ön denetimi ve main'in MetodSemasi + kaynak denetimi (saf fonksiyonlar).
import { describe, expect, it } from 'vitest';
import {
  aboneIstegiDogrula,
  betikOzetiGecerli,
  gelistirmeKokeniGecerli,
  gondericiIzinliMi,
  kopruCagrisiDogrula,
} from '../src/main/kopruDogrulama.js';
import {
  afterEventIdGecerli,
  geriCagirmaMi,
  metodAdiGecerli,
  modRevGecerli,
  PENCERE_TURU_ONEKI,
  pencereTuruOku,
  PRELOAD_KAYNAK_ONEKI,
  preloadCerceveIzinliMi,
  terminalKimligiGecerli,
  terminalPenceresiEylemiMi,
  yerelKimlikUretici,
} from '../src/preload/dogrulama.js';
import { terminalBaglantiUrlDogrula } from '../src/ortak/kopru.js';

describe('preload ön denetimi', () => {
  it('metod adı biçimi', () => {
    expect(metodAdiGecerli('ofis.durum')).toBe(true);
    expect(metodAdiGecerli('calistir.yenidenBaslat')).toBe(true);
    for (const kotu of ['', 'ofis', 'ofis.durum.x', 'Ofis.durum', 'ofis.du rum', '__proto__.x', 1, null, undefined, {}]) {
      expect(metodAdiGecerli(kotu)).toBe(false);
    }
  });

  it('afterEventId ve geri çağırma', () => {
    expect(afterEventIdGecerli(0)).toBe(true);
    expect(afterEventIdGecerli(42)).toBe(true);
    for (const kotu of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, '3', null]) expect(afterEventIdGecerli(kotu)).toBe(false);
    expect(geriCagirmaMi(() => undefined)).toBe(true);
    expect(geriCagirmaMi('fn')).toBe(false);
  });

  it('yerel kimlikler benzersiz ve main biçimine uygun', () => {
    const uret = yerelKimlikUretici('a');
    const a = uret();
    const b = uret();
    expect(a).not.toBe(b);
    expect(aboneIstegiDogrula(a, 0).ok).toBe(true);
  });

  it('modRev ve preload çerçeve kaynağı denetimi', () => {
    expect(modRevGecerli(0)).toBe(true);
    expect(modRevGecerli(7)).toBe(true);
    for (const kotu of [-1, 1.5, Number.NaN, '0', null, undefined]) expect(modRevGecerli(kotu)).toBe(false);

    const dosyaArg = `${PRELOAD_KAYNAK_ONEKI}dosya:file:///App/dist/renderer/index.html`;
    expect(
      preloadCerceveIzinliMi({ anaCerceve: true, url: 'file:///App/dist/renderer/index.html', argv: [dosyaArg] }),
    ).toBe(true);
    expect(
      preloadCerceveIzinliMi({ anaCerceve: false, url: 'file:///App/dist/renderer/index.html', argv: [dosyaArg] }),
    ).toBe(false);
    expect(
      preloadCerceveIzinliMi({ anaCerceve: true, url: 'file:///baska/index.html', argv: [dosyaArg] }),
    ).toBe(false);
    expect(
      preloadCerceveIzinliMi({ anaCerceve: true, url: 'https://saldirgan.example/', argv: [dosyaArg] }),
    ).toBe(false);

    const kokenArg = `${PRELOAD_KAYNAK_ONEKI}koken:http://127.0.0.1:5173/`;
    expect(preloadCerceveIzinliMi({ anaCerceve: true, url: 'http://127.0.0.1:5173/sayfa', argv: [kokenArg] })).toBe(true);
    expect(preloadCerceveIzinliMi({ anaCerceve: true, url: 'http://127.0.0.1:5174/', argv: [kokenArg] })).toBe(false);
    expect(preloadCerceveIzinliMi({ anaCerceve: false, url: 'http://127.0.0.1:5173/', argv: [kokenArg] })).toBe(false);
    // Argüman yoksa http kökenine izin verilmez (yalnız üretim renderer html dosyası).
    expect(preloadCerceveIzinliMi({ anaCerceve: true, url: 'http://127.0.0.1:5173/' })).toBe(false);
    expect(preloadCerceveIzinliMi({ anaCerceve: true, url: 'file:///App/dist/renderer/index.html' })).toBe(true);
  });
});

describe('main köprü doğrulaması', () => {
  it('sözleşmedeki metot geçer; params yoksa {} olur', () => {
    expect(kopruCagrisiDogrula('ofis.durum', undefined)).toEqual({ ok: true, method: 'ofis.durum', params: {} });
    expect(kopruCagrisiDogrula('abonelik.sil', { id: 'a1' })).toEqual({
      ok: true,
      method: 'abonelik.sil',
      params: { id: 'a1' },
    });
    // Kaldırılan kayıt modu RPC'si (K1) sözleşmede yok.
    expect(kopruCagrisiDogrula('kayitModu.ayarla', { acik: true })).toMatchObject({ ok: false, hata: { kod: 'bilinmeyen_metod' } });
  });

  it('bilinmeyen metot ve yalnız-main metotları reddedilir', () => {
    expect(kopruCagrisiDogrula('dosya.oku', {})).toMatchObject({ ok: false, hata: { kod: 'bilinmeyen_metod' } });
    expect(kopruCagrisiDogrula(42, {})).toMatchObject({ ok: false, hata: { kod: 'bilinmeyen_metod' } });
    for (const [metot, params] of [
      ['olay.abone', { afterEventId: 0 }],
      ['olay.aboneIptal', { abonelikId: 'a1' }],
      ['kanca.onayIste', {}],
      ['bildirim.abone', {}],
      ['bildirim.macSonuc', { outboxId: 'o1', yanit: 'aldim' }],
    ] as const) {
      expect(kopruCagrisiDogrula(metot, params), metot).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
    }
  });

  it('JSON olmayan ya da 1 MB üstü params reddedilir', () => {
    const dongu: Record<string, unknown> = {};
    dongu['ben'] = dongu;
    expect(kopruCagrisiDogrula('ofis.durum', dongu)).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
    expect(kopruCagrisiDogrula('ofis.durum', { x: 1n })).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
    expect(kopruCagrisiDogrula('ofis.durum', { x: 'a'.repeat(1024 * 1024) })).toMatchObject({
      ok: false,
      hata: { kod: 'asiri_buyuk' },
    });
  });

  it('abone isteği doğrulaması', () => {
    expect(aboneIstegiDogrula('a1', 5)).toEqual({ ok: true, yerelId: 'a1', afterEventId: 5 });
    expect(aboneIstegiDogrula('a/1', 5).ok).toBe(false);
    expect(aboneIstegiDogrula('a1', -1).ok).toBe(false);
    expect(aboneIstegiDogrula(1, 0).ok).toBe(false);
  });

  it('çağıran çerçeve kaynağı: üretimde tek dosya, geliştirmede Vite kökeni', () => {
    const dosya = { tur: 'dosya', url: 'file:///Uygulama/dist/renderer/index.html' } as const;
    expect(gondericiIzinliMi('file:///Uygulama/dist/renderer/index.html', dosya)).toBe(true);
    expect(gondericiIzinliMi('file:///Uygulama/dist/renderer/index.html#x', dosya)).toBe(true);
    expect(gondericiIzinliMi('file:///baska/index.html', dosya)).toBe(false);
    expect(gondericiIzinliMi('https://ornek.com/', dosya)).toBe(false);
    expect(gondericiIzinliMi(undefined, dosya)).toBe(false);
    expect(gondericiIzinliMi('bozuk', dosya)).toBe(false);
    const koken = { tur: 'koken', koken: 'http://127.0.0.1:5173/' } as const;
    expect(gondericiIzinliMi('http://127.0.0.1:5173/src/x', koken)).toBe(true);
    expect(gondericiIzinliMi('http://127.0.0.1:5174/', koken)).toBe(false);
    expect(gondericiIzinliMi('http://localhost:5173/', koken)).toBe(false);
  });

  it('geliştirme kökeni yalnız yerel http; betik özeti biçimi', () => {
    expect(gelistirmeKokeniGecerli('http://127.0.0.1:5173/')).toBe(true);
    expect(gelistirmeKokeniGecerli('http://localhost:5173')).toBe(true);
    expect(gelistirmeKokeniGecerli('https://127.0.0.1:5173')).toBe(false);
    expect(gelistirmeKokeniGecerli('http://ornek.com')).toBe(false);
    expect(betikOzetiGecerli(`sha256-${'A'.repeat(43)}=`)).toBe(true);
    expect(betikOzetiGecerli("sha256-x' 'unsafe-inline")).toBe(false);
  });
});

describe('terminal bağlantı denetimi (preload ve main ortak)', () => {
  it('yalnız kimliksiz http(s) geçer, href normalleşir', () => {
    expect(terminalBaglantiUrlDogrula('https://ornek.com/a?b=1')).toEqual({ ok: true, url: 'https://ornek.com/a?b=1' });
    expect(terminalBaglantiUrlDogrula('http://Ornek.com')).toEqual({ ok: true, url: 'http://ornek.com/' });
    for (const kotu of [
      'javascript:alert(1)', 'file:///etc/passwd', 'data:text/plain,x', 'ofis-eylem://x', 'https://u:p@x',
      `https://x.com/${'a'.repeat(2048)}`, 'https://x.com/\t', ' https://x.com', '', 42, undefined,
    ]) {
      expect(terminalBaglantiUrlDogrula(kotu), String(kotu)).toMatchObject({ ok: false, hata: { kod: 'url_reddedildi' } });
    }
  });
});

describe('ayrık terminal penceresi ön denetimleri', () => {
  it('pencere türü yalnız tam `terminal` değerinde ayrık, gerisi ana', () => {
    expect(pencereTuruOku(['electron', `${PENCERE_TURU_ONEKI}terminal`])).toBe('terminal');
    for (const argv of [[], ['electron'], [`${PENCERE_TURU_ONEKI}Terminal`], [`${PENCERE_TURU_ONEKI}`], ['--ofis-pencere', 'terminal']]) {
      expect(pencereTuruOku(argv), argv.join(' ')).toBe('ana');
    }
  });

  it('eylem ve terminal kimliği biçimi süzülür', () => {
    for (const e of ['ayir', 'birlestir', 'goster']) expect(terminalPenceresiEylemiMi(e)).toBe(true);
    for (const e of ['kapat', '', 1, undefined]) expect(terminalPenceresiEylemiMi(e)).toBe(false);
    expect(terminalKimligiGecerli('11111111-1111-4111-8111-111111111111')).toBe(true);
    for (const k of ['1111', '11111111-1111-4111-8111-11111111111g', ' 11111111-1111-4111-8111-111111111111', 7]) {
      expect(terminalKimligiGecerli(k)).toBe(false);
    }
  });
});
