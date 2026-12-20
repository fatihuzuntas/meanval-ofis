// Senaryo SIR-11: kayıt modu geçiş yarışları. Showcase yanıtı 2 sn gecikirken mod açılır (finans yenileme), ardından
// takma adlı proje kimliğiyle durum değişir (ters eşleme). Gerçek `hostBaslat` + gerçek soket; ağ ve sağlayıcı yok.
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VadeListeSonucuSemasi } from '@ofis/contracts';
import { tokenOku } from '../../src/ipc/token.js';
import type { CalisanHost } from '../../src/main.js';
import { acikYaml, hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur, SHOWCASE } from '../entegrasyon/yardimci.js';
import { ornekOzet } from '../finans/s7Yardimci.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

vi.setConfig({ testTimeout: 60_000 });

type Sonuc = Record<string, unknown>;
interface Baglanti { cagir: (m: string, p?: unknown) => Promise<Sonuc>; olaylar: () => Sonuc[] }

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'sk11-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

async function baglan(host: CalisanHost): Promise<Baglanti> {
  const i = await Istemci.ac(host.yollar.hostSock);
  temizlik.push(() => i.soket.destroy());
  i.gonder({ protocolVersion: 1, token: await tokenOku(host.yollar.veri), rol: 'ui' });
  await i.bekle(1);
  let n = 0;
  return {
    cagir: async (method, params = {}) => {
      const id = `r${++n}`;
      i.gonder({ v: 1, id, method, params });
      return (await i.bul(idIle(id))) as Sonuc;
    },
    olaylar: () => i.satirlar.filter((s): s is Sonuc => typeof s === 'object' && s !== null && (s as Sonuc)['tur'] === 'olay')
      .map((c) => c['olay'] as Sonuc),
  };
}

const GIZLI = /Kuzey|25000|2500000|crm-vitrin|musteri-sitesi|ark-portal|ikinci-site/;
const olayTuru = (b: Baglanti, tur: string): Sonuc[] => b.olaylar().filter((o) => o['type'] === tur);

// 'proje' klasörü: kısa ad sözlüğe girer; yanıt anahtarları ('projeler', 'projeId') ve kimlikler bozulmamalı.
it.each(['musteri-sitesi', 'proje'])('SIR-11 · gecikmeli finans yenilemesi sırasında mod açılır: yanıt, olay ve vade adsız; takma adlı proje taşınır (klasör %s)', async (klasorAdi) => {
  const s = sahteleriKur();
  let finansIstegi = 0;
  s.fetch.mockImplementation(async (girdi) => {
    const url = new URL(String(girdi instanceof Request ? girdi.url : girdi));
    if (url.origin === SHOWCASE && url.pathname === '/api/office/v1/finance-summary') {
      finansIstegi += 1;
      await new Promise((coz) => setTimeout(coz, 2000));
      return Response.json(ornekOzet());
    }
    return new Response('{}', { status: 404 });
  });
  const klasor = join(kok, klasorAdi);
  await mkdir(klasor);
  // İki proje: ters eşleme yanlış varlığa çözerse tek projeli ofiste fark edilmez.
  const klasor2 = join(kok, 'ikinci-site');
  await mkdir(klasor2);
  const k = await kurulumHazirla(kok, () => acikYaml(klasor).replace(
    /(\n {2}crm-vitrin:[^\n]*)/, `$1\n  ark-portal: {kurum: meanval, durum: aktif, yol: ${klasor2}, port: 4101}`));
  const host = await hostAc(hostSecenekleri(k, s), temizlik);
  const ui = await baglan(host);
  await ilkKurulumuOnayla(ui.cagir);
  expect(await ui.cagir('olay.abone', { afterEventId: 0 })).toMatchObject({ ok: true });

  // Açılıştaki otomatik yenileme bitsin; sınanan yarış elle yenilemeyle mod geçişi arasındadır.
  await vi.waitFor(() => expect(olayTuru(ui, 'finance.updated').length).toBeGreaterThan(0), { timeout: 10_000 });
  const kapaliAdet = olayTuru(ui, 'finance.updated').length;
  // Mod kapalıyken başlayan yenileme; 200 ms sonra mod açılır.
  const onceki = finansIstegi;
  const yenile = ui.cagir('finans.yenile', { elle: true });
  await vi.waitFor(() => expect(finansIstegi).toBeGreaterThan(onceki));
  await new Promise((coz) => setTimeout(coz, 200));
  host.sunucu.kayitModu.ayarla(true);

  // Mod istek sırasında açıldı: ad içerebilecek yanıt içeriksiz `kayit_modu` hatasıyla reddedilir (kapalı-güvenli).
  const yanit = await yenile;
  expect(yanit, JSON.stringify(yanit)).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
  expect(JSON.stringify(yanit)).not.toMatch(GIZLI);

  // Yenileme sunucuda tamamlandı; mod açıkken yeniden okunan görünüm kayıt görünümüdür: ad ve tutar yok.
  const taze = await ui.cagir('finans.yenile', { elle: false });
  expect(taze).toMatchObject({ ok: true });
  const r = taze['result'] as { taksitler: { musteriAd: string; tutarKurus: number | null }[]; hizmetler: { tutarKurus: number | null }[] };
  expect(r.taksitler.map((t) => [t.musteriAd, t.tutarKurus])).toEqual([['Müşteri 1', null]]);
  expect(r.hizmetler.every((h) => h.tutarKurus === null)).toBe(true);
  expect(JSON.stringify(taze)).not.toMatch(GIZLI);

  // Olay yalnız sayaç taşır.
  await vi.waitFor(() => expect(olayTuru(ui, 'finance.updated').length).toBeGreaterThan(kapaliAdet));
  // Mod açıkken gelen olay sayaç bile taşımaz (yalnız durum); mod kapalıyken gelen açılış olayı yalnız sayaç taşır.
  const olaylar = olayTuru(ui, 'finance.updated');
  expect(Object.keys(olaylar[0]!)).toEqual(expect.arrayContaining(['taksitAdedi', 'hizmetAdedi', 'hataSayisi']));
  for (const o of olaylar) expect(JSON.stringify(o)).not.toMatch(GIZLI);
  for (const o of olaylar.slice(kapaliAdet)) expect(Object.keys(o).sort()).toEqual(['durum', 'id', 'ts', 'type']);

  // Vade listesi de kayıt görünümünde.
  const vade = await ui.cagir('vade.liste', {});
  expect(vade).toMatchObject({ ok: true });
  // Kısa klasör adı ('proje') enum değerlerini (ör. kaynak 'project_domain') bozmamalı: sonuç şemasından geçer.
  const vadeSonucu = VadeListeSonucuSemasi.safeParse(vade['result']);
  expect(vadeSonucu.success, JSON.stringify(vade)).toBe(true);
  expect(vadeSonucu.data?.kalemler.length).toBeGreaterThan(0);
  expect(JSON.stringify(vade)).not.toMatch(GIZLI);

  // Kayıt modunda takma adlı kimlikle proje taşıma: ters eşleme doğru projeyi bulur.
  const pano = await ui.cagir('proje.pano', {});
  expect(pano).toMatchObject({ ok: true, result: { gizli: true } });
  expect(JSON.stringify(pano)).not.toMatch(GIZLI);
  // Taşıma sahneden (sürükleme) gelir; sahne takma adlı `proje-N` kimliği verir. Pano kimlikleri taşıma için değildir.
  const sahne = await ui.cagir('sahne.yerlesim', {});
  expect(sahne).toMatchObject({ ok: true, result: { kayitModu: true } });
  const girdi = (sahne['result'] as { girdi: { projeler?: { id: string; durum?: string }[]; calisanlar: unknown[] } }).girdi;
  expect((girdi.projeler ?? []).map((p) => p.id).sort()).toEqual(['Proje 1', 'Proje 2']);

  const yamlDurum = async (anahtar: string): Promise<string | undefined> =>
    new RegExp(`${anahtar}:[^\\n]*durum: (\\w+)`).exec(await readFile(k.yamlYolu, 'utf8'))?.[1];
  // Yalnız `Proje 2` taşınır; gerçek karşılığı değişir, diğer proje aynı kalır.
  const sonuclar: string[] = [];
  for (const durum of ['beklemede', 'arsiv', 'aktif'] as const) {
    const t = await ui.cagir('proje.durumDegistir', { projeId: 'Proje 2', durum });
    expect(t, `${durum}: ${JSON.stringify(t)}`).toMatchObject({ ok: true, result: { degisti: true, durum } });
    const [a, b] = [await yamlDurum('crm-vitrin'), await yamlDurum('ark-portal')];
    sonuclar.push(`${a}/${b}`);
    // Tam olarak biri hedef durumda, diğeri aktif; hangisi `Proje 2` ise o değişir.
    if (durum !== 'aktif') expect([a, b].filter((d) => d === durum)).toHaveLength(1);
  }
  // Sözlükte `Proje 2` ikinci anahtardır (ark-portal); ilk proje hiç değişmedi.
  expect(sonuclar.map((x) => x.split('/')[0])).toEqual(['aktif', 'aktif', 'aktif']);
  expect(sonuclar.map((x) => x.split('/')[1])).toEqual(['beklemede', 'arsiv', 'aktif']);
  // Geçiş olayları takma adla gelir; gerçek kimlik sızmaz.
  const gecisler = ui.olaylar().filter((o) => typeof o['projeId'] === 'string');
  expect(gecisler.length).toBeGreaterThan(0);
  for (const o of gecisler) expect(o['projeId']).toBe('Proje 2');
  expect(JSON.stringify(ui.olaylar())).not.toMatch(GIZLI);
});
