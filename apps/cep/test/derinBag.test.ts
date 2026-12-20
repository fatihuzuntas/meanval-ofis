import { expect, it, vi } from 'vitest';
import { bildirimHedefi, derinBagAl, derinBagYolu } from '../src/cekirdek/derinBag.js';

it.each([
  ['onay', 'onay', { ekran: 'onaylar' }],
  ['onay', 'ortam', { ekran: 'onaylar' }],
  ['is', 'is-ab.c_1-2', { ekran: 'gorevler', gorevId: 'ab.c_1-2' }],
  ['is', 'ortam', { ekran: 'ortamlar' }],
  ['is', 'baska', { ekran: 'bugun' }],
  ['takvim', 'is-ab', { ekran: 'bugun' }],
  ['bilinmiyor', '', { ekran: 'bugun' }],
])('%s bildirimini %s etiketiyle eşler', (tur, etiket, hedef) => {
  expect(bildirimHedefi(tur, etiket)).toEqual(hedef);
});

it('bağlantı adres parçasında kalır, okununca yol, sorgu ve geçmiş durumu korunur', () => {
  const hedef = { ekran: 'gorevler', gorevId: 'ab.c_1-2' } as const;
  const yol = derinBagYolu(hedef);
  expect(yol).toBe('/#ac=gorevler&g=ab.c_1-2');
  expect(derinBagYolu({ ekran: 'onaylar' })).toBe('/#ac=onaylar');
  const konum = new URL(yol.replace('/#', '/cep?sekme=1#'), 'https://cep.ornek.test');
  const gecmis = { replaceState: vi.fn(), state: { ekran: 'bugun' } };
  expect(derinBagAl(konum, gecmis)).toEqual(hedef);
  expect(gecmis.replaceState).toHaveBeenCalledExactlyOnceWith(gecmis.state, '', '/cep?sekme=1');
});

it.each(['#ac=bilinmiyor', '#ac=', '#ac=gorevler&g=', '#ac=gorevler&g=a%2Fb', '#ac=gorevler&g=a%0A', `#ac=gorevler&g=${'a'.repeat(65)}`])(
  'geçersiz %s parçasını reddeder ve siler', (hash) => {
    const replaceState = vi.fn();
    expect(derinBagAl({ hash, pathname: '/', search: '' }, { replaceState })).toBeNull();
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(null, '', '/');
  },
);

it.each(['', '#e=qr', '#e=qr&ac=onaylar', '#baska-bolum'])('eşleme veya başka amaçlı %s parçasına dokunmaz', (hash) => {
  const replaceState = vi.fn();
  expect(derinBagAl({ hash, pathname: '/', search: '' }, { replaceState })).toBeNull();
  expect(replaceState).not.toHaveBeenCalled();
});
