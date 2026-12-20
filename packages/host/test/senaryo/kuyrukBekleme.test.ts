// Öneri 6 senaryoları: kuyrukta/limitte bekleyen görevin satırı zamanlayıcının kendi kararını taşır (aynı depoya
// yazan görev, hesap limiti + bitiş, ofisDur). Okuma kota yoklaması/hesap değişimi başlatmaz; kayıt modunda hesap
// opaktır. Gerçek DB + orkestra servisi + sahte taşıyıcı + enjekte saat; ağ ve gerçek sağlayıcı yok.
import { rm } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GorevListeSonucuSemasi, type KayitliOlay, type KosuOlayiGovdesi, type KosuTanimi } from '@ofis/contracts';
import { cikisaHazirla } from '../../src/cikis/cikis.js';
import { KayitModu } from '../../src/cikis/kayitModu.js';
import { calisanListesiOlustur, kayitKimligi } from '../../src/ipc/calisanListe.js';
import type { IpcSunucusu } from '../../src/ipc/sunucu.js';
import { beklemeOku } from '../../src/orkestrasyon/bekleme.js';
import { gorevListesi, uzlastirmaMetotlariKaydet } from '../../src/orkestrasyon/uzlastirma.js';
import { bekle, durum, geciciDizin, kayit, kur, ofisYaml, SahteAdaptor, type Kurulum, type SahteSenaryo } from '../orkestrasyon/yardimci.js';

const DK = 60_000;
let dizin: string;
let k: Kurulum | undefined;
let saat: number;
beforeEach(async () => {
  dizin = await geciciDizin();
  saat = new Date(2026, 10, 23, 10, 0, 0).getTime();
});
afterEach(async () => {
  await k?.servis.durdur();
  k?.yazici.kapat();
  k = undefined;
  await rm(dizin, { recursive: true, force: true, maxRetries: 5 });
});

const sn = (ms: number) => Math.floor(ms / 1000);
const asili = (): SahteSenaryo => ({ oturumId: 'o-asili', olaylar: [{ type: 'started' }], asili: true });
const takmaMod = new KayitModu();
const okuyucu = () => (runId: string, km: boolean) =>
  beklemeOku(k!.servis, runId, km ? (id) => takmaMod.sozlukDisiAd('hesap', id) : null);
const satir = (gorevId: string, kayitModu = false) =>
  gorevListesi(k!.db, kayitModu, okuyucu()).gorevler.find((g) => g.gorevId === gorevId);
const hesapSatirlari = () => k!.db.all('SELECT * FROM account_state ORDER BY account_id');

/** `yazar` (Claude) kukla projesine de yazabilir: proje sorumlusu (Codex) ile aynı depo. */
async function ortakDepoYaml() {
  return ofisYaml(dizin, {
    calisanlar: [
      { id: 'yazar', oda: 'beyin', rol: 'Yazar', saglayici: 'claude', model: 'sonnet', hesap: 'claude-ana', kalkan: 'kapali', projeler: ['kukla'] },
    ],
  });
}

describe('Öneri 6: kuyruktaki görevin bekleme nedeni', () => {
  it('aynı depoya başka ajan yazıyorsa satır engel görevi, sırayı ve atanmış hesabı taşır; kayıt modunda hesap opak', async () => {
    const codex = new SahteAdaptor('codex', asili);
    const claude = new SahteAdaptor('claude', asili);
    k = await kur(dizin, kayit(codex, claude), { saat: () => saat }, await ortakDepoYaml());
    await k.servis.baslat();
    const yazan = await k.servis.olustur({ calisanId: 'kukla', prompt: 'refactor' });
    await bekle(() => durum(k!.db, yazan.kosuId) === 'calisiyor');
    const bekleyen = await k.servis.olustur({ calisanId: 'yazar', prompt: 'README', projeId: 'kukla' });
    expect(durum(k.db, bekleyen.kosuId)).toBe('kuyrukta');

    const s = satir(bekleyen.gorevId);
    expect(s?.neden).toBe('depoYaziliyor');
    expect(s?.bekleme).toEqual({
      runId: bekleyen.kosuId, tur: 'depoYaziliyor', sira: 1, saglayici: 'claude', hesap: 'claude-ana', hesapGizli: false,
      limitBitis: null, engelGorevId: yazan.gorevId, sinir: null,
    });
    const gizli = satir(bekleyen.gorevId, true);
    expect(gizli?.bekleme).toMatchObject({ tur: 'depoYaziliyor', hesapGizli: true, engelGorevId: yazan.gorevId });
    expect(JSON.stringify(gizli)).not.toContain('claude-ana');
    expect(JSON.stringify(gizli)).not.toContain(dizin);
    // Engel kalkınca aynı zamanlayıcı başlatır; satırdan bekleme düşer.
    k.servis.iptal({ gorevId: yazan.gorevId });
    await bekle(() => durum(k!.db, bekleyen.kosuId) === 'calisiyor');
    expect(satir(bekleyen.gorevId)?.bekleme).toBeNull();
  });

  it('hesap limitliyse satır limit bitişini verir; okumak yoklama, hesap değişimi ya da başlatma tetiklemez', async () => {
    const codex = new SahteAdaptor('codex', asili);
    const yokla = vi.spyOn(codex, 'yokla');
    k = await kur(dizin, kayit(codex, new SahteAdaptor('claude', asili)), { saat: () => saat });
    await k.servis.baslat();
    k.servis.kota.yoklamaYaz('codex-ana', { hesapId: 'codex-ana', durum: 'limitli', resetsAt: sn(saat + 30 * DK) });
    const g = await k.servis.olustur({ calisanId: 'kukla', prompt: 'test' });
    expect(durum(k.db, g.kosuId)).toBe('kuyrukta');
    const oncekiHesap = hesapSatirlari();
    const oncekiOlay = k.olaylar().length;

    const s = satir(g.gorevId);
    expect(s?.neden).toBe('limitli');
    expect(s?.bekleme).toMatchObject({ tur: 'limitli', sira: 1, hesap: 'codex-ana', limitBitis: sn(saat + 30 * DK) * 1000 });
    // IPC üstünden tek görev için de aynı satır (kart açılışı) döner.
    const metotlar = new Map<string, (p: unknown) => unknown>();
    const sunucu = { kayitModu: { acik: false }, metotKaydet: (ad: string, fn: (p: unknown) => unknown) => metotlar.set(ad, fn) };
    uzlastirmaMetotlariKaydet(sunucu as unknown as IpcSunucusu, k.db, k.servis);
    expect(metotlar.get('gorev.liste')?.({ gorevId: g.gorevId })).toEqual({ gorevler: [s] });
    expect(() => metotlar.get('gorev.liste')?.({ gorevId: '' })).toThrow('Parametreler geçersiz');
    await new Promise((r) => setTimeout(r, 50));

    expect(yokla).not.toHaveBeenCalled();
    expect(codex.tanimlar).toHaveLength(0);
    expect(hesapSatirlari()).toEqual(oncekiHesap);
    expect(k.olaylar().length).toBe(oncekiOlay);
    expect(k.db.get<{ account_id: string }>('SELECT account_id FROM run WHERE id = ?', g.kosuId)?.account_id).toBe('codex-ana');
  });

  it('limit kalkınca otomatik devamı ofisDur tutuyorsa satır nedeni ofisDur; yeniden bağlantıda neden null değil', async () => {
    const olaylar: KosuOlayiGovdesi[] = [
      { type: 'started' },
      { type: 'rate_limit', status: 'rejected', window: 'five_hour', resetsAt: sn(saat + 10 * DK) },
      { type: 'rate_limit', status: 'allowed_warning', window: 'seven_day', utilization: 0.93, resetsAt: sn(saat + 3 * 24 * 60 * DK) },
    ];
    const claude = new SahteAdaptor('claude', (t: KosuTanimi) => ({ oturumId: t.resumeSessionId ?? 'o-1', olaylar, sonuc: { durum: 'limitli' } }));
    k = await kur(dizin, kayit(claude), { saat: () => saat });
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'rapor' });
    await bekle(() => durum(k!.db, g.kosuId) === 'limit_bekliyor');
    k.servis.limitDenetle();
    expect(satir(g.gorevId)?.bekleme).toMatchObject({ tur: 'limitli', sira: null, limitBitis: sn(saat + 10 * DK) * 1000 });

    saat += 11 * DK;
    k.servis.limitDenetle();
    const s = satir(g.gorevId);
    expect(s).toMatchObject({ durum: 'suruyor', neden: 'ofisDur', bekleme: { tur: 'ofisDur', limitBitis: null, hesap: 'claude-ana' } });
    expect(claude.tanimlar).toHaveLength(1);
  });

  it('kayıt modunda hesap, calisan.liste ve koşu olaylarıyla aynı takma ad (hesap-N); anahtarsız SHA değil', async () => {
    const codex = new SahteAdaptor('codex', asili);
    const claude = new SahteAdaptor('claude', asili);
    k = await kur(dizin, kayit(codex, claude), { saat: () => saat }, await ortakDepoYaml());
    await k.servis.baslat();
    const yazan = await k.servis.olustur({ calisanId: 'kukla', prompt: 'refactor' });
    await bekle(() => durum(k!.db, yazan.kosuId) === 'calisiyor');
    const bekleyen = await k.servis.olustur({ calisanId: 'yazar', prompt: 'README', projeId: 'kukla' });
    expect(durum(k.db, bekleyen.kosuId)).toBe('kuyrukta');

    const mod = new KayitModu({ takmaAdlar: () => ({}) });
    mod.ayarla(true);
    const metotlar = new Map<string, (p: unknown) => unknown>();
    const sunucu = { kayitModu: mod, metotKaydet: (ad: string, fn: (p: unknown) => unknown) => metotlar.set(ad, fn) };
    uzlastirmaMetotlariKaydet(sunucu as unknown as IpcSunucusu, k.db, k.servis);
    const sonuc = GorevListeSonucuSemasi.parse(metotlar.get('gorev.liste')?.({ gorevId: bekleyen.gorevId }));
    const hesap = sonuc.gorevler[0]?.bekleme?.hesap;
    expect(hesap).toMatch(/^hesap-\d+$/);
    expect(hesap).not.toMatch(/^H-[0-9a-f]{6}$/);
    // Aynı hesap: Composer/kfinans `calisan.liste` yüzü ve koşu olayının `accountId`'si.
    const liste = calisanListesiOlustur(k.veri, kayitKimligi(mod));
    expect(liste.hesaplar.map((h) => h.id)).toContain(hesap);
    const olay = { id: 1, ts: 1, type: 'started', runId: bekleyen.kosuId, provider: 'claude', accountId: 'claude-ana', seq: 0 };
    const cikis = cikisaHazirla({ tur: 'olay', abonelikId: 'a', olay: olay as unknown as KayitliOlay }, mod);
    expect(cikis?.olay).toMatchObject({ accountId: hesap });
    expect(JSON.stringify(sonuc)).not.toContain('claude-ana');
  });

  it('kesirli resetsAt bekleme kartını düşürmez: limit bitişi tam sayı, satır şemadan geçer', async () => {
    const codex = new SahteAdaptor('codex', asili);
    k = await kur(dizin, kayit(codex, new SahteAdaptor('claude', asili)), { saat: () => saat });
    await k.servis.baslat();
    k.servis.kota.yoklamaYaz('codex-ana', { hesapId: 'codex-ana', durum: 'limitli', resetsAt: sn(saat + 30 * DK) + 0.1234 });
    const g = await k.servis.olustur({ calisanId: 'kukla', prompt: 'test' });
    expect(durum(k.db, g.kosuId)).toBe('kuyrukta');
    const sonuc = GorevListeSonucuSemasi.safeParse(gorevListesi(k.db, false, okuyucu(), g.gorevId));
    expect(sonuc.success).toBe(true);
    expect(sonuc.data?.gorevler[0]?.bekleme).toMatchObject({ tur: 'limitli', limitBitis: sn(saat + 30 * DK) * 1000 + 124 });
  });

  it('motor bağlı değilse bekleme null; bitmiş/iptal görevde neden son koşudan gelir', async () => {
    const claude = new SahteAdaptor('claude', () => ({ olaylar: [{ type: 'started' }], sonuc: { durum: 'hata', hata: 'kırıldı' } }));
    k = await kur(dizin, kayit(claude), { saat: () => saat });
    await k.servis.baslat();
    const g = await k.servis.olustur({ calisanId: 'yazar', prompt: 'x' });
    await bekle(() => durum(k!.db, g.kosuId) === 'hata');
    expect(gorevListesi(k.db, false).gorevler.find((x) => x.gorevId === g.gorevId)).toMatchObject({ neden: 'hata', bekleme: null });
  });
});
