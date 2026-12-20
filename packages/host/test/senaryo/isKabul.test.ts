// Senaryo SIR-01 (host kısmı), SIR-02, SIR-03: gerçek `hostBaslat` + gerçek soket + sahte Showcase HTTP.
// İş kabulü uçtan uca (CRM yazımı, YAML proje kaydı, teslim olayı), aynı gün iki iş ve bayat/reddedilen
// kart, İş Kabul'ün Meanval'a yazdığı projeyi doğru kuruma taşıma. Ağ yok, sağlayıcı süreci yok.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfisYamlSemasi, type IntakeKayitDurumu } from '@ofis/contracts';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc } from '../../src/db.js';
import type { ShowcaseIntake } from '../../src/showcase/intakeSemasi.js';
import { baglan, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur, SHOWCASE } from '../entegrasyon/yardimci.js';
import { govdeAl, makbuzUret, makbuzYanit } from '../intake/m1aYardimci.js';

vi.setConfig({ testTimeout: 60_000 });

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'sik-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

function yaml(projeYolu: string): string {
  return `# Üst yorum
surum: 4
ofis: {ad: Test Ofis, projeKoku: ${join(kok, 'projeler')}}
kurumlar:
  meanval: {ad: Meanval}
  kisisel: {ad: Kişisel}
  ark: {ad: ARK}
  atlas: {ad: Atlas}
  eski: {ad: Eski, arsiv: true}
hesaplar:
  - {id: claude-ana, saglayici: claude, home: varsayilan}
odalar:
  - {id: satis, ad: Satış}
projeler:
  crm-vitrin:
    kurum: meanval # CRM yorumu
    durum: aktif
    yol: ${projeYolu}
    port: 4100
calisanlar:
  - {id: is-kabul, oda: satis, rol: İş Kabul, saglayici: claude, model: haiku, hesap: claude-ana}
crm: {kaynak: crm-vitrin, sir: ofis.showcase.service, url: ${SHOWCASE}}
telegram: {etkin: false}
`;
}

const gun = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
type Cagir = (method: string, params?: unknown) => Promise<Record<string, unknown>>;
const sonuc = <T>(r: Record<string, unknown>): T => {
  if (r['ok'] !== true) throw new Error(`RPC hatası: ${JSON.stringify(r['hata'])}`);
  return r['result'] as T;
};
const hataKodu = (r: Record<string, unknown>) => (r['hata'] as { kod?: string } | undefined)?.kod;

async function kur() {
  const k = await kurulumHazirla(kok, yaml);
  const s = sahteleriKur();
  const postlar: ShowcaseIntake[] = [];
  const temel = s.fetch.getMockImplementation();
  s.fetch.mockImplementation(async (girdi, init) => {
    const url = String(girdi instanceof Request ? girdi.url : girdi);
    if (url === `${SHOWCASE}/api/office/v1/intakes`) {
      const g = govdeAl(init);
      postlar.push(g);
      return makbuzYanit(makbuzUret(g));
    }
    if (temel === undefined) throw new Error('temel fetch yok');
    return temel(girdi, init);
  });
  const host = await hostAc(hostSecenekleri(k, s), temizlik);
  const cagir = await baglan(host, temizlik);
  await ilkKurulumuOnayla(cagir);
  return { k, s, host, cagir, postlar, yamlOku: () => readFile(k.yamlYolu, 'utf8') };
}

/** Sohbet (sahte çıkarım) + form alanları: 2 taksitli, projeli iş taslağı. */
async function taslak(cagir: Cagir, ad: string, tutar = 150_025): Promise<string> {
  const { oturumId } = sonuc<{ oturumId: string }>(await cagir('intake.baslat', { mesaj: 'Yeni iş geldi' }));
  const ilk = Math.floor(tutar / 2);
  sonuc(await cagir('intake.yanitla', { oturumId, alanlar: {
    musteriAd: `Sentetik ${ad}`, baslik: `${ad} sitesi`, fiyat: { tutarKurus: tutar, paraBirimi: 'TRY' },
    baslangic: gun(2), bitis: gun(10),
    odemePlani: [
      { key: 'pesin', tutarKurus: ilk, paraBirimi: 'TRY', vade: gun(3), aciklama: null },
      { key: 'kalan', tutarKurus: tutar - ilk, paraBirimi: 'TRY', vade: gun(30), aciklama: null },
    ],
    proje: { projeAdi: `${ad} sitesi`, yerelKlasor: null, repo: `ornek/${ad.toLowerCase()}`, durum: 'aktif' },
  } }));
  return oturumId;
}

async function kartHazirla(cagir: Cagir, oturumId: string): Promise<IntakeKayitDurumu> {
  return sonuc<IntakeKayitDurumu>(await cagir('intake.onayHazirla', {
    oturumId, kurumId: 'meanval', niyet: 'is_kabul', yayin: false, musteri: { tur: 'yeni', slug: `musteri-${oturumId.slice(0, 8)}` },
  }));
}

function kart(d: IntakeKayitDurumu) {
  if (!d.kart) throw new Error('Onay kartı yok');
  return { oturumId: d.oturumId, revizyon: d.revizyon, hash: d.kart.hash, onayId: d.kart.onayId };
}

async function teslimOlaylari(veritabani: string): Promise<Record<string, unknown>[]> {
  const db = dbAc(veritabani);
  try {
    return db.all<{ payload: string }>("SELECT payload FROM event WHERE type = 'intake.teslim' ORDER BY id")
      .map((s) => JSON.parse(s.payload) as Record<string, unknown>);
  } finally {
    db.kapat();
  }
}

describe('SIR-01 iş kabulü uçtan uca (host)', () => {
  it('tek POST, 2 ödeme kimliği, YAML yorumları korunur, tam bir intake.teslim yazılır', async () => {
    const { host, cagir, postlar, yamlOku } = await kur();
    const id = await taslak(cagir, 'Alfa');
    const d = await kartHazirla(cagir, id);
    expect(d.asama).toBe('onay_bekliyor');
    expect(postlar).toHaveLength(0);

    const g = sonuc<IntakeKayitDurumu>(await cagir('intake.kaydet', kart(d)));
    expect(g).toMatchObject({ asama: 'kaydedildi', kurulum: 'hazir' });
    expect(g.makbuz?.odemeIdleri).toHaveLength(2);
    expect(postlar).toHaveLength(1);
    const projeId = g.projeId ?? '';
    expect(sonuc<IntakeKayitDurumu>(await cagir('intake.durum', { oturumId: id }))).toMatchObject({ asama: 'kaydedildi', kurulum: 'hazir', projeId });

    const metin = await yamlOku();
    expect(metin).toContain('# Üst yorum');
    expect(metin).toContain('# CRM yorumu');
    expect(OfisYamlSemasi.parse(parse(metin)).projeler?.[projeId]).toMatchObject({ kurum: 'meanval', durum: 'aktif' });

    // Kusur 3: teslim, izleyicinin 300 ms'lik yeniden yüklemesini beklemeden yazılmalı.
    await vi.waitFor(async () => expect(await teslimOlaylari(host.yollar.ofisDb)).toHaveLength(1), { timeout: 3000 });
    await new Promise((coz) => setTimeout(coz, 500));
    const olaylar = await teslimOlaylari(host.yollar.ofisDb);
    expect(olaylar).toEqual([expect.objectContaining({ calisanId: 'is-kabul', hedefCalisanId: projeId, projeId })]);
    // Sahne girdisi yeni projeyi içerir (renderer yeniden çekerse pod kurulabilir).
    const sahne = sonuc<{ girdi: { projeler: { id: string }[] } }>(await cagir('sahne.yerlesim', {}));
    expect(sahne.girdi.projeler.map((p) => p.id)).toContain(projeId);
  });
});

describe('SIR-02 aynı gün iki iş, bayat ve reddedilen kart', () => {
  it('A kaydı B kartını bayatlatır (0 POST); B yeniden hazırlanıp tek POST ile kaydedilir; ret kartı 0 POST', async () => {
    const { host, cagir, postlar } = await kur();
    const a = await taslak(cagir, 'Alfa');
    const b = await taslak(cagir, 'Beta');
    const kartA = await kartHazirla(cagir, a);
    const kartB = await kartHazirla(cagir, b);

    const sonA = sonuc<IntakeKayitDurumu>(await cagir('intake.kaydet', kart(kartA)));
    expect(sonA).toMatchObject({ asama: 'kaydedildi', kurulum: 'hazir' });
    expect(postlar).toHaveLength(1);

    // 300 ms içinde: B'nin kartı bayat (A YAML'ı değiştirdi), POST yok, kart kapanır.
    expect(hataKodu(await cagir('intake.kaydet', kart(kartB)))).toBe('onizleme_bayat');
    expect(postlar).toHaveLength(1);
    const bDurum = sonuc<IntakeKayitDurumu>(await cagir('intake.durum', { oturumId: b }));
    expect(bDurum.asama).toBe('taslak');
    expect(bDurum.kart).toBeUndefined();

    // Hâlâ izleyici penceresi içinde: B yeniden hazırlanır (crm_erisim_yok dönmez), revizyon artar, tek POST.
    const kartB2 = await kartHazirla(cagir, b);
    expect(kartB2.revizyon).toBeGreaterThan(kartB.revizyon);
    const sonB = sonuc<IntakeKayitDurumu>(await cagir('intake.kaydet', kart(kartB2)));
    expect(sonB).toMatchObject({ asama: 'kaydedildi', kurulum: 'hazir' });
    expect(postlar).toHaveLength(2);
    expect(sonuc<IntakeKayitDurumu>(await cagir('intake.durum', { oturumId: a }))).toMatchObject({ asama: 'kaydedildi', projeId: sonA.projeId });
    expect(sonB.projeId).not.toBe(sonA.projeId);

    // Üçüncü kart: ret → `ret`; fiyat düzeltmesi + yeni kart; eski kartla kaydet 0 POST.
    const c = await taslak(cagir, 'Gama');
    const kartC = await kartHazirla(cagir, c);
    const ret = sonuc<IntakeKayitDurumu>(await cagir('intake.onayReddet', kart(kartC)));
    expect(ret.kart).toBeUndefined();
    const db = dbAc(host.yollar.ofisDb);
    try {
      expect(db.get<{ status: string }>('SELECT status FROM approval WHERE id = ?', kartC.kart?.onayId ?? '')?.status).toBe('ret');
    } finally {
      db.kapat();
    }
    sonuc(await cagir('intake.yanitla', { oturumId: c, alanlar: {
      fiyat: { tutarKurus: 200_000, paraBirimi: 'TRY' },
      odemePlani: [
        { key: 'pesin', tutarKurus: 100_000, paraBirimi: 'TRY', vade: gun(3), aciklama: null },
        { key: 'kalan', tutarKurus: 100_000, paraBirimi: 'TRY', vade: gun(30), aciklama: null },
      ],
    } }));
    const kartC2 = await kartHazirla(cagir, c);
    expect(kartC2.kart?.hash).not.toBe(kartC.kart?.hash);
    expect(hataKodu(await cagir('intake.kaydet', kart(kartC)))).toBe('onizleme_bayat');
    expect(postlar).toHaveLength(2);
  });
});

describe('SIR-03 İş Kabul projesini doğru kuruma taşıma', () => {
  it('kurumAta YAML’ı yorumlarla günceller; Showcase sabit, arşiv kurum reddedilir; bayat kart 0 POST; yarım kurulum takılmaz', async () => {
    const { host, cagir, postlar, yamlOku } = await kur();
    const a = await taslak(cagir, 'Alfa');
    const projeId = sonuc<IntakeKayitDurumu>(await cagir('intake.kaydet', kart(await kartHazirla(cagir, a)))).projeId ?? '';
    // Taşımadan önce hazırlanmış bekleyen kart.
    const d = await taslak(cagir, 'Delta');
    const kartD = await kartHazirla(cagir, d);

    expect(sonuc(await cagir('proje.kurumAta', { projeId, kurumId: 'atlas' }))).toEqual({ adet: 1 });
    const metin = await yamlOku();
    expect(metin).toContain('# Üst yorum');
    expect(metin).toContain('# CRM yorumu');
    expect(OfisYamlSemasi.parse(parse(metin)).projeler?.[projeId]?.kurum).toBe('atlas');
    expect(hataKodu(await cagir('proje.kurumAta', { projeId: 'crm-vitrin', kurumId: 'ark' }))).toBe('showcase_kurum_sabit');
    expect(hataKodu(await cagir('proje.kurumAta', { projeId, kurumId: 'eski' }))).toBe('kurum_yok');

    expect(hataKodu(await cagir('intake.kaydet', kart(kartD)))).toBe('onizleme_bayat');
    expect(postlar).toHaveLength(1);

    // Yarım kurulum: YAML yazıldı, durum güncellenemeden çöktü (simülasyon); proje taşındı; yeniden dene.
    const e = await taslak(cagir, 'Epsilon');
    const sonE = sonuc<IntakeKayitDurumu>(await cagir('intake.kaydet', kart(await kartHazirla(cagir, e))));
    const db = dbAc(host.yollar.ofisDb);
    try {
      db.run("UPDATE intake_session SET setup_status = 'proje_kurulumu_bekliyor' WHERE id = ?", e);
    } finally {
      db.kapat();
    }
    expect(sonuc(await cagir('proje.kurumAta', { projeId: sonE.projeId, kurumId: 'ark' }))).toEqual({ adet: 1 });
    const tekrar = sonuc<IntakeKayitDurumu>(await cagir('intake.kurulumDene', { oturumId: e }));
    expect(tekrar.kurulum).toBe('hazir');
    expect(tekrar.hata).toBeUndefined();
    expect(OfisYamlSemasi.parse(parse(await yamlOku())).projeler?.[sonE.projeId ?? '']?.kurum).toBe('ark');
    expect(postlar).toHaveLength(2);
  });
});
