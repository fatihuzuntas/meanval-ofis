import { expect, it } from 'vitest';
import { CodexKosuAyariSemasi, GorevOlayiSemasi } from '../src/gorev.js';
import { PlanHazirOlayiSemasi } from '../src/plan.js';

it('plan hedefini ve adım çalışanlarını sözleşmeye bağlar', () => {
  const plan = { type: 'plan.hazir', ts: 0, gorevId: 'g' };
  expect(PlanHazirOlayiSemasi.parse({ ...plan, hedefCalisanId: 'yazar' })).toMatchObject({ hedefCalisanId: 'yazar' });
  expect(PlanHazirOlayiSemasi.parse({ ...plan, adimlar: [{ calisanId: 'yazar' }] })).toMatchObject({ adimlar: [{ calisanId: 'yazar' }] });
  expect(PlanHazirOlayiSemasi.safeParse(plan).success).toBe(false);
  expect(PlanHazirOlayiSemasi.safeParse({ ...plan, adimlar: [{ calisanId: 10 }] }).success).toBe(false);
});

it('devir, sıra ve başlangıç özeti beklenen tipleri taşır', () => {
  const ortak = { ts: 0, gorevId: 'g', calisanId: 'yazar' };
  expect(GorevOlayiSemasi.parse({ ...ortak, type: 'adim.devir', hedefCalisanId: 'seo' })).toMatchObject({ hedefCalisanId: 'seo' });
  expect(GorevOlayiSemasi.safeParse({ ...ortak, type: 'adim.devir' }).success).toBe(false);
  expect(GorevOlayiSemasi.parse({ ...ortak, type: 'adim.kuyrukta', sira: 1 })).toMatchObject({ sira: 1 });
  expect(GorevOlayiSemasi.safeParse({ ...ortak, type: 'adim.kuyrukta', sira: 0 }).success).toBe(false);
  expect(GorevOlayiSemasi.parse({ ...ortak, type: 'adim.basladi', ozet: 'Başladı' })).toMatchObject({ ozet: 'Başladı' });
});

it('Codex yerel commit varsayılanı açık ve açık kapatma kabul edilir', () => {
  expect(CodexKosuAyariSemasi.parse({})).toEqual({ hostCommit: true });
  expect(CodexKosuAyariSemasi.parse({ hostCommit: false })).toEqual({ hostCommit: false });
  expect(CodexKosuAyariSemasi.safeParse({ hostCommit: 'false' }).success).toBe(false);
});
