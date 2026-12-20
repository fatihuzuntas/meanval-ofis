import { describe, expect, it, vi } from 'vitest';
import type { MacEylem } from '@ofis/contracts';
import { miniPencereHtml } from '../src/main/bildirimMantik.js';
import { eylemIstegiCoz, MiniEylemKaydi } from '../src/main/miniEylem.js';

const ANAHTAR = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

describe('eylemIstegiCoz', () => {
  it('yalnız eylem + anahtar biçimini kabul eder', () => {
    expect(eylemIstegiCoz(`ofis-eylem://aldim/${ANAHTAR}`)).toEqual({ eylem: 'aldim', anahtar: ANAHTAR });
    expect(eylemIstegiCoz(`ofis-eylem://ertele/${ANAHTAR}`)).toEqual({ eylem: 'ertele', anahtar: ANAHTAR });
    for (const k of [
      'ofis-eylem://aldim', 'ofis-eylem://aldim/', `ofis-eylem://sil/${ANAHTAR}`, `ofis-eylem://aldim/${ANAHTAR}/x`,
      `ofis-eylem://aldim/${ANAHTAR}?a=1`, `ofis-eylem://aldim/${ANAHTAR}#x`, `ofis-eylem://u:p@aldim/${ANAHTAR}`,
      'ofis-eylem://aldim/kisa', `https://aldim/${ANAHTAR}`, 'javascript:alert(1)', 'bozuk url',
    ]) expect(eylemIstegiCoz(k), k).toBeNull();
  });
});

describe('MiniEylemKaydi', () => {
  it('pencereye özel anahtarla doğru olaylara gider; bilinmeyen anahtar ve bırakılan pencere etkisiz', () => {
    const k = new MiniEylemKaydi();
    const a = vi.fn<(id: MacEylem) => void>();
    const b = vi.fn<(id: MacEylem) => void>();
    const AN2 = 'ffffffff-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
    k.kaydet(ANAHTAR, { eylem: a });
    k.kaydet(AN2, { eylem: b });
    expect(k.isle(`ofis-eylem://aldim/${ANAHTAR}`)).toBe(true);
    expect(k.isle(`ofis-eylem://ertele/${AN2}`)).toBe(true);
    expect(a).toHaveBeenCalledWith('aldim');
    expect(b).toHaveBeenCalledWith('ertele');
    expect(k.isle('ofis-eylem://aldim/00000000-0000-0000-0000-000000000000')).toBe(false);
    expect(k.isle('ofis-eylem://aldim')).toBe(false);
    k.birak(ANAHTAR);
    expect(k.adet).toBe(1);
    expect(k.isle(`ofis-eylem://aldim/${ANAHTAR}`)).toBe(false);
    expect(a).toHaveBeenCalledTimes(1);
  });

  it('mini pencere HTML bağlantıları anahtar taşır ve kayıt tarafından çözülür', () => {
    const html = miniPencereHtml(
      { baslik: 'Ofis', govde: 'Hatırlatma', eylemler: [{ id: 'aldim', etiket: 'Aldım' }, { id: 'ertele', etiket: 'Ertele' }] },
      ANAHTAR,
    );
    const url = /href="(ofis-eylem:\/\/aldim\/[^"]+)"/.exec(html)?.[1];
    expect(url).toBe(`ofis-eylem://aldim/${ANAHTAR}`);
    const k = new MiniEylemKaydi();
    const eylem = vi.fn();
    k.kaydet(ANAHTAR, { eylem });
    expect(k.isle(url ?? '')).toBe(true);
    expect(eylem).toHaveBeenCalledWith('aldim');
  });
});
