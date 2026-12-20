// W9a madde 6-7 uçtan uca: üretim host'u kişisel MK katmanını (takvim/notlar/kfinans) gerçek kasa ve
// görev oluşturucuyla kurar (D8 kritik baslat/index.ts:171). Nottan atanan görev `task.sensitivity='ozel'`
// açılır; kayıt modunda Görevler (gorev.liste) ve Canlı akış (olay.abone) bu görevin satırını hiç taşımaz.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dbAc } from '../../src/db.js';
import { BellekAnahtarSaglayici } from '../../src/kisisel/anahtar.js';
import { tokenOku } from '../../src/ipc/token.js';
import { idIle, Istemci } from '../yardimci/istemci.js';
import { hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from './yardimci.js';

vi.setConfig({ testTimeout: 60_000 });
const KANARYA = 'KANARYA-OZEL-NOT';
// 2026-11-22 10:00 İstanbul.
const AN = Date.parse('2026-11-22T07:00:00Z');

function yaml(proje: string): string {
  return `surum: 4
ofis: {ad: Test Ofis}
kurumlar:
  meanval: {ad: Meanval}
  kisisel: {ad: Kişisel}
hesaplar:
  - {id: claude-ana, saglayici: claude, home: varsayilan}
odalar:
  - {id: satis, ad: Satış}
projeler:
  crm-vitrin: {kurum: meanval, durum: aktif, yol: ${proje}}
calisanlar:
  - {id: is-kabul, oda: satis, rol: İş Kabul, saglayici: claude, model: haiku, hesap: claude-ana}
telegram: {etkin: false}
kisisel:
  takvim: {etkin: true}
  notlar: {etkin: true}
  finans: {etkin: true}
`;
}

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'okm-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

type Sonuc = Record<string, unknown>;

describe('kişisel MK katmanı üretim host’unda', () => {
  it('takvim/notlar/kfinans gerçek kasayla çalışır; özel görev kayıt modunda gizlenir', async () => {
    const k = await kurulumHazirla(kok, yaml);
    const s = sahteleriKur();
    const temel = hostSecenekleri(k, s);
    const eventKit = vi.fn(async () => { throw new Error('EventKit testte yok'); });
    const host = await hostAc({ ...temel, servis: {
      ...temel.servis, saat: () => AN, kasaAnahtari: new BellekAnahtarSaglayici(), eventKit,
      googleSirlar: { jetonOku: () => null, jetonYaz: () => undefined, jetonSil: () => undefined, istemciSirri: () => null },
    } }, temizlik);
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
    await vi.waitFor(() => expect(host.servisler.kasa.al()?.durum).toBe('acik'), { timeout: 10_000 });

    // Takvim, notlar ve kişisel finans artık saplama değil (takvim_kapali/notlar_kapali/kasa_kilitli dönmez).
    expect(await cagir('takvim.liste', {})).toMatchObject({ ok: true });
    const not = await cagir('not.kaydet', { tur: 'yapilacak', sinif: 'ozel', baslik: KANARYA, vade: '2026-11-22' });
    expect(not).toMatchObject({ ok: true });
    expect(JSON.stringify(await cagir('not.liste', {}))).toContain(KANARYA);
    expect(await cagir('kfinans.kaydet', {
      yon: 'gider', tutarKurus: 12_500, paraBirimi: 'TRY', odeyenKurum: null, kategori: 'market', karsiTaraf: null,
      not: null, billId: null, tarih: '2026-11-22',
    })).toMatchObject({ ok: true });
    expect(await cagir('kfinans.liste', { baslangic: '2026-11-01', bitis: '2026-11-30' })).toMatchObject({ ok: true });
    // Öneri 2: yerel rapor açık, sağlayıcıya giden finans yolu kapalı.
    expect(await cagir('kfinans.rapor', { ay: '2026-11' })).toMatchObject({ ok: true, result: { sinif: 'finans',
      deger: { satirSayisi: 1, paraBirimleri: [{ paraBirimi: 'TRY', gider: 12_500, kategoriler: [{ kategori: 'market' }] }] } } });
    expect(await cagir('kfinans.sor', { id: '33333333-3333-4333-8333-333333333333' }))
      .toMatchObject({ ok: false, hata: { kod: 'finans_yerel' } });
    expect(s.query).not.toHaveBeenCalled();
    expect(await cagir('calisan.liste', {})).toMatchObject({ ok: true });

    // Nottan görev: yalnız onaylanan metin, `ozel` görev.
    const liste = JSON.stringify((await cagir('not.liste', {}))['result']);
    const notId = /"id":"([^"]+)"/.exec(liste)?.[1] ?? '';
    const onizleme = await cagir('not.ataOnizle', { id: notId, calisanId: 'is-kabul' });
    const hash = (onizleme['result'] as { deger?: { onizlemeHash?: string }; onizlemeHash?: string });
    const onizlemeHash = hash.onizlemeHash ?? hash.deger?.onizlemeHash ?? '';
    const ata = await cagir('not.ata', { id: notId, calisanId: 'is-kabul', onizlemeHash });
    expect(ata).toMatchObject({ ok: true });
    const gorevId = /"gorevId":"([^"]+)"/.exec(JSON.stringify(ata['result']))?.[1] ?? '';
    expect(gorevId).not.toBe('');
    const db = dbAc(host.yollar.ofisDb);
    try {
      expect(db.get<{ sensitivity: string }>('SELECT sensitivity FROM task WHERE id = ?', gorevId)?.sensitivity).toBe('ozel');
      // D9 index.ts:186: üretimde talep kimliği görevle aynı işlemde yazılır (açılış uzlaştırması bunu bulur).
      expect(db.get<{ t: string | null }>('SELECT not_atama_talep_id AS t FROM task WHERE id = ?', gorevId)?.t).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      db.kapat();
    }

    // Mod kapalıyken görev listede ve akışta görünür.
    expect(JSON.stringify(await cagir('gorev.liste', {}))).toContain(gorevId);
    // Kayıt modu: Görevler ve Canlı akış özel görevin satırını taşımaz.
    host.sunucu.kayitModu.ayarla(true);
    const modSonrasi = i.satirlar.length;
    expect(JSON.stringify(await cagir('gorev.liste', {}))).not.toContain(gorevId);
    const abone = await cagir('olay.abone', { afterEventId: 0 });
    expect(abone).toMatchObject({ ok: true });
    await cagir('ofis.durum', {});
    await new Promise((coz) => setTimeout(coz, 100));
    const cerceveler = i.satirlar.filter((x) => (x as { tur?: string }).tur === 'olay');
    expect(cerceveler.length).toBeGreaterThan(0);
    expect(JSON.stringify(cerceveler)).not.toContain(gorevId);
    expect(cerceveler.some((x) => /gorev\.|adim\./.test(JSON.stringify(x)))).toBe(false);
    expect(JSON.stringify(i.satirlar.slice(modSonrasi))).not.toContain(KANARYA);
    expect(eventKit).not.toHaveBeenCalled();
  });
});
