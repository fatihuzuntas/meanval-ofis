// Boşta kapanma: rutin servisinin çalıştırmadığı (kapalı ya da uyumsuz) rutin host'u ayakta tutmaz.
import type { OfisYaml } from '@ofis/contracts';
import { describe, expect, it } from 'vitest';
import { takvimEtkinMi } from '../../src/baslat/bosta.js';

type Rutin = NonNullable<OfisYaml['rutinler']>[number];
const rutin = (ek: Partial<Rutin> = {}): Rutin => ({ id: 'sabah', her: 'gun', saat: '09:00', calisan: 'yazar', etkin: true, ...ek });
const yaml = (ek: Record<string, unknown>): OfisYaml => ek as unknown as OfisYaml;

describe('takvimEtkinMi: rutinler', () => {
  it('etkin ve uyumlu rutin host’u ayakta tutar', () => {
    expect(takvimEtkinMi(yaml({ rutinler: [rutin()] }))).toBe(true);
  });

  it('etkin: true olmayan rutin kapalıdır (servis çalıştırmaz)', () => {
    expect(takvimEtkinMi(yaml({ rutinler: [rutin({ etkin: false })] }))).toBe(false);
    const belirsiz: Rutin = { id: 'aksam', her: 'gun', saat: '18:00', calisan: 'yazar' };
    expect(takvimEtkinMi(yaml({ rutinler: [belirsiz] }))).toBe(false);
  });

  it('projeli rol çalışanına bağlı (uyumsuz) rutin sayılmaz', () => {
    const calisanlar = [{ id: 'yazar', projeler: 'tum-aktif' }];
    expect(takvimEtkinMi(yaml({ calisanlar, rutinler: [rutin()] }))).toBe(false);
    expect(takvimEtkinMi(yaml({ calisanlar: [{ id: 'yazar', projeler: ['p1'] }], rutinler: [rutin()] }))).toBe(false);
  });

  it('proje sorumlusuna bağlı rutin uyumludur', () => {
    const projeler = { yazar: { sorumlu: 'claude', durum: 'aktif' } };
    expect(takvimEtkinMi(yaml({ projeler, calisanlar: [{ id: 'yazar', projeler: 'tum-aktif' }], rutinler: [rutin()] }))).toBe(true);
  });

  it('uyumsuz rutin varken başka takvim (Telegram) yine ayakta tutar', () => {
    const calisanlar = [{ id: 'yazar', projeler: 'tum-aktif' }];
    expect(takvimEtkinMi(yaml({ calisanlar, rutinler: [rutin()], telegram: { etkin: true } }))).toBe(true);
  });
});

describe('takvimEtkinMi: pasif projeli rutin', () => {
  const calisanlar = [{ id: 'yazar', projeler: ['p1'] }];
  const projeli = (durum?: string): OfisYaml =>
    yaml({ projeler: { p1: { kurum: 'meanval', ...(durum === undefined ? {} : { durum }) } }, calisanlar, rutinler: [rutin({ proje: 'p1' })] });
  const sorumlu = (durum?: string): OfisYaml => yaml({
    projeler: { p1: { kurum: 'meanval', sorumlu: { saglayici: 'claude', hesap: 'h' }, ...(durum === undefined ? {} : { durum }) } },
    rutinler: [rutin({ calisan: 'p1' })],
  });

  it('beklemede, arşiv ya da durumu yazılmamış projenin rutini host’u tutmaz', () => {
    expect(takvimEtkinMi(projeli('beklemede'))).toBe(false);
    expect(takvimEtkinMi(projeli('arsiv'))).toBe(false);
    expect(takvimEtkinMi(projeli())).toBe(false);
  });

  it('aktif projenin rutini host’u tutar', () => {
    expect(takvimEtkinMi(projeli('aktif'))).toBe(true);
  });

  it('proje sorumlusu rutini proje durumuna uyar', () => {
    expect(takvimEtkinMi(sorumlu('beklemede'))).toBe(false);
    expect(takvimEtkinMi(sorumlu('aktif'))).toBe(true);
  });
});
