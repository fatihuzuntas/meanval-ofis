// K3 onay kartı jetonları: tek kullanım, süre, kardeş jetonun düşmesi, temizlik. Bellek içi.
import { describe, expect, it } from 'vitest';
import { opakJetonBicimiGecerliMi } from '../../src/telegram/jeton.js';
import { ONAY_JETONU_OMRU_MS, OnayJetonDeposu } from '../../src/telegram/onayJetonu.js';

describe('OnayJetonDeposu', () => {
  it('opak jeton kart kimliği taşımaz ve yalnız bir kez tüketilir', () => {
    let simdi = 1000;
    const d = new OnayJetonDeposu({ saat: () => simdi });
    const j = d.uret('kalkan', 'onay-1', 'onayla');
    expect(opakJetonBicimiGecerliMi(j)).toBe(true);
    expect(j).not.toContain('onay-1');
    expect(d.tuket(j)).toEqual({ tur: 'kalkan', hedefId: 'onay-1', karar: 'onayla', bitis: 1000 + ONAY_JETONU_OMRU_MS });
    expect(d.tuket(j)).toBeNull();
    simdi += 1;
    expect(d.tuket('bilinmeyen')).toBeNull();
  });

  it('süresi dolan jeton tüketilemez (varsayılan 10 dk)', () => {
    let simdi = 0;
    const d = new OnayJetonDeposu({ saat: () => simdi });
    const j = d.uret('plan', 'g1', 'reddet');
    simdi = ONAY_JETONU_OMRU_MS;
    expect(d.bak(j)).toBeNull();
    expect(d.tuket(j)).toBeNull();
    expect(d.boyut).toBe(0);
  });

  it('tüketim ve hedefKapat aynı karttaki kardeş jetonu düşürür; başka kart etkilenmez', () => {
    const d = new OnayJetonDeposu({ saat: () => 0 });
    const onay = d.uret('uzaktan', 'i1', 'onayla');
    const ret = d.uret('uzaktan', 'i1', 'reddet');
    const baska = d.uret('uzaktan', 'i2', 'reddet');
    expect(d.tuket(onay)?.karar).toBe('onayla');
    expect(d.tuket(ret)).toBeNull();
    const a = d.uret('coolify', 'k1', 'onayla');
    const b = d.uret('coolify', 'k1', 'reddet');
    d.hedefKapat('coolify', 'k1');
    expect(d.bak(a)).toBeNull();
    expect(d.bak(b)).toBeNull();
    expect(d.bak(baska)?.hedefId).toBe('i2');
  });

  it('temizle tüm jetonları düşürür; depo sınırlıdır', () => {
    const d = new OnayJetonDeposu({ saat: () => 0 });
    const ilk = d.uret('kalkan', 'o0', 'onayla');
    for (let n = 1; n <= 250; n++) d.uret('kalkan', `o${n}`, 'onayla');
    expect(d.boyut).toBe(200);
    expect(d.bak(ilk)).toBeNull();
    d.temizle();
    expect(d.boyut).toBe(0);
  });
});
