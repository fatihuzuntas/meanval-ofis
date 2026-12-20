// @vitest-environment jsdom
// Canlı tur 5 bulgu 10: ham hata kodu kullanıcıya "(calistir_plan_degisti)", "(onizleme_eksik)" diye görünüyordu.
// Kullanıcı yalnız Türkçe metni görür; kod metne parantezle eklenmez.
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjePanoSonucuSemasi } from '@ofis/contracts';
import { useOfis, useVeri } from '../../src/renderer/durum/baglam.js';
import { hataMetni } from '../../src/renderer/durum/istemci.js';
import { ofisIle, SahteHata, sahteKopru } from './yardimci.js';

afterEach(cleanup);

describe('Hata metninde ham kod yok (canlı 5 bulgu 10)', () => {
  it('tanımlı kodda yalnız Türkçe metin, tanımsızda yalnız host mesajı', () => {
    const plan = hataMetni({ kod: 'calistir_plan_degisti', mesaj: 'plan değişti' });
    expect(plan).toMatch(/^Başlatma planı onaydan sonra değişti/);
    expect(plan).not.toContain('calistir_plan_degisti');
    expect(plan).not.toMatch(/\([a-z]+_[a-z_]+\)/);
    const eksik = hataMetni({ kod: 'onizleme_eksik', mesaj: 'Yenilenen hizmet dönem sonu eksik' });
    expect(eksik).toBe('Yenilenen hizmet dönem sonu eksik');
  });

  it('useVeri yükleme hatası kodu parantezle göstermez', async () => {
    function Deneme() {
      const { istemci } = useOfis();
      const v = useVeri(() => istemci.cagir('proje.pano', {}, ProjePanoSonucuSemasi), 'deneme');
      return createElement('p', { role: 'alert' }, v.hata ?? '');
    }
    const kopru = sahteKopru({ 'proje.pano': () => { throw new SahteHata('calistir_plan_degisti', 'x'); } });
    ofisIle(createElement(Deneme), { kopru });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/^Başlatma planı/));
    expect(screen.getByRole('alert').textContent).not.toContain('(calistir_plan_degisti)');
  });
});
