// @vitest-environment jsdom
// Dalga 14 (Fable 5, 8; canlı B): sohbet notu reddedilen alanları söyler; düzeltme formu ön dolu satırları silmez ve
// dokunulmayan ön dolu girdi gönderimi kesmez; vadesi boş taksit formdan düzeltilir.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IntakeTaslagi } from '@ofis/contracts';
import { FormAlanlari, type FormYaniti } from '../../src/renderer/sekmeler/FormAlanlari.js';
import { degerCoz, ODEME_PLANI_IPUCU } from '../../src/renderer/sekmeler/formCoz.js';
import { duzeltmeSorulari, formBaslangici, yanitNotu } from '../../src/renderer/sekmeler/intakeYardimci.js';
import { bosTaslak } from './yardimci.js';

afterEach(cleanup);

type Alanlar = Record<string, { deger: unknown; kaynak: string; durum: string }>;
const dolu = (deger: unknown) => ({ deger, kaynak: 'kullanici', durum: 'dolu' });

function taslak(ek: Alanlar): IntakeTaslagi {
  const t = bosTaslak() as unknown as Alanlar;
  Object.assign(t, ek);
  return t as unknown as IntakeTaslagi;
}

const HIZMET = { key: 'hizmet-1', type: 'hosting', label: 'Barındırma', provider: 'Yerel', periodStart: null, periodEnd: null,
  tutarKurus: 120_000, paraBirimi: 'TRY' };
const VADESIZ = { key: 'taksit-1', tutarKurus: 1_000_000, paraBirimi: 'TRY', vade: null, aciklama: 'Tek' };

describe('Fable 5: sohbet notunda reddedilen alanlar', () => {
  it('model yolunda reddedilen alan özetle birlikte söylenir', () => {
    const not = yanitNotu({ mod: 'model', ozet: 'Açıklama alındı.', reddedilenler: [{ alan: 'sayfalar' }] }, 'sohbet');
    expect(not).toContain('Açıklama alındı.');
    expect(not).toContain('Sayfa');
    expect(yanitNotu({ mod: 'model', ozet: 'Tamam.', reddedilenler: [] }, 'sohbet')).toBe('Tamam.');
  });
});

describe('Fable 8: düzeltme formu', () => {
  const t = taslak({ yenilenenHizmetler: dolu([HIZMET]) });
  const sorular = [{ alan: 'email', soru: 'E-posta?' }, { alan: 'yenilenenHizmetler', soru: 'Hizmetleri düzeltin' }];

  function ciz(onGonder: (y: FormYaniti) => void) {
    const ogeler = () => createElement(FormAlanlari, { sorular, mesgul: false, kayitModu: false, baslangic: formBaslangici(t), onGonder });
    // Üst bileşen her çizimde yeni başlangıç nesnesi verir (IsKabul).
    render(ogeler()).rerender(ogeler());
  }

  it('ön dolu soruda "Sonra" / "Uygulanmaz" yok', () => {
    ciz(() => undefined);
    const hizmetAlani = screen.getByText('Hizmetleri düzeltin').closest('fieldset');
    expect(hizmetAlani?.querySelectorAll('button[aria-pressed]')).toHaveLength(0);
    const ePosta = screen.getByText('E-posta?').closest('fieldset');
    expect(ePosta?.querySelectorAll('button[aria-pressed]')).toHaveLength(2);
  });

  it('dokunulmayan ön dolu hizmet gönderimi kesmez; yalnız e-posta gider', () => {
    const onGonder = vi.fn<(y: FormYaniti) => void>();
    ciz(onGonder);
    const kimlik = screen.getByText('E-posta?').getAttribute('for') ?? '';
    fireEvent.change(document.getElementById(kimlik) as HTMLInputElement, { target: { value: 'a@ornek.com' } });
    fireEvent.click(screen.getByText('Alanları gönder'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onGonder).toHaveBeenCalledWith({ alanlar: { email: 'a@ornek.com' }, isaretler: {} });
  });
});

describe('canlı B: vadesi boş taksit', () => {
  const t = taslak({ fiyat: dolu({ tutarKurus: 1_000_000, paraBirimi: 'TRY' }), odemePlani: dolu([VADESIZ]) });

  it('ipucu vadeyi boş bırakılabilir saymaz', () => {
    expect(ODEME_PLANI_IPUCU).not.toMatch(/vade[^;]*boş olabilir/u);
    expect(ODEME_PLANI_IPUCU).toMatch(/vade/u);
  });

  it('düzeltme sorusu açılır ve form mevcut taksitlerle dolar', () => {
    expect(duzeltmeSorulari(t, []).map((s) => s.alan)).toContain('odemePlani');
    const ilk = formBaslangici(t)['odemePlani'];
    expect(typeof ilk).toBe('string');
    const c = degerCoz('odemePlani', String(ilk).replace(/;\s*;/u, '; 2026-12-01 ;'), 'TRY');
    expect(c).toEqual({ ok: true, deger: [{ ...VADESIZ, vade: '2026-12-01' }] });
  });

  it('vadesi dolu planda düzeltme sorusu yok', () => {
    const tam = taslak({ fiyat: dolu({ tutarKurus: 1_000_000, paraBirimi: 'TRY' }), odemePlani: dolu([{ ...VADESIZ, vade: '2026-12-01' }]) });
    expect(duzeltmeSorulari(tam, [])).toEqual([]);
  });
});
