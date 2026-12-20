// Senaryo KIS-01, KIS-02, KIS-06, PLT-08 (host kısmı): gerçek `hostBaslat` + gerçek soket, ağ ve sağlayıcı süreci yok.
// Kayıt modunda koşu olayının hesap kimliği opak ve `calisan.liste` ile tutarlı (kusur 2); yeniden başlatmada
// geçmiş, kişisel kanat ve çalışan listesi gerçek ad taşımaz (kusur 32); takvim/Google yüzeyi (kusur 42);
// yeniden açılışın hep kapalı olması (K1) ve duraklayan aboneliğin sözlük gelince sürmesi (kusur 31).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigYukleyici } from '../../src/config/yukleyici.js';
import { tokenOku } from '../../src/ipc/token.js';
import { type CalisanHost, type HostSecenekleri } from '../../src/main.js';
import { hostAc, hostSecenekleri, ilkKurulumuOnayla, kurulumHazirla, sahteleriKur } from '../entegrasyon/yardimci.js';
import { idIle, Istemci } from '../yardimci/istemci.js';

vi.setConfig({ testTimeout: 60_000 });

let kok: string;
const temizlik: (() => unknown)[] = [];
beforeEach(async () => { kok = await mkdtemp(join(tmpdir(), 'skm-')); });
afterEach(async () => {
  for (const fn of temizlik.splice(0).reverse()) await fn();
  await rm(kok, { recursive: true, force: true });
});

type Sonuc = Record<string, unknown>;

/** Gerçekçi ofis: dört şirket (biri amblemli), kişisel kanatta `ev` odası ve iki asistan. */
function gercekciYaml(proje: string): string {
  return `surum: 4
ofis: {ad: Deniz Örnek Ofisi}
kurumlar:
  meanval: {ad: Meanval, prestijli: true, amblem: meanval-yildiz}
  ark: {ad: ARK}
  selvi: {ad: Selvi}
  atlas: {ad: Atlas}
  kisisel: {ad: Kişisel}
hesaplar:
  - {id: kullanici-kisisel-max, saglayici: claude, home: varsayilan, etiket: Kullanıcı Kişisel Max}
  - {id: meanval-codex, saglayici: codex, home: varsayilan}
odalar:
  - {id: satis, ad: Satış, kurum: meanval}
  - {id: ev, ad: Ev, kurum: kisisel}
projeler:
  crm-vitrin: {kurum: meanval, durum: aktif, yol: ${proje}, canli: {url: 'https://selvi-gizli.com.tr'}}
calisanlar:
  - {id: is-kabul, oda: satis, rol: İş Kabul, saglayici: claude, model: haiku, hesap: kullanici-kisisel-max}
  - {id: kodcu, oda: satis, rol: Kodcu, saglayici: codex, hesap: meanval-codex}
  - {id: ilac-asistani, oda: ev, rol: İlaç Asistanı, saglayici: claude, hesap: kullanici-kisisel-max}
  - {id: planlama-asistani, oda: ev, rol: Planlama Asistanı, saglayici: claude, hesap: kullanici-kisisel-max}
telegram: {etkin: false}
`;
}

const YASAK = [
  'kullanici', 'örnek', 'kisisel', 'kişisel', 'meanval', 'selvi', 'atlas', 'ark',
  'ilac-asistani', 'planlama-asistani', '"ev"', 'crm-vitrin', 'gizli',
];
const sizinti = (metin: string): string[] => YASAK.filter((y) => metin.toLowerCase().includes(y));

interface Baglanti { cagir: (method: string, params?: unknown) => Promise<Sonuc>; cerceveler: () => Sonuc[]; i: Istemci }

async function istemci(host: CalisanHost): Promise<Baglanti> {
  const i = await Istemci.ac(host.yollar.hostSock);
  temizlik.push(() => i.soket.destroy());
  i.gonder({ protocolVersion: 1, token: await tokenOku(host.yollar.veri), rol: 'ui' });
  await i.bekle(1);
  let n = 0;
  return {
    i,
    cagir: async (method, params = {}) => {
      const id = `r${++n}`;
      i.gonder({ v: 1, id, method, params });
      return (await i.bul(idIle(id))) as Sonuc;
    },
    cerceveler: () => i.satirlar.filter((s): s is Sonuc => typeof s === 'object' && s !== null && (s as Sonuc)['tur'] === 'olay'),
  };
}

const olayOf = (c: Sonuc): Sonuc => c['olay'] as Sonuc;
const kosuOlayi = (type: string, accountId: string, runId: string, seq: number): never =>
  ({ type, provider: accountId.includes('codex') ? 'codex' : 'claude', accountId, runId, seq, ts: seq + 1, text: 'Meanval gizli metin' }) as never;

describe('KIS-01 kayıt modunda koşu olaylarının accountId alanı', () => {
  it('opak `hesap-N` biçiminde, calisan.liste ile aynı ve gerçek hesap adı taşımaz', async () => {
    const k = await kurulumHazirla(kok, gercekciYaml);
    const host = await hostAc(hostSecenekleri(k, sahteleriKur()), temizlik);
    const b = await istemci(host);
    await ilkKurulumuOnayla(b.cagir);
    host.sunucu.kayitModu.ayarla(true);
    expect(await b.cagir('olay.abone', { afterEventId: 0 })).toMatchObject({ ok: true });
    host.yazici.yaz(kosuOlayi('text', 'kullanici-kisisel-max', 'run-1', 0));
    host.yazici.yaz(kosuOlayi('text', 'meanval-codex', 'run-2', 1));
    await vi.waitFor(() => expect(b.cerceveler().filter((c) => olayOf(c)['type'] === 'text')).toHaveLength(2));
    const kosular = b.cerceveler().map(olayOf).filter((o) => o['type'] === 'text');
    expect(sizinti(JSON.stringify(b.cerceveler()))).toEqual([]);
    for (const o of kosular) {
      expect(o['accountId']).toMatch(/^hesap-\d+$/);
      expect(o['text']).toBe('');
    }
    const liste = (await b.cagir('calisan.liste', {}))['result'] as { hesaplar: { id: string; saglayici: string }[] };
    const claude = liste.hesaplar.find((h) => h.saglayici === 'claude')?.id;
    const codex = liste.hesaplar.find((h) => h.saglayici === 'codex')?.id;
    expect(kosular.map((o) => o['accountId'])).toEqual([claude, codex]);
  });
});

describe('KIS-02 kayıt modunda yeniden başlatma', () => {
  it('geçmiş, sahne, çalışan listesi ve durum yanıtları gerçek ad, kişisel kanat ya da asistan taşımaz', async () => {
    const k = await kurulumHazirla(kok, gercekciYaml);
    const s = sahteleriKur();
    const ilk = await hostAc(hostSecenekleri(k, s), temizlik);
    const b1 = await istemci(ilk);
    await ilkKurulumuOnayla(b1.cagir);
    // Mod kapalıyken adlı geçmiş: koşu ve ofis olayları.
    ilk.yazici.yaz(kosuOlayi('text', 'kullanici-kisisel-max', 'run-1', 0));
    ilk.yazici.yaz({ type: 'proje.durum', ts: 2, projeId: 'crm-vitrin', calisanId: 'ilac-asistani', durum: 'aktif',
      ozet: 'Selvi Meanval gizli' } as never);
    await ilk.kapat();

    // K1: yeniden açılış hep kapalıdır; mod (yalnız testte) yeni host içinde açılır.
    const host = await hostAc(hostSecenekleri(k, s), temizlik);
    const b = await istemci(host);
    expect(await b.cagir('ofis.durum', {})).toMatchObject({ ok: true, result: { kayitModu: false } });
    host.sunucu.kayitModu.ayarla(true);
    expect(await b.cagir('ofis.durum', {})).toMatchObject({ ok: true, result: { kayitModu: true } });
    expect(await b.cagir('olay.abone', { afterEventId: 0 })).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(b.cerceveler().map(olayOf).some((o) => o['type'] === 'proje.durum')).toBe(true));
    const yanitlar = [];
    for (const m of ['sahne.yerlesim', 'calisan.liste', 'gorev.liste', 'ofis.durum']) yanitlar.push(await b.cagir(m, {}));
    for (const y of yanitlar) expect(y).toMatchObject({ ok: true });
    const birlesik = JSON.stringify([...yanitlar, ...b.cerceveler()]);
    expect(sizinti(birlesik)).toEqual([]);
    expect(birlesik).not.toContain('meanval-yildiz');

    // Kişisel kanat çalışanları sahnede yok; çalışan listesi sahneyle aynı sayıda çalışanı gösterir.
    const sahne = yanitlar[0]?.['result'] as { girdi: { calisanlar: { tur?: string }[] }; calisiyor: unknown[] };
    const liste = yanitlar[1]?.['result'] as { calisanlar: { tur: string }[] };
    // Sahne yönetim çalışanı yoksa sentetik GM ekler (gmTamamla); rol çalışanları iki listede aynı.
    expect(liste.calisanlar.filter((c) => c.tur !== 'proje')).toHaveLength(2);
    expect(sahne.girdi.calisanlar.filter((c) => c.tur !== 'yonetim')).toHaveLength(2);
    expect(sahne.calisiyor).toEqual([]);
  });
});

describe('KIS-06 kayıt modunda takvim ve Google yüzeyi', () => {
  it('bağlama ve kaynak sınıfı değiştirme kayıt modunda kapalı; izin isteği ve bağlantı kaldırma belgelenmiş açık yüzey', async () => {
    const k = await kurulumHazirla(kok, (p) => `${gercekciYaml(p)}kisisel:\n  takvim: {etkin: true}\n`);
    const temel = hostSecenekleri(k, sahteleriKur());
    const { BellekAnahtarSaglayici } = await import('../../src/kisisel/anahtar.js');
    const eventKit = vi.fn(async () => JSON.stringify({ surum: 1, tur: 'takvim', durum: 'izin_yok' }));
    const host = await hostAc({ ...temel, servis: {
      ...temel.servis, kasaAnahtari: new BellekAnahtarSaglayici(), eventKit,
      googleSirlar: { jetonOku: () => null, jetonYaz: () => undefined, jetonSil: () => undefined, istemciSirri: () => null },
    } }, temizlik);
    const b = await istemci(host);
    await ilkKurulumuOnayla(b.cagir);
    await vi.waitFor(() => expect(host.servisler.kasa.al()?.durum).toBe('acik'), { timeout: 10_000 });
    host.sunucu.kayitModu.ayarla(true);
    const kod = (r: Sonuc): unknown => (r['hata'] as { kod?: string } | undefined)?.kod;
    expect(kod(await b.cagir('google.baglan', {}))).toBe('kayit_modu');
    expect(kod(await b.cagir('takvim.kaynakAyarla', { id: 'x', sinif: 'ozel', baslikGoster: false }))).toBe('kayit_modu');
    // Kusur 42: izin isteği ve kaldırma içerik göstermez; kayıt modunda açık kalır (docs/kurulum.md §8).
    expect(kod(await b.cagir('takvim.izinIste', { tur: 'takvim' }))).not.toBe('kayit_modu');
    const yok = '00000000-0000-4000-8000-000000000000';
    expect(await b.cagir('google.kaldir', { id: yok })).toMatchObject({ ok: true, result: { kaldirildi: false } });
    for (const m of ['takvim.liste', 'kisisel.ozet']) expect(sizinti(JSON.stringify(await b.cagir(m, {})))).toEqual([]);
  });
});

describe('PLT-08 kayıt modu açılışı ve duraklayan abonelik', () => {
  it('K1: RPC ile mod açılamaz; kayıtta açık mod olsa da yeniden açılış kapalıdır', async () => {
    const k = await kurulumHazirla(kok, gercekciYaml);
    const s = sahteleriKur();
    const ilk = await hostAc(hostSecenekleri(k, s), temizlik);
    const b = await istemci(ilk);
    await ilkKurulumuOnayla(b.cagir);
    expect(await b.cagir('kayitModu.ayarla', { acik: true })).toMatchObject({ ok: false, hata: { kod: 'bilinmeyen_metod' } });
    expect(await b.cagir('ofis.durum', {})).toMatchObject({ result: { kayitModu: false } });
    ilk.sunucu.kayitModu.ayarla(true);
    await ilk.kapat();
    const host = await hostAc(hostSecenekleri(k, s), temizlik);
    expect(await (await istemci(host)).cagir('ofis.durum', {})).toMatchObject({ result: { kayitModu: false } });
  });

  it('kusur 31: onay anahtarı okunamazken duraklayan abonelik yapılandırma yeniden yüklenince boşluksuz sürer', async () => {
    const k = await kurulumHazirla(kok, gercekciYaml);
    const s = sahteleriKur();
    const ilk = await hostAc(hostSecenekleri(k, s), temizlik);
    const b1 = await istemci(ilk);
    await ilkKurulumuOnayla(b1.cagir);
    await ilk.kapat();

    // Onay anahtarı (Keychain) ilk yüklemede fırlatır: etkin yapılandırma yok, sözlük kurulamaz.
    let anahtarBozuk = true;
    const temel = hostSecenekleri(k, s);
    const sec: HostSecenekleri = { ...temel, yapilandirma: async (yollar, yazici) => {
      const y = new ConfigYukleyici(yollar.ofisYaml, { veriDizini: yollar.veri, yazici, onayAnahtariAl: () => {
        if (anahtarBozuk) throw new Error('Keychain kilitli');
        return new Uint8Array(32).fill(7);
      } });
      await y.yukle();
      return y;
    } };
    const host = await hostAc(sec, temizlik);
    host.sunucu.kayitModu.ayarla(true);
    const b = await istemci(host);
    expect(await b.cagir('olay.abone', { afterEventId: 0 })).toMatchObject({ ok: true });
    host.yazici.yaz(kosuOlayi('text', 'meanval-codex', 'run-9', 0));
    await new Promise((coz) => setTimeout(coz, 100));
    expect(b.cerceveler()).toEqual([]);
    anahtarBozuk = false;
    expect(await b.cagir('config.yenidenYukle', {})).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(b.cerceveler().map(olayOf).some((o) => o['runId'] === 'run-9')).toBe(true), { timeout: 3000 });
    host.yazici.yaz(kosuOlayi('text', 'meanval-codex', 'run-10', 1));
    await vi.waitFor(() => expect(b.cerceveler().map(olayOf).some((o) => o['runId'] === 'run-10')).toBe(true), { timeout: 3000 });
    expect(sizinti(JSON.stringify(b.cerceveler()))).toEqual([]);
  });
});
