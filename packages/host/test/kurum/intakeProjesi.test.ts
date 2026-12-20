// A4 — İş Kabul proje klasörü: yerelKlasor yoksa <projeKoku>/<slug> (yalnız onaylı kayıt adımında oluşur).
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi } from '@ofis/contracts';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bosTaslak } from '../../src/intake/taslak.js';
import { intakeProjesiniHazirla, intakeProjesiniYaz } from '../../src/kurum/intakeProjesi.js';
import { govdeAl, makbuzUret, makbuzYanit, onay, secim, taslakAc, testKur } from '../intake/m1aYardimci.js';

let kok: string;
const temizlik: (() => void)[] = [];

beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'intake-proje-yol-')); });
afterEach(() => {
  for (const fn of temizlik.splice(0).reverse()) fn();
  rmSync(kok, { recursive: true, force: true });
});

describe('İş Kabul proje klasörü (A4)', () => {
  it('yerelKlasor yoksa <projeKoku>/<slug> atar ve önizleme adımında klasör oluşturmaz', async () => {
    const fetchFn = vi.fn<typeof fetch>(async (_url, init) => makbuzYanit(makbuzUret(govdeAl(init))));
    const f = testKur(kok, fetchFn);
    const { db, kayit } = f.ac();
    temizlik.push(() => db.kapat());

    const id = await taslakAc(kayit, {
      proje: { projeAdi: 'Yeni Müşteri Sitesi', yerelKlasor: null, repo: null, durum: 'aktif' },
    });
    const beklenenYol = join(kok, 'projeler', 'yeni-musteri-sitesi');

    const kart = await kayit.onayHazirla(secim(id));
    expect(kart.kart?.proje?.veri.yol).toBe(beklenenYol);
    // Önizleme adımında diskte klasör oluşturulmaz.
    expect(existsSync(beklenenYol)).toBe(false);

    const sonuc = await kayit.kaydet(onay(kart));
    expect(sonuc).toMatchObject({ asama: 'kaydedildi', kurulum: 'hazir' });
    // Onaylı kayıt adımında klasör oluşur ve YAML'a yazılır.
    expect(existsSync(beklenenYol)).toBe(true);
    const yazilan = OfisYamlSemasi.parse(parse(f.yamlOku())).projeler?.[sonuc.projeId ?? ''];
    expect(yazilan?.yol).toBe(beklenenYol);
  });

  it('YAML yazımı dış düzenleme nedeniyle başarısız olursa klasör oluşturmaz', async () => {
    const f = testKur(kok, vi.fn<typeof fetch>());
    const t = bosTaslak() as unknown as Record<string, unknown>;
    t['proje'] = {
      deger: { projeAdi: 'Bekleyen İş', yerelKlasor: null, repo: null, durum: 'aktif' },
      kaynak: 'kullanici', durum: 'dolu',
    };
    const proje = intakeProjesiniHazirla('oturum-1', t as unknown as ReturnType<typeof bosTaslak>, 0, new Set(), join(kok, 'projeler'));
    expect(proje?.veri.yol).toBe(join(kok, 'projeler', 'bekleyen-is'));
    writeFileSync(f.dosyaYolu, `${f.yamlOku()}\n# dış düzenleme\n`);
    await expect(intakeProjesiniYaz(f.config, proje!)).rejects.toThrow();
    expect(existsSync(join(kok, 'projeler', 'bekleyen-is'))).toBe(false);
  });

  it('açık yerelKlasor projeKoku dışındaysa YAML yolunu korur ve otomatik klasör açmaz', async () => {
    const f = testKur(kok, vi.fn<typeof fetch>());
    const dis = join(kok, 'elle-klasor');
    const t = bosTaslak() as unknown as Record<string, unknown>;
    t['proje'] = {
      deger: { projeAdi: 'Elle Proje', yerelKlasor: dis, repo: null, durum: 'aktif' },
      kaynak: 'kullanici', durum: 'dolu',
    };
    const proje = intakeProjesiniHazirla('oturum-2', t as unknown as ReturnType<typeof bosTaslak>, 0, new Set(), join(kok, 'projeler'));
    expect(proje?.veri.yol).toBe(dis);
    await intakeProjesiniYaz(f.config, proje!);
    expect(existsSync(dis)).toBe(false);
  });
});
