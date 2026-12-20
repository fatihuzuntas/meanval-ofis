// @vitest-environment jsdom
// Ayarlar > Uygulama kilidi: kurulu kilit mevcut yöntemle doğrulanmadan değiştirilemez.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BellekDepo } from '../src/cekirdek/depo.js';
import { BOS_ANLIK } from '../src/cekirdek/durum.js';
import { pinDogrula, pinKur } from '../src/cekirdek/kilit.js';
import { YoneticiGonderici } from '../src/cekirdek/yoneticiGonder.js';
import { Ayarlar } from '../src/ekranlar/Ayarlar.js';

const SIMDI = 1_800_000_000_000;
let depo = new BellekDepo();
let yonetici = new YoneticiGonderici({ depo, saat: () => SIMDI, gonder: async () => 'x' });
vi.mock('../src/bilesenler/CepBaglami.js', () => ({
  useAnlik: () => BOS_ANLIK,
  useSimdi: () => SIMDI,
  useGezinme: () => ({ ekran: 'ayarlar', taslak: null, git: () => undefined }),
  useTarayici: () => ({ bildirimIzni: () => 'default', bildirimIzniIste: async () => 'default', swKaydi: async () => null }),
  useIstemci: () => ({ depo, yonetici, esitle: async () => undefined, unut: async () => undefined }),
}));

beforeEach(async () => {
  depo = new BellekDepo();
  yonetici = new YoneticiGonderici({ depo, saat: () => SIMDI, gonder: async () => 'x' });
  await pinKur(depo, '1234', 1000);
});
afterEach(() => cleanup());

async function yeniPinGir(pin: string): Promise<void> {
  fireEvent.change(await screen.findByLabelText('Yeni uygulama PIN’i (4 hane)'), { target: { value: pin } });
}

describe('Ayarlar uygulama kilidi', () => {
  it('kurulu PIN varken mevcut PIN girilmeden yeni PIN ve parmak izi düğmeleri kapalı', async () => {
    render(createElement(Ayarlar));
    expect(await screen.findByLabelText('Mevcut uygulama PIN’i')).toBeTruthy();
    await yeniPinGir('5678');
    expect((screen.getByRole('button', { name: 'PIN kur' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Parmak izi ile kilitle/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('yanlış mevcut PIN ile PIN değişmez; doğrusuyla değişir', async () => {
    render(createElement(Ayarlar));
    fireEvent.change(await screen.findByLabelText('Mevcut uygulama PIN’i'), { target: { value: '0000' } });
    await yeniPinGir('5678');
    fireEvent.click(screen.getByRole('button', { name: 'PIN kur' }));
    expect((await screen.findByRole('status')).textContent).toContain('Mevcut PIN yanlış');
    expect(await pinDogrula(depo, '1234', SIMDI)).toEqual({ sonuc: 'acik' });

    fireEvent.change(screen.getByLabelText('Mevcut uygulama PIN’i'), { target: { value: '1234' } });
    await yeniPinGir('5678');
    fireEvent.click(screen.getByRole('button', { name: 'PIN kur' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Uygulama PIN’i kuruldu.'));
    expect(await pinDogrula(depo, '5678', SIMDI)).toEqual({ sonuc: 'acik' });
  });

  it('kilit yoksa mevcut PIN sorulmaz', async () => {
    depo = new BellekDepo();
    render(createElement(Ayarlar));
    await yeniPinGir('2468');
    expect(screen.queryByLabelText('Mevcut uygulama PIN’i')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'PIN kur' }));
    await waitFor(() => expect(depo.kilit.yontem).toBe('pin'));
  });
});
