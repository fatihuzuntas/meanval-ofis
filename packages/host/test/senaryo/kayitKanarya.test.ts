// Senaryo PLT-13 (host kısmı): kayıt modu kanarya taraması. Gerçek `hostBaslat` + gerçek soket, sahte Showcase ve
// Coolify HTTP; gerçek ÇALIŞTIR süreci (kısa `sleep`; log satırı yalnız sözlükteki adları içerir). Mod açıkken Projeler, Ortamlar, ÇALIŞTIR (kart ve log), Coolify,
// İş Kabul, Finans, Vadeler, Şu An ve Sahne yanıtlarında ve olay akışında kanarya aranır. DOM, canvas ve tray bu testin
// dışındadır (renderer: `apps/desktop/test/renderer/etiketKatmani.test.ts`, `kabukModGecisi.test.ts`).
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dbAc } from '../../src/db.js';
import { tokenOku } from '../../src/ipc/token.js';
import { hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur, SHOWCASE } from '../entegrasyon/yardimci.js';
import { ornekOzet } from '../finans/s7Yardimci.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

vi.setConfig({ testTimeout: 60_000 });

const PANEL = 'https://coolify.example';
const AN = Date.now();
const GUN = 86_400_000;
const KANARYA = /kanarya|987654|98765432|987[.,]654/i;
type Sonuc = Record<string, unknown>;

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'plt13-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

const yaml = (portalYolu: string, vitrinYolu: string): string => `surum: 4
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  ark: {ad: ARK}
  kisisel: {ad: Kişisel}
hesaplar:
  - {id: claude-ana, saglayici: claude, home: varsayilan}
odalar:
  - {id: satis, ad: Satış}
projeler:
  crm-vitrin: {kurum: meanval, durum: aktif, yol: ${vitrinYolu}, port: 4100}
  kuzey-portal:
    kurum: ark
    yol: ${portalYolu}
    port: 4120
    calistir: [{id: dev, ad: Dev, komut: 'sh uret.sh && exec sleep 20'}]
    canli: {coolify: {panel: ark, uuid: uyg7731}}
calisanlar:
  - {id: is-kabul, oda: satis, rol: İş Kabul, saglayici: claude, model: haiku, hesap: claude-ana}
crm: {kaynak: crm-vitrin, sir: ofis.showcase.service, url: ${SHOWCASE}}
ortamlar:
  coolify:
    - {id: ark, kurum: ark, url: ${PANEL}, sir: ofis.coolify.ark}
telegram: {etkin: false}
`;

it('PLT-13 · kayıt modu açıkken bütün host yüzeylerinde kanarya yok; kayıt reddedilir, Reddet çalışır, eski kart listelenmez', async () => {
  const portal = join(kok, 'kanarya-klasor');
  const vitrin = join(kok, 'vitrin');
  await mkdir(portal);
  await mkdir(vitrin);
  await writeFile(join(portal, 'uret.sh'), 'echo "kuzey-portal dinliyor: kanarya-klasor"\n');
  const s = sahteleriKur();
  const postlar: string[] = [];
  const ham = ornekOzet();
  s.fetch.mockImplementation(async (girdi, init) => {
    const url = new URL(String(girdi instanceof Request ? girdi.url : girdi));
    if (url.origin === SHOWCASE && url.pathname === '/api/office/v1/finance-summary') {
      return Response.json({ ...ham, services: [], payments: [{ ...ham.payments[0]!, customer_name: 'KANARYA-Musteri AS', amount: 987654.32 }] });
    }
    if (url.origin === SHOWCASE) {
      postlar.push(`${init?.method ?? 'GET'} ${url.pathname}`);
      return new Response('{}', { status: 404 });
    }
    if (url.origin === PANEL) {
      switch (url.pathname) {
        case '/api/v1/version': return new Response('v4.0.0');
        case '/api/v1/applications': return Response.json([{ uuid: 'uyg7731', name: 'KANARYA-APP', fqdn: 'https://kanarya-app.example', status: 'running:healthy' }]);
        default: return Response.json({ deployments: [] });
      }
    }
    throw new Error(`Beklenmeyen HTTP hedefi: ${url.href}`);
  });
  const k = await kurulumHazirla(kok, () => yaml(portal, vitrin));
  const sec = hostSecenekleri(k, s);
  const host = await hostAc({ ...sec, servis: { ...sec.servis, sirOku: (ad) => ad === 'ofis.coolify.ark' ? 'sahte-okuma' : null } }, temizlik);

  const i = await Istemci.ac(host.yollar.hostSock);
  temizlik.push(() => i.soket.destroy());
  i.gonder({ protocolVersion: 1, token: await tokenOku(host.yollar.veri), rol: 'ui' });
  await i.bekle(1);
  let n = 0;
  const cagir = async (method: string, params: unknown = {}): Promise<Sonuc> => {
    const id = `r${++n}`;
    i.gonder({ v: 1, id, method, params });
    return (await i.bul(idIle(id))) as Sonuc;
  };
  await ilkKurulumuOnayla(cagir);
  const sonuc = <T>(r: Sonuc): T => {
    if (r['ok'] !== true) throw new Error(`RPC hatası: ${JSON.stringify(r['hata'])}`);
    return r['result'] as T;
  };
  const db = dbAc(host.yollar.ofisDb);
  temizlik.push(() => db.kapat());

  // ---- Mod kapalıyken kanaryayı sisteme sok ----
  expect(JSON.stringify(sonuc(await cagir('finans.yenile', { elle: true })))).toMatch(/KANARYA-Musteri/);
  expect(JSON.stringify(sonuc(await cagir('ortam.yenile', { kurumId: 'ark' })))).toMatch(/KANARYA-APP/);
  const { oturumId } = sonuc<{ oturumId: string }>(await cagir('intake.baslat', { mesaj: 'Yeni iş geldi' }));
  const gun = (g: number) => new Date(AN + g * GUN).toISOString().slice(0, 10);
  sonuc(await cagir('intake.yanitla', { oturumId, alanlar: {
    musteriAd: 'KANARYA Musteri AS', email: 'kanarya@musteri.example', baslik: 'KANARYA sitesi',
    fiyat: { tutarKurus: 98_765_432, paraBirimi: 'TRY' }, baslangic: gun(2), bitis: gun(10),
    odemePlani: [
      { key: 'pesin', tutarKurus: 49_000_000, paraBirimi: 'TRY', vade: gun(3), aciklama: null },
      { key: 'kalan', tutarKurus: 49_765_432, paraBirimi: 'TRY', vade: gun(30), aciklama: null },
    ],
    proje: { projeAdi: 'KANARYA sitesi', yerelKlasor: null, repo: 'ornek/kanarya', durum: 'aktif' },
  } }));
  const kart = sonuc<{ kart?: { hash: string; onayId: string }; revizyon: number }>(await cagir('intake.onayHazirla', {
    oturumId, kurumId: 'meanval', niyet: 'is_kabul', yayin: false, musteri: { tur: 'yeni', slug: 'musteri-yeni' },
  }));
  expect(kart.kart).toBeDefined();
  const calisan = sonuc<{ procId: string }>(await cagir('calistir.baslat', { projeId: 'kuzey-portal', profilId: 'dev' }));
  let logSatirlari: string[] = [];
  await vi.waitFor(async () => {
    logSatirlari = sonuc<{ satirlar: string[] }>(await cagir('calistir.log', { procId: calisan.procId })).satirlar;
    expect(logSatirlari.join('\n')).toContain('kuzey-portal dinliyor: kanarya-klasor');
  }, { timeout: 10_000 });

  // Eski ve bekleyen oturumlar: 8 günlük onay kartı listelenmez; sonucu belirsiz yazım yaştan bağımsız önce gelir.
  const eski = sonuc<{ oturumId: string }>(await cagir('intake.baslat', { mesaj: 'Eski iş' })).oturumId;
  const belirsiz = sonuc<{ oturumId: string }>(await cagir('intake.baslat', { mesaj: 'Belirsiz iş' })).oturumId;
  db.run("UPDATE intake_session SET status = 'onay_bekliyor', updated_at = ? WHERE id = ?", Date.now() - 8 * GUN, eski);
  db.run('UPDATE intake_session SET pending_receipt = 1, updated_at = ? WHERE id = ?', Date.now() - 30 * GUN, belirsiz);

  // ---- Kayıt modu açık ----
  host.sunucu.kayitModu.ayarla(true);
  expect(await cagir('olay.abone', { afterEventId: 0 })).toMatchObject({ ok: true });
  const yanitlar: Record<string, Sonuc> = {};
  const al = async (ad: string, method: string, params: unknown = {}): Promise<Sonuc> => (yanitlar[ad] = await cagir(method, params));

  const pano = await al('pano', 'proje.pano');
  expect(pano).toMatchObject({ ok: true, result: { gizli: true } });
  await al('ortam', 'ortam.yenile', { kurumId: 'ark' });
  await al('profiller', 'calistir.profiller', { projeId: 'kuzey-portal' });
  const log = await al('log', 'calistir.log', { procId: calisan.procId });
  // Log satırı sözlükteki ad (proje kimliği, klasör adı) takma adla gelir. Serbest metin (sözlükte olmayan) süzülmez.
  expect(log).toMatchObject({ ok: true, result: { satirlar: ['Proje 2 dinliyor: Proje 2'] } });
  await al('simdi', 'simdi.durum');
  await al('finans', 'finans.yenile', { elle: false });
  await al('vade', 'vade.liste');
  await al('sahne', 'sahne.yerlesim');
  await al('intakeDurum', 'intake.durum', { oturumId });
  await al('intakeOnizle', 'intake.onizle', { oturumId });
  const bekleyen = await al('intakeBekleyen', 'intake.durum', { bekleyen: true });
  await al('coolifyKarti', 'coolify.yazmaHazirla', { panelId: 'ark', uuid: 'uyg7731', fiil: 'deploy' });

  for (const [ad, y] of Object.entries(yanitlar)) expect(JSON.stringify(y), ad).not.toMatch(KANARYA);
  expect(yanitlar['coolifyKarti']).toMatchObject({ ok: true, result: { uygulamaAd: null } });
  expect(JSON.stringify(yanitlar['finans'])).toContain('Müşteri 1');
  // Önizleme satırları alan etiketiyle yazılır (ham alan anahtarı yok); hassas alanlar "Gizli".
  const satirlar = (yanitlar['intakeOnizle']?.['result'] as { satirlar: string[] }).satirlar;
  expect(satirlar).toEqual(expect.arrayContaining(['Müşteri adı: Müşteri 1 (siz yazdınız)', 'E-posta: Gizli', 'Kurum: Gizli']));
  expect(satirlar.join('\n')).not.toMatch(/musteriAd|iletisimKisi|customerId|odemePlani/);

  // Yarım kalanlar: 8 günlük kart yok; sonucu belirsiz yazım ilk sırada (yaştan bağımsız).
  const liste = (bekleyen['result'] as { oturumlar: { oturumId: string; tekrar: boolean }[] }).oturumlar;
  expect(liste.map((o) => o.oturumId)).not.toContain(eski);
  expect(liste[0]).toMatchObject({ oturumId: belirsiz, tekrar: true });
  expect(liste.map((o) => o.oturumId)).toContain(oturumId);

  // Kayıt modunda CRM onayı kapalı: `kayit_modu` hatası, Showcase'e hiç istek gitmez; Reddet çalışır.
  const postOnce = postlar.length;
  const kaydet = await cagir('intake.kaydet', { oturumId, revizyon: kart.revizyon, hash: kart.kart?.hash, onayId: kart.kart?.onayId });
  expect(kaydet).toMatchObject({ ok: false, hata: { kod: 'kayit_modu' } });
  expect(JSON.stringify(kaydet)).not.toMatch(KANARYA);
  expect(postlar).toHaveLength(postOnce);
  const ret = await cagir('intake.onayReddet', { oturumId, revizyon: kart.revizyon, hash: kart.kart?.hash, onayId: kart.kart?.onayId });
  expect(ret, JSON.stringify(ret)).toMatchObject({ ok: true });
  expect(JSON.stringify(ret)).not.toMatch(KANARYA);

  // Reddet oturumu taslağa döndürür: liste artık boş değil, ama kayıt modunda etiket (iş/firma adı) taşımaz.
  const taslaklar = await cagir('intake.taslaklar');
  const taslakListe = (taslaklar['result'] as { taslaklar: { oturumId: string }[] }).taslaklar;
  expect(taslakListe.map((t) => t.oturumId), JSON.stringify(taslaklar)).toContain(oturumId);
  expect(JSON.stringify(taslaklar)).not.toMatch(KANARYA);

  // Olay akışı da temiz.
  await new Promise((coz) => setTimeout(coz, 200));
  const olaylar = i.satirlar.filter((x): x is Sonuc => typeof x === 'object' && x !== null && (x as Sonuc)['tur'] === 'olay');
  expect(olaylar.length).toBeGreaterThan(0);
  expect(JSON.stringify(olaylar)).not.toMatch(KANARYA);
  // Karşı denetim: mod kapalıyken aynı taslak etiketi gösterir; yukarıdaki boşluk-temizliği boş listeden gelmedi.
  host.sunucu.kayitModu.ayarla(false);
  expect(JSON.stringify(await cagir('intake.taslaklar'))).toMatch(KANARYA);
  await cagir('calistir.durdur', { procId: calisan.procId });
}, 40_000);
