// Canlı tur bulguları (host): onay bekleyen kart listede (3), kısa proje kimliği (14),
// yeni müşteride müşteri kimliği istenmez (15).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfisYamlSemasi } from '@ofis/contracts';
import { parse } from 'yaml';
import { intakeProjesiniHazirla } from '../../src/kurum/intakeProjesi.js';
import { IntakeOturumlari } from '../../src/intake/oturum.js';
import { bosTaslak, eksikAlanlar, formSorulari } from '../../src/intake/taslak.js';
import { govdeAl, makbuzUret, makbuzYanit, onay, secim, taslakAc, testKur } from './m1aYardimci.js';

let kok: string;
const kapat: (() => void)[] = [];
beforeEach(() => { kok = mkdtempSync(join(tmpdir(), 'canli-')); });
afterEach(() => {
  for (const fn of kapat.splice(0)) fn();
  rmSync(kok, { recursive: true, force: true });
});

function kur() {
  const fetchFn = vi.fn<typeof fetch>(async (_url, init) => makbuzYanit(makbuzUret(govdeAl(init))));
  const f = testKur(kok, fetchFn);
  const o = f.ac();
  kapat.push(() => o.db.kapat());
  return { ...f, ...o };
}

describe('bulgu 3: onay bekleyen kart yarım kalan kayıtlarda', () => {
  it('onay_bekliyor oturum listelenir; reddedilince ya da kaydedilince listeden düşer', async () => {
    const { kayit } = kur();
    const id = await taslakAc(kayit);
    const kart = await kayit.onayHazirla(secim(id));
    expect(kart.asama).toBe('onay_bekliyor');
    expect(kayit.bekleyenler()).toEqual([{ oturumId: id, tekrar: false, kurulum: 'yok' }]);
    await kayit.onayReddet(onay(kart));
    expect(kayit.bekleyenler()).toEqual([]);
    const yeni = await kayit.onayHazirla(secim(id));
    expect(kayit.bekleyenler()).toHaveLength(1);
    await expect(kayit.kaydet(onay(yeni))).resolves.toMatchObject({ asama: 'kaydedildi', kurulum: 'hazir' });
    expect(kayit.bekleyenler()).toEqual([]);
  });
});

describe('bulgu 14: kısa, okunur, benzersiz proje kimliği', () => {
  it('kimlik ad + 4-6 karakter; oturum UUID\'sini taşımaz ve YAML\'a öyle yazılır', async () => {
    const { kayit, yamlOku } = kur();
    const id = await taslakAc(kayit, { proje: { projeAdi: 'Kanarya Yeni 2', yerelKlasor: null, repo: null, durum: 'aktif' } });
    const kart = await kayit.onayHazirla(secim(id));
    const projeId = kart.kart?.proje?.id ?? '';
    expect(projeId).toMatch(/^kanarya-yeni-2-[a-z0-9]{4,6}$/);
    expect(projeId).not.toContain(id);
    expect(projeId).not.toContain(id.slice(0, 8));
    const sonuc = await kayit.kaydet(onay(kart));
    expect(sonuc.projeId).toBe(projeId);
    expect(Object.keys(OfisYamlSemasi.parse(parse(yamlOku())).projeler ?? {})).toContain(projeId);
  });

  it('çakışmada kimlik değişir, yine kısa kalır', () => {
    const t = bosTaslak() as unknown as Record<string, unknown>;
    t['proje'] = { deger: { projeAdi: 'Site', yerelKlasor: null, repo: null, durum: 'aktif' }, kaynak: 'kullanici', durum: 'dolu' };
    const taslak = t as unknown as ReturnType<typeof bosTaslak>;
    const oturum = '30ac643e-3fb3-4567-8071-22c309a781d0';
    const ilk = intakeProjesiniHazirla(oturum, taslak, 0)?.id ?? '';
    expect(ilk).toMatch(/^site-[a-z0-9]{4,6}$/);
    expect(intakeProjesiniHazirla(oturum, taslak, 0)?.id).toBe(ilk);
    const ikinci = intakeProjesiniHazirla(oturum, taslak, 0, new Set([ilk]))?.id ?? '';
    expect(ikinci).not.toBe(ilk);
    expect(ikinci).toMatch(/^site-[a-z0-9]{4,6}(?:-\d+)?$/);
    const ucuncu = intakeProjesiniHazirla(oturum, taslak, 0, new Set([ilk, ikinci]))?.id ?? '';
    expect(new Set([ilk, ikinci, ucuncu]).size).toBe(3);
  });

  it('aynı ada sahip ikinci iş ayrı kimlik alır ve kaydedilir', async () => {
    const { kayit, yamlOku, yamlOnayla } = kur();
    const ad = { proje: { projeAdi: 'Ortak Ad', yerelKlasor: null, repo: null, durum: 'aktif' } };
    const a = await taslakAc(kayit, ad);
    const ilk = await kayit.kaydet(onay(await kayit.onayHazirla(secim(a))));
    yamlOnayla(); // Kullanıcı yeni YAML'ı onayladı
    const b = await taslakAc(kayit, ad);
    const ikinci = await kayit.kaydet(onay(await kayit.onayHazirla(secim(b, { musteri: { tur: 'yeni', slug: 'baska' } }))));
    expect(ilk.projeId).toBeDefined();
    expect(ikinci.projeId).toBeDefined();
    expect(ikinci.projeId).not.toBe(ilk.projeId);
    const projeler = OfisYamlSemasi.parse(parse(yamlOku())).projeler ?? {};
    expect(Object.keys(projeler)).toEqual(expect.arrayContaining([ilk.projeId, ikinci.projeId]));
  });
});

describe('bulgu 15: "Mevcut müşteri: Hayır" iken müşteri kimliği istenmez', () => {
  it('eksik alanlarda ve form sorularında customerId yok', () => {
    const t = bosTaslak() as unknown as Record<string, unknown>;
    t['mevcutMusteri'] = { deger: false, kaynak: 'kullanici', durum: 'dolu' };
    const taslak = t as unknown as ReturnType<typeof bosTaslak>;
    expect(eksikAlanlar(taslak)).not.toContain('customerId');
    expect(eksikAlanlar(bosTaslak())).toContain('customerId');
    for (const ad of ['iletisimTercihi', 'ornekler'] as const) {
      t[ad] = { deger: null, kaynak: 'kullanici', durum: 'sonra' };
    }
    const sorulan = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      const sorular = formSorulari(taslak);
      if (sorular.length === 0) break;
      for (const s of sorular) {
        sorulan.add(s.alan);
        t[s.alan] = { deger: null, kaynak: 'kullanici', durum: 'sonra' };
      }
    }
    expect(sorulan.has('customerId')).toBe(false);
  });

  it('oturum önizlemesi ve form soruları yeni müşteride customerId saymaz', async () => {
    const oturumlar = new IntakeOturumlari({ cikarim: { cikar: async () => ({ tur: 'form', neden: 'hata' }) } });
    const { oturumId } = await oturumlar.baslat();
    const isaretler = Object.fromEntries(
      ['iletisimTercihi', 'ornekler', 'kapsamDisi', 'musteridenBeklenenler', 'proje', 'yenilenenHizmetler', 'domain',
        'coolifyHedefi', 'baslangic', 'bitis', 'gecerlilik', 'hizmetFiyataDahil', 'odemePlani', 'baslik', 'aciklama',
        'sayfalar', 'email', 'telefon', 'iletisimKisi', 'firma', 'fiyat'].map((ad) => [ad, 'sonra' as const]),
    );
    const d = await oturumlar.yanitla({ oturumId, alanlar: { musteriAd: 'Sentetik', mevcutMusteri: false }, isaretler });
    expect(d.sorular.map((s) => s.alan)).not.toContain('customerId');
    expect(oturumlar.onizle(oturumId).eksikler).not.toContain('customerId');
  });
});
