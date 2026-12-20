import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db.js';
import { bagDegeriNormalize, repoNormalize } from '../../src/musteri/bagDegeri.js';
import { MusteriBagiHatasi, MusteriBagServisi } from '../../src/musteri/bagServis.js';
import { dbKur } from './ortak.js';

const M1 = '11111111-1111-4111-8111-111111111111';

describe('bağ değeri normalizasyonu', () => {
  it.each([
    ['repo', 'Meanval/Site', 'meanval/site'],
    ['repo', 'https://github.com/Meanval/Site.git', 'meanval/site'],
    ['repo', 'git@github.com:Meanval/Site.git', 'meanval/site'],
    ['repo', 'https://gitlab.com/a/b', null],
    ['repo', 'https://tok@github.com/a/b', null],
    ['repo', 'a/../b', null],
    ['coolify_uygulama', 'main:k8s0abc', 'main:k8s0abc'],
    ['coolify_uygulama', 'main:a:b', null],
    ['klasor', '/Users/x/proje/', '/Users/x/proje'],
    ['klasor', 'goreli/yol', null],
    ['klasor', '/', null],
    ['fqdn', 'https://WWW.Ornek.com/x', 'www.ornek.com'],
    ['fqdn', '10.0.0.1', null],
    ['panel', 'Hostinger paneli', 'Hostinger paneli'],
    ['panel', 'https://kullanici:parola@panel.test', null],
    ['panel', 'parola: 1234', null],
    ['panel', 'x'.repeat(121), null],
    ['proje', 'site-1', 'site-1'],
    ['proje', 'site 1', null],
  ] as const)('%s %j → %j', (tur, ham, beklenen) => {
    expect(bagDegeriNormalize(tur, ham)).toBe(beklenen);
  });

  it('repo normalizasyonu Coolify ve elle aynı sonucu verir', () => {
    expect(repoNormalize('https://github.com/Sahip/Ad')).toBe(repoNormalize('sahip/ad'));
  });
});

describe('müşteri bağı servisi', () => {
  let db: Db;
  beforeEach(() => { db = dbKur(); });
  afterEach(() => { db.kapat(); });

  const kod = (f: () => unknown): string => {
    try {
      f();
    } catch (h) {
      if (h instanceof MusteriBagiHatasi) return h.kod;
      throw h;
    }
    return 'basarili';
  };

  it('ekle, yinelenen ret, karar, sil; gösterim okuma anında birleşir', () => {
    let degisim = 0;
    const s = new MusteriBagServisi({
      db, musteriVar: (id) => id === M1, saat: () => 5, degisti: () => { degisim += 1; },
      gosterim: (tur) => ({ ad: tur === 'proje' ? 'Site' : null, canliDurum: null, bitisGun: null }),
    });
    const bag = s.ekle({ musteriId: M1, tur: 'proje', deger: 'site' });
    expect(bag).toMatchObject({ tur: 'proje', deger: 'site', durum: 'onayli', kaynak: 'elle', kararAt: 5, gosterim: { ad: 'Site' } });
    expect(kod(() => s.ekle({ musteriId: M1, tur: 'proje', deger: ' site ' }))).toBe('bag_var');
    expect(kod(() => s.ekle({ musteriId: M1, tur: 'klasor', deger: 'goreli' }))).toBe('gecersiz_bag');
    expect(kod(() => s.ekle({ musteriId: '22222222-2222-4222-8222-222222222222', tur: 'proje', deger: 'x' }))).toBe('musteri_yok');
    const oneri = s.ekle({ musteriId: M1, tur: 'repo', deger: 'a/b' }, { durum: 'oneri', kaynak: 'oneri' });
    expect(oneri.kararAt).toBeNull();
    expect(s.karar({ bagId: oneri.id, karar: 'red' }).durum).toBe('red');
    expect(s.sil({ bagId: bag.id })).toEqual({ bagId: bag.id });
    expect(kod(() => s.sil({ bagId: bag.id }))).toBe('bag_yok');
    expect(s.baglar({ musteriId: M1 }).baglar.map((b) => b.deger)).toEqual(['a/b']);
    expect(degisim).toBe(4);
  });
});
