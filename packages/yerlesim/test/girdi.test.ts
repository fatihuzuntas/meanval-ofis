import { OfisYamlSemasi } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import {
  PATRON_ODA_ID, TOPLANTI_ODA_ID, envanterdenUzakProjeler, layout, ofisYamlGirdisi, sentetikOdaId,
} from '../src/index.js';
import { sahteEnvanter } from './yardimci/envanter.js';

describe('ofisYamlGirdisi (v4 §26.1 örneği)', () => {
  const yaml = OfisYamlSemasi.parse({
    surum: 4,
    ofis: { ad: 'Ofis' },
    hesaplar: [{ id: 'c1', saglayici: 'claude', home: '~/.claude' }],
    kurumlar: {
      meanval: { ad: 'Meanval', renk: '#2F80ED' },
      ark: { ad: 'ARK', renk: '#27AE60' },
      selvi: { ad: 'Selvi', renk: '#F2994A' },
      eski: { ad: 'Eski', arsiv: true },
      kisisel: { ad: 'Kişisel', renk: '#56CCF2' },
    },
    odalar: [
      { id: 'beyin', ad: 'Beyin Takımı' },
      { id: 'gm', ad: 'GM' },
      { id: 'ark-ofis', kurum: 'ark', ad: 'ARK' },
    ],
    calisanlar: [
      { id: 'genel-mudur', oda: 'gm', rol: 'GM', tur: 'yonetim', saglayici: 'claude', hesap: 'c1' },
      { id: 'planlayici', oda: 'beyin', rol: 'Plan', saglayici: 'claude', hesap: 'c1' },
    ],
    projeler: {
      'crm-vitrin': { kurum: 'meanval', durum: 'gecici' },
      'ark-sso': { kurum: 'ark', oda: 'ark-ofis', durum: 'aktif' },
      'ark-web': { kurum: 'ark', durum: 'aktif' },
      Selvi: { kurum: 'selvi', durum: 'aktif' },
      eski1: { kurum: 'eski', durum: 'aktif' },
      tanimsiz: { kurum: 'meanval' },
    },
  });

  it('YAML sırası korunur; durum yoksa beklemede', () => {
    const g = ofisYamlGirdisi(yaml);
    expect(g.kurumlar.map((k) => k.id)).toEqual(['meanval', 'ark', 'selvi', 'eski', 'kisisel']);
    expect(g.projeler.find((p) => p.id === 'tanimsiz')?.durum).toBe('beklemede');
    expect(g.calisanlar[0]).toEqual({ id: 'genel-mudur', oda: 'gm', tur: 'yonetim' });
  });

  it('layout: patron odası batı ucunda, GM hemen ardından; arşivli kurum yok, kurumsuz kanat sentetik odayla', () => {
    const g = ofisYamlGirdisi(yaml);
    const y = layout(g.kurumlar, g.odalar, g.calisanlar, g.projeler);
    expect(y.odalar[0]).toMatchObject({ id: PATRON_ODA_ID, patron: true });
    expect(y.odalar[0]?.sinir.x0).toBe(Math.min(...y.odalar.map((o) => o.sinir.x0)));
    // Kişisel oda yok: süitin güneyinde Toplantı Odası; GM patronun hemen doğusunda.
    expect(y.odalar[1]).toMatchObject({ id: TOPLANTI_ODA_ID, taraf: 'guney' });
    const gm = y.odalar.find((o) => o.gm);
    expect(gm).toMatchObject({ id: 'gm', taraf: 'kuzey' });
    expect(gm?.sinir.x0).toBeCloseTo(y.odalar[0]?.sinir.x1 ?? 0, 6);
    expect([...new Set(y.kanatlar.map((k) => k.id.split(':')[0]))]).toEqual(['patron-suiti', 'cekirdek', 'ark', 'selvi']);
    expect(y.odalar.map((o) => o.id)).toContain(sentetikOdaId('selvi'));
    expect(y.yerler.some((r) => r.projeId === 'eski1')).toBe(false);
    expect(y.yanBina.podlar.map((p) => p.projeId)).toEqual(['crm-vitrin']);
  });
});

describe('ofisYamlGirdisi — prestij alanları', () => {
  it('prestijli, amblem ve oda türü layout girdisine aynen geçer', () => {
    const yaml = OfisYamlSemasi.parse({
      surum: 4,
      ofis: { ad: 'Ofis' },
      kurumlar: {
        meanval: { ad: 'Meanval' }, ark: { ad: 'ARK', prestijli: true, amblem: 'ark' }, kisisel: { ad: 'Kişisel' },
        musteri: { ad: 'Müşteri' },
      },
      odalar: [{ id: 'ortak', ad: 'Ortak', tur: 'ortak-proje' }],
    });
    const g = ofisYamlGirdisi(yaml);
    expect(g.kurumlar.find((k) => k.id === 'ark')).toMatchObject({ prestijli: true, amblem: 'ark' });
    expect(g.kurumlar.find((k) => k.id === 'musteri')?.prestijli).toBeUndefined();
    expect(g.odalar[0]).toMatchObject({ id: 'ortak', tur: 'ortak-proje' });
  });
});

describe('envanterdenUzakProjeler', () => {
  it('120 satırdan ofis projesine bağlı 25 ve haric 12 düşer; atanmamış varsayılan kuruma', () => {
    const uzak = envanterdenUzakProjeler(sahteEnvanter());
    expect(uzak).toHaveLength(83);
    expect(uzak.every((p) => p.uzak === true && p.durum !== 'haric')).toBe(true);
    const atanmamis = sahteEnvanter().find((s) => s.projeId === null && s.kurumId === null && s.effectiveState !== 'haric');
    expect(uzak.find((p) => p.id === atanmamis?.id)?.kurum).toBe('meanval');
    expect(envanterdenUzakProjeler([{ id: 'x', projeId: null, effectiveState: 'aktif', kurumId: null }], 'ark')[0]?.kurum).toBe('ark');
  });
});
