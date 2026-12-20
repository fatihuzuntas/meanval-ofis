// @vitest-environment jsdom
// Öneri kartı kanıtı: son etkinlik, kaynak ve Coolify canlılığı; eski host yanıtı kanıtsız.
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { YasamIpucu } from '@ofis/contracts';
import { afterEach, expect, it } from 'vitest';
import { IpucuKarti } from '../../src/renderer/sekmeler/projeler/IpucuKarti.js';

afterEach(cleanup);

const temel: YasamIpucu = {
  id: 1, projeId: 'p', kural: 'salona', olusturuldu: Date.UTC(2026, 10, 24), hedefler: ['beklemede'],
};
const ciz = (ipucu: YasamIpucu) =>
  render(createElement('ul', null, createElement(IpucuKarti, { ipucu, ad: 'Proje', pasif: false, yanitla: () => undefined })));

it('kanıt son etkinliği, kaynağı ve canlılığı gösterir', () => {
  ciz({ ...temel, kanit: { sonEtkinlik: Date.UTC(2026, 10, 6), gun: 18, kaynak: 'gorev', canli: true } });
  expect(screen.getByText('Son etkinlik: 18 gün önce (görev)')).toBeTruthy();
  expect(screen.getByText("Coolify'da çalışıyor")).toBeTruthy();
});

it('kanıtsız eski host yanıtında kart bugünkü gibi', () => {
  ciz(temel);
  expect(screen.getByText('Etkinlik azaldı. Salona gönderilsin mi?')).toBeTruthy();
  expect(screen.getAllByRole('button')).toHaveLength(3);
  expect(screen.queryByText(/Son etkinlik/)).toBeNull();
  expect(screen.queryByText(/Coolify/)).toBeNull();
});

it('bilinmeyen gün ve canlılıkta kanıt satırı çizilmez', () => {
  ciz({ ...temel, kanit: { sonEtkinlik: null, gun: null, kaynak: null, canli: null } });
  expect(screen.queryByText(/Son etkinlik/)).toBeNull();
  expect(screen.queryByText(/Coolify/)).toBeNull();
});

it('aynı gün etkinlik "bugün" yazar', () => {
  ciz({ ...temel, kanit: { sonEtkinlik: temel.olusturuldu, gun: 0, kaynak: null, canli: false } });
  expect(screen.getByText('Son etkinlik: bugün')).toBeTruthy();
  expect(screen.queryByText(/Coolify/)).toBeNull();
});
